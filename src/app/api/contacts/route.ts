import { activeLead, activeProspectContact } from "@/lib/db/contact-state";
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scopedContacts, type Access } from "@/lib/db/tenant";
import { normalizeMx } from "@/lib/meta/client";
import { stripPhoneAdornments } from "@/lib/phone-search";
import { createContactWithLead, serializeContact } from "@/server/contacts";
import {
  contactFilterConditions,
  contactSearchCondition,
  filterFromSearchParams,
} from "@/server/contact-filter";
import { tagsForContacts } from "@/server/tags/tags";

import { paymentAccess } from "@/lib/auth/payment-access";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (session, req: Request) => {
  const url = new URL(req.url);
  const scope = url.searchParams.get("payments") === "1" ? paymentAccess(session.access) : session.access;
  const q = url.searchParams.get("q")?.trim();
  const stage = url.searchParams.get("stage")?.trim();
  const includeArchived = url.searchParams.get("archived") === "true";
  // Paginación real: `page` (desde 1) y `pageSize` (máx. 200). Antes se cortaba
  // en 200 ANTES de quitar los archivados, así que la lista podía mostrar menos
  // de los que había y nunca dejaba ver del 201 en adelante.
  const page = Math.max(1, Math.floor(Number(url.searchParams.get("page")) || 1));
  const pageSize = Math.min(
    200,
    Math.max(1, Math.floor(Number(url.searchParams.get("pageSize")) || 100))
  );
  // 021: filtros por etiqueta, fuente y consentimiento (los mismos del CSV).
  const filter = filterFromSearchParams(url.searchParams);
  if ("error" in filter) return apiError(422, "invalid_filter", filter.error);

  const db = getDb();

  const search = contactSearchCondition(q);

  // El filtro de etapa se aplica EN la consulta, antes del límite: si no, un
  // contacto de la etapa buscada podría quedar fuera por el corte de la página.
  // Antes se bajaban las etapas de TODOS los contactos para filtrar y pintar
  // una página (prueba de carga: 36 mil filas por visita); ahora la etapa se
  // filtra aquí y se lee solo para la página (abajo).
  const enLaEtapa = stage
    ? sql`exists (
        select 1 from "lead" l
        join "pipeline_stage" ps on ps."organization_id" = l."organization_id" and ps."id" = l."stage_id"
        where l."organization_id" = ${session.organizationId}
          and l."contact_id" = "contact"."id"
          and ps."name" = ${stage}
      )`
    : undefined;

  // Los archivados se quitan EN la consulta, antes del corte de la página.
  // Mismas condiciones para la página y para el total (cada consulta lleva su
  // scopedContacts() a la vista: lo vigila tenant-query-guard).
  const conditions = [
    search,
    enLaEtapa,
    stage ? activeProspectContact() : undefined,
    isNull(schema.contact.trashedByAction),
    includeArchived ? undefined : isNull(schema.contact.archivedAt),
    ...contactFilterConditions(filter),
  ];

  // La página se corta antes de resolver asesor y último chat. En la primera
  // búsqueda el total viaja en la misma consulta, con idénticos permisos.
  const countInPage = !!search && page === 1;
  const pageIds = db.select({
    id: schema.contact.id,
  }).from(schema.contact)
    .where(scopedContacts(schema.contact.organizationId, scope, schema.contact.id, ...conditions))
    .orderBy(desc(schema.contact.updatedAt), desc(schema.contact.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize)
    .as("page_ids");
  // El recuento exacto comparte la instantánea de la página en una búsqueda
  // inicial. Un agregado aparte evita ordenar todas las coincidencias antes
  // de aplicar LIMIT, como ocurría con count(*) over ().
  const matches = db.select({ n: count() })
    .from(schema.contact)
    .where(scopedContacts(schema.contact.organizationId, scope, schema.contact.id, ...conditions));
  const [rows, totals] = await Promise.all([
    db
      .select({
        contact: schema.contact,
        matches: countInPage ? sql<number>`(${matches})` : sql<number>`0`,
        // Quién lo atiende y cuándo fue el último mensaje del chat de la
        // EMPRESA (los de «Mi número» no cuentan): columnas «Asesor» y
        // «Último mensaje» de la tabla. Columnas con su tabla escrita a mano:
        // dentro de un select de una sola tabla, Drizzle las pinta sin
        // calificar y `"id"` se resolvería contra `cv`.
        assigneeName: sql<string | null>`(
          select u."name" from "user" u where u."id" = "contact"."assigned_user_id"
        )`,
        lastMessageAt: sql<string | Date | null>`(
          select max(cv."last_message_at") from "conversation" cv
          where cv."contact_id" = "contact"."id"
            and cv."organization_id" = "contact"."organization_id"
            and cv."direct_number_id" is null
            and cv."is_test" = false
        )`,
      })
      .from(schema.contact)
      .innerJoin(pageIds, eq(pageIds.id, schema.contact.id))
      .where(scopedContacts(schema.contact.organizationId, scope, schema.contact.id))
      .orderBy(desc(schema.contact.updatedAt), desc(schema.contact.id)),
    countInPage ? [] : matches,
  ]);
  const total = Number(countInPage ? rows[0]?.matches ?? 0 : totals[0]?.n ?? 0);

  const visible = rows.map((r) => r.contact);
  const extraById = new Map(rows.map((r) => [r.contact.id, r]));
  const visibleIds = visible.map((c) => c.id);
  // Etapa y prioridad solo de la página (consulta aparte: una subconsulta
  // correlacionada arriba choca con el `id` de `lead`).
  const [leadStages, tagsByContact] = await Promise.all([
    visibleIds.length === 0
      ? []
      : db
          .select({
            contactId: schema.lead.contactId,
            stageName: schema.pipelineStage.name,
            priority: schema.lead.priority,
          })
          .from(schema.lead)
          .innerJoin(
            schema.pipelineStage,
            and(
              eq(schema.pipelineStage.organizationId, schema.lead.organizationId),
              eq(schema.pipelineStage.id, schema.lead.stageId)
            )
          )
          .where(
            scopedContacts(
              schema.lead.organizationId,
              scope,
              schema.lead.contactId,
              activeLead(),
              inArray(schema.lead.contactId, visibleIds)
            )
          ),
    tagsForContacts(session.organizationId, visibleIds),
  ]);
  const stageByContact = new Map(leadStages.map((r) => [r.contactId, r.stageName]));
  const priorityByContact = new Map(leadStages.map((r) => [r.contactId, r.priority]));
  const contacts = visible.map((c) => {
    const extra = extraById.get(c.id);
    const last = extra?.lastMessageAt ?? null;
    return {
      ...serializeContact(
        c,
        stageByContact.get(c.id) ?? null,
        priorityByContact.get(c.id) ?? null,
        false,
        tagsByContact.get(c.id) ?? []
      ),
      assignee: c.assignedUserId
        ? { id: c.assignedUserId, name: extra?.assigneeName ?? "" }
        : null,
      lastMessageAt: last ? new Date(last).toISOString() : null,
    };
  });
  return Response.json({ contacts, total, page, pageSize });
});

