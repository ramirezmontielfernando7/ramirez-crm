import { asc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { newId } from "@/lib/db/ids";
import { assignContacts } from "@/server/assignment/assign";
import { reserveImportTurns, strategyFor } from "@/server/assignment/strategy";
import { recordLeadsCreated } from "@/server/leads/stage-history";
import type { StageChangeSource } from "@/lib/types";
import { logger } from "@/lib/log";

const log = logger("assignment");

/**
 * Actividad de lead al recibir un mensaje (US2): si el contacto no tiene lead,
 * se crea en la primera etapa del pipeline; si lo tiene, se actualiza su
 * última actividad.
 */
export async function onLeadActivity(
  organizationId: string,
  contactId: string,
  at: Date,
  conversationId?: string | null
): Promise<void> {
  const db = getDb();

  const existing = await db
    .select({ id: schema.lead.id })
    .from(schema.lead)
    .where(scoped(schema.lead.organizationId, organizationId, eq(schema.lead.contactId, contactId)))
    .limit(1);

  if (existing[0]) {
    await db
      .update(schema.lead)
      .set({ lastActivityAt: at, updatedAt: new Date() })
      .where(eq(schema.lead.id, existing[0].id));
    return;
  }

  await createLeadForContact({ organizationId, contactId, at, conversationId });
}

type LeadInput = {
  organizationId: string;
  stageId?: string;
  at?: Date;
  /** 0088: el chat donde nace la ficha (solo al crearla; jamás se reescribe). */
  conversationId?: string | null;
  /** Quién dio de alta: el webhook es `sistema`, la captura manual `dueno`. */
  source?: StageChangeSource;
  actorUserId?: string | null;
};

async function insertLeads(input: LeadInput, contactIds: string[]) {
  const db = getDb();
  let stageId = input.stageId;
  if (!stageId) {
    const [first] = await db
      .select({ id: schema.pipelineStage.id })
      .from(schema.pipelineStage)
      .where(scoped(schema.pipelineStage.organizationId, input.organizationId, eq(schema.pipelineStage.kind, "open")))
      .orderBy(asc(schema.pipelineStage.position))
      .limit(1);
    if (!first) return [];
    stageId = first.id;
  }

  const [last] = await db
    .select({ max: sql<number>`coalesce(max(${schema.lead.position}), -1)` })
    .from(schema.lead)
    .where(scoped(schema.lead.organizationId, input.organizationId, eq(schema.lead.stageId, stageId)));
  const start = (last?.max ?? -1) + 1;
  const inserted = await db
    .insert(schema.lead)
    .values(contactIds.map((contactId, i) => ({
      id: newId("lead"),
      organizationId: input.organizationId,
      contactId,
      stageId,
      conversationId: input.conversationId ?? null,
      position: start + i,
      lastActivityAt: input.at ?? null,
    })))
    .onConflictDoNothing({ target: [schema.lead.contactId] })
    .returning({ id: schema.lead.id, contactId: schema.lead.contactId, stageId: schema.lead.stageId });

  // Solo quien ganó la carrera registra el nacimiento, incluso al importar por lotes.
  if (inserted.length) {
    await recordLeadsCreated({
      organizationId: input.organizationId,
      leads: inserted,
      stageId,
      occurredAt: input.at,
      actorUserId: input.actorUserId ?? null,
      source: input.source ?? "sistema",
    });
  }
  return inserted;
}

/**
 * Solo para contactos NUEVOS de una importación en withTenant. Comparte con
 * las altas manuales la etapa, la posición, la bitácora y el reparto.
 */
export async function createImportLeads(input: {
  organizationId: string;
  actorUserId: string;
  contactIds: string[];
  afterCommit: (notify: () => void) => void;
  onBatch: (processed: number) => Promise<void>;
}) {
  const { organizationId, actorUserId, contactIds } = input;
  let created = 0;
  for (let i = 0; i < contactIds.length; i += 500) {
    const batch = contactIds.slice(i, i + 500);
    const inserted = await insertLeads({ organizationId, actorUserId, source: "dueno" }, batch);
    created += inserted.length;
    if (inserted.length) {
      // RETURNING no garantiza el orden del CSV. Reservar los turnos en el orden original.
      const ids = new Set(inserted.map((lead) => lead.contactId));
      const groups = await reserveImportTurns(organizationId, batch.filter((id) => ids.has(id)));
      for (const [toUserId, assigned] of groups) {
        const result = await assignContacts({
          organizationId, contactIds: assigned, toUserId, actorUserId: null, source: "auto",
          afterCommit: input.afterCommit,
        });
        if (!result.ok) throw new Error("No se pudo repartir el lote de prospectos");
      }
    }
    await input.onBatch(i + batch.length);
  }
  return created;
}

/**
 * Crea el lead de un contacto. Lo comparten el webhook (sin `stageId`: primera
 * etapa abierta) y la captura manual (con la etapa que elija el dueño). Vive en
 * un solo sitio a propósito: el cálculo de la posición, el `onConflictDoNothing`
 * sobre `lead_contact_uq` y el registro en la bitácora son lo bastante sutiles
 * como para que dos copias diverjan en el primer cambio.
 *
 * Devuelve `null` si el pipeline no tiene etapas abiertas — quien llama decide
 * si eso es un error que mostrar (captura manual) o un silencio aceptable
 * (webhook: jamás debe tumbar la ingesta de un mensaje).
 */
export async function createLeadForContact(input: LeadInput & { contactId: string }): Promise<{ id: string; stageId: string } | null> {
  const [creado] = await insertLeads(input, [input.contactId]);
  if (!creado) return null;

  // 020 — Reparto del lead nuevo. Hoy la estrategia es `manual` y devuelve
  // null: el lead llega SIN ASIGNAR y lo reparte el coordinador. Aquí queda
  // el enchufe para el round-robin (ver `server/assignment/strategy.ts`).
  // Best-effort: repartir jamás tumba la ingesta de un mensaje.
  try {
    const strategy = await strategyFor(input.organizationId);
    const toUserId = await strategy.pick({
      organizationId: input.organizationId,
      contactId: input.contactId,
    });
    if (toUserId) {
      await assignContacts({
        organizationId: input.organizationId,
        contactIds: [input.contactId],
        toUserId,
        actorUserId: null,
        source: "auto",
      });
    }
  } catch (err) {
    log.error("reparto automático falló", { org: input.organizationId, err });
  }

  return { id: creado.id, stageId: creado.stageId };
}
