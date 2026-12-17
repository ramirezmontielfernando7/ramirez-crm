import { activeLead } from "@/lib/db/contact-state";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped, scopedContacts, type Access } from "@/lib/db/tenant";
import { leadFieldsPatch } from "@/server/leads/fields";
import { moveLeadToStage } from "@/server/leads/stage-history";

/**
 * «Crear oportunidad»: marca la ficha que el contacto YA tiene como venta en
 * serio (no crea otra: hoy hay una ficha por contacto). Guarda concepto,
 * importe y siguiente paso, y la mueve a la etapa abierta elegida (por defecto
 * se queda donde está; la pantalla sugiere «Negociación»). Nunca manda nada al
 * cliente ni abre una etapa ganada o perdida.
 *
 * Idempotente: si la ficha ya tiene una oportunidad abierta (doble clic, mala
 * conexión) devuelve esa misma sin tocarla.
 */
export type OpenOpportunityInput = {
  organizationId: string;
  access: Access;
  userId: string;
  leadId: string;
  title: string;
  stageId?: string;
  amountCents?: number | null;
  currency?: string | null;
  nextStep?: string | null;
  nextStepAt?: Date | null;
};

type Row = typeof schema.lead.$inferSelect;
export type OpenOpportunityResult =
  | { ok: true; lead: Row; already: boolean }
  | { ok: false; reason: "not_found" | "invalid_stage" };

export async function openOpportunity(input: OpenOpportunityInput): Promise<OpenOpportunityResult> {
  const db = getDb();
  const [row] = await db
    .select({ lead: schema.lead, stage: schema.pipelineStage })
    .from(schema.lead)
    .leftJoin(schema.pipelineStage, eq(schema.pipelineStage.id, schema.lead.stageId))
    .where(scopedContacts(schema.lead.organizationId, input.access, schema.lead.contactId, activeLead(), eq(schema.lead.id, input.leadId)))
    .limit(1);
  if (!row) return { ok: false, reason: "not_found" };

  if (row.lead.opportunityOpenedAt && row.stage?.kind === "open") {
    return { ok: true, lead: row.lead, already: true };
  }

  const stages = await db
    .select()
    .from(schema.pipelineStage)
    .where(scoped(schema.pipelineStage.organizationId, input.organizationId));
  const open = stages.filter((s) => s.kind === "open").sort((a, b) => a.position - b.position);
  // Por defecto: la etapa donde ya está si es abierta; si no, la primera abierta.
  const target = input.stageId
    ? stages.find((s) => s.id === input.stageId)
    : row.stage?.kind === "open"
      ? row.stage
      : open[0];
  // Una oportunidad abre una venta: ganada o perdida se decide por separado.
  if (!target || target.kind !== "open") return { ok: false, reason: "invalid_stage" };

  const money = await leadFieldsPatch(input.organizationId, {
    ...(input.amountCents !== undefined ? { amountCents: input.amountCents } : {}),
    ...(input.currency !== undefined ? { currency: input.currency } : {}),
  });
  const res = await moveLeadToStage({
    organizationId: input.organizationId,
    leadId: input.leadId,
    toStageId: target.id,
    actorUserId: input.userId,
    source: "dueno",
    extra: {
      ...money,
      opportunityTitle: input.title,
      opportunityOpenedAt: new Date(),
      opportunityOpenedBy: input.userId,
      nextStep: input.nextStep ?? null,
      nextStepAt: input.nextStepAt ?? null,
    },
  });
  if (!res.ok) return { ok: false, reason: res.reason === "lead_not_found" ? "not_found" : "invalid_stage" };
  return { ok: true, lead: res.lead, already: false };
}