/** 020 — Lo que ve un asesor cuando el teléfono choca con un contacto que NO es suyo. */
const DUPLICADO_GENERICO =
  "No se pudo crear el contacto, verifica los datos e intenta de nuevo";

/**
 * 020 — El teléfono ya existe. Decir "ya existe" solo a quien puede ver ese
 * contacto (propietario, coordinador o el asesor asignado): a un asesor sin
 * acceso le confirmaría que el cliente de otro está en la base. Para él la
 * respuesta es la de un dato inválido — mismo estado (422), mismo código —,
 * sin rastro de que el número exista.
 */
async function respuestaDeDuplicado(access: Access, phone: string): Promise<Response> {
  const visible = await getDb()
    .select({ id: schema.contact.id })
    .from(schema.contact)
    .where(
      scopedContacts(
        schema.contact.organizationId,
        access,
        schema.contact.id,
        eq(schema.contact.channel, "whatsapp"),
        eq(schema.contact.waIdentity, phone)
      )
    )
    .limit(1);
  if (visible[0]) {
    return apiError(409, "duplicate", "Ya existe un contacto con ese teléfono");
  }
  return apiError(422, "invalid", DUPLICADO_GENERICO);
}

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  /**
   * EXIGE código de país. Un número local crearía un contacto que jamás casaría
   * con los mensajes entrantes —Meta siempre manda la identidad completa— y el
   * dueño acabaría con dos fichas de la misma persona. No se asume un país:
   * diez dígitos son válidos en varios, y asumir mal produce un número
   * silenciosamente equivocado.
   */
  phone: z
    .string()
    // Espacios, guiones, paréntesis y «+» se aceptan y se quitan al guardar.
    .transform(stripPhoneAdornments)
    .pipe(z.string().regex(/^\d{7,15}$/, "Teléfono en dígitos, con código de país (ej. 5215512345678)")),
  notes: z.string().max(4000).optional(),
  source: z.enum(["anuncio", "organico", "referido", "conocido", "otro"]).optional(),
  /** Etapa inicial del lead; si no viene, la primera abierta del tablero. */
  stageId: z.string().min(1).optional(),
});

export const POST = withAuth(async (session, req: Request) => {
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  // 003: la identidad WhatsApp se deriva del teléfono normalizado.
  const phone = normalizeMx(body.data.phone);
  const created = await createContactWithLead({
    organizationId: session.organizationId,
    actorUserId: session.userId,
    seesAll: session.access.seesAll,
    name: body.data.name,
    phone,
    notes: body.data.notes,
    source: body.data.source,
    stageId: body.data.stageId,
  });
  if (!created.ok) {
    if (created.reason === "no_stage") {
      return apiError(
        422,
        "no_stage",
        "El tablero no tiene etapas abiertas donde colocar al prospecto"
      );
    }
    if (created.reason === "assignee_not_member") {
      return apiError(422, "invalid", DUPLICADO_GENERICO);
    }
    return respuestaDeDuplicado(session.access, phone);
  }
  const { contact, leadId } = created;

  return Response.json(
    { contact: serializeContact(contact), lead: { id: leadId } },
    { status: 201 }
  );
});
