import { createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { BULK_ACTIONS, BULK_LABELS, type BulkAction, type BulkOptions, type BulkPreview, type BulkRequest, type BulkTicket } from "@/lib/contact-bulk";
import { getDb, schema, withTenant, type Db } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped, scopedContacts, type Access } from "@/lib/db/tenant";
import { getEnv } from "@/lib/env";
import { notLabContact } from "@/server/analytics/shared";
import { forgetInboxCounts } from "@/server/inbox/counts-memo";

import { assignContacts } from "@/server/assignment/assign";
import { activeProspectContact } from "@/lib/db/contact-state";
import { contactFilterConditions, contactSearchCondition, filterFromSearchParams } from "@/server/contact-filter";

const TTL_MS = 10 * 60_000;
const MAX_ROWS = 50_000;
const markers = {
  pause: "prospectPausedByAction",
  trashLead: "prospectTrashedByAction",
  trashContact: "trashedByAction",
} as const;

export class BulkError extends Error {
  constructor(readonly status: 403 | 404 | 409 | 422, message: string) {
    super(message);
  }
}
function missing(): never {
  throw new BulkError(404, "No se encontró esa selección. Actualiza la lista.");
}
function stale(): never {
  throw new BulkError(409, "La lista cambió o la vista previa venció. Vuelve a revisar antes de confirmar.");
}
function guard(access: Access) {
  if (!access.seesAll || !access.userId) throw new BulkError(403, "Sin permiso para gestionar la base.");
}

/** No se ofrecen etiquetas automáticas: se reutilizan y no certifican qué filas nacieron ahí. */
export async function getBulkOptions(access: Access): Promise<BulkOptions> {
  guard(access);
  const { organizationId: org } = access;
  const db = getDb();
  const [batches, tags, history] = await Promise.all([
    db.select().from(schema.contactImportBatch)
      .where(scoped(schema.contactImportBatch.organizationId, org))
      .orderBy(desc(schema.contactImportBatch.createdAt), desc(schema.contactImportBatch.id)),
    db.select({ id: schema.contactTag.id, name: schema.contactTag.name }).from(schema.contactTag)
      .where(scoped(schema.contactTag.organizationId, org, isNull(schema.contactTag.systemOrigin)))
      .orderBy(asc(schema.contactTag.name)),
    db.select().from(schema.contactBulkAction)
      .where(scoped(schema.contactBulkAction.organizationId, org,
        inArray(schema.contactBulkAction.action, [...BULK_ACTIONS]),
        // No se pierde la posibilidad de recuperar una baja antigua ni se
        // ofrece una acción que ya se deshizo por completo.
        sql`exists (select 1 from "contact" c
          where c.organization_id = ${schema.contactBulkAction.organizationId}
            and c.private_to_number_id is null
            and ${schema.contactBulkAction.id} in
              (c.trashed_by_action, c.prospect_trashed_by_action, c.prospect_paused_by_action))`
      ))
      .orderBy(desc(schema.contactBulkAction.createdAt), desc(schema.contactBulkAction.id)),
  ]);
  return {
    batches: batches.map((b) => ({
      id: b.id, fileName: b.fileName, createdAt: b.createdAt.toISOString(),
      memberCount: b.memberCount, createdCount: b.createdCount,
    })),
    tags,
    history: history.map((h) => ({
      id: h.id, action: h.action as BulkAction, label: h.scopeLabel,
      createdAt: h.createdAt.toISOString(), affected: h.affected,
    })),
  };
}

type ResolvedScope = { label: string; expected?: number } & (
  { batchId: string; condition?: never } | { batchId?: never; condition: SQL }
);

async function resolveScope(tx: Db, access: Access, { scope, action }: BulkRequest): Promise<ResolvedScope> {
  const org = access.organizationId;
  const c = schema.contact;
  if (scope.kind === "selection") {
    const ids = [...new Set(scope.ids)];
    if (!ids.length) missing();
    return { label: "Selección manual", condition: inArray(c.id, ids), expected: ids.length };
  }
  if (scope.kind === "tag") {
    const [tag] = await tx.select({ name: schema.contactTag.name }).from(schema.contactTag)
      .where(scoped(schema.contactTag.organizationId, org, eq(schema.contactTag.id, scope.id), isNull(schema.contactTag.systemOrigin)));
    if (!tag) missing();
    return {
      label: `Etiqueta: ${tag.name}`,
      condition: sql`exists (select 1 from "contact_tag_assignment" t
        where t.organization_id = ${c.organizationId} and t.contact_id = ${c.id} and t.tag_id = ${scope.id})`,
    };
  }
  if (scope.kind === "batch") {
    const [batch] = await tx.select().from(schema.contactImportBatch)
      .where(scoped(schema.contactImportBatch.organizationId, org, eq(schema.contactImportBatch.id, scope.id)));
    if (!batch) missing();
    return {
      label: `Carga: ${batch.fileName} · ${batch.id.slice(-6)}`,
      batchId: batch.id,
    };
  }
  const [history] = await tx.select().from(schema.contactBulkAction)
    .where(scoped(schema.contactBulkAction.organizationId, org,
      eq(schema.contactBulkAction.id, scope.id), eq(schema.contactBulkAction.action, action)));
  if (!history) missing();
  return { label: history.scopeLabel, condition: eq(c[markers[action]], history.id) };
}

/**
 * Resuelve una carga como conjuntos acotados por organización. La membresía
 * principal es única por (organización, carga, contacto); la compartida
 * devuelve solo un registro por contacto, por muchas cargas que lo tengan.
 * Evita reevaluar subconsultas de membresía por cada ficha de una base grande.
 */
function batchRelations(tx: Db, org: string, batchId: string) {
  const m = schema.contactImportMember;
  const members = tx.$with("bulk_batch_members").as(tx
    .select({ organizationId: m.organizationId, contactId: m.contactId, wasCreated: m.wasCreated })
    .from(m)
    .where(scoped(m.organizationId, org, eq(m.batchId, batchId))));
  const other = alias(schema.contactImportMember, "bulk_other_members");
  const shared = tx.$with("bulk_shared_members").as(tx
    .selectDistinct({ organizationId: other.organizationId, contactId: other.contactId })
    .from(other)
    .innerJoin(members, and(eq(other.organizationId, members.organizationId), eq(other.contactId, members.contactId)))
    .where(scoped(other.organizationId, org, ne(other.batchId, batchId))));
  return { members, shared };
}

/** Una fila por contacto, sin multiplicar por etiquetas, mensajes o cargas.
 * Para confirmar bloqueamos las filas en orden estable ANTES de volver a
 * calcular la huella. El UPDATE usa solo estos IDs, nunca repite el filtro. */
async function inspect(tx: Db, access: Access, request: BulkRequest, lock: boolean) {
  const { scope, action } = request;
  const c = schema.contact;
  const selected = await resolveScope(tx, access, request);
  const batch = selected.batchId ? batchRelations(tx, access.organizationId, selected.batchId) : null;
  const db = batch ? tx.with(batch.members, batch.shared) : tx;
  const base = db.select({
    id: c.id, name: c.name, last4: sql<string | null>`right(${c.phone}, 4)`,
    changed: c.updatedAt, trashed: c.trashedByAction, paused: c.prospectPausedByAction,
    leadTrashed: c.prospectTrashedByAction, leadId: schema.lead.id,
    created: batch ? sql<boolean>`${batch.members.wasCreated}` : sql<boolean>`true`,
    shared: batch ? sql<boolean>`${batch.shared.contactId} is not null` : sql<boolean>`false`,
  }).from(schema.contact)
    .leftJoin(schema.lead, and(eq(schema.lead.organizationId, c.organizationId), eq(schema.lead.contactId, c.id)))
    .where(scopedContacts(c.organizationId, access, c.id, selected.condition, notLabContact(c.id), isNull(c.waGroupJid)))
    .$dynamic();
  const query = (batch ? base
    .innerJoin(batch.members, and(eq(batch.members.organizationId, c.organizationId), eq(batch.members.contactId, c.id)))
    .leftJoin(batch.shared, and(eq(batch.shared.organizationId, c.organizationId), eq(batch.shared.contactId, c.id))) : base)
    .orderBy(asc(c.id)).limit(MAX_ROWS + 1);
  // Antes del primer autoanálisis tras importar, PostgreSQL puede estimar una
  // sola ficha para una empresa nueva y volver a recorrer TODA la empresa por
  // cada miembro y cada lead. Para alcances sin cota pequeña preferimos uniones
  // de conjuntos en esta consulta. No se cambia el timeout ni el pool.
  const [plan] = scope.kind === "selection" ? [] :
    await tx.execute<{ previous: string }>(sql`select current_setting('enable_nestloop') as previous`);
  if (plan?.previous === "on") await tx.execute(sql`set local enable_nestloop = off`);
  const rows = await (lock ? query.for("update", { of: c }) : query);
  // Restituir antes de los UPDATE. Si falla la consulta, ROLLBACK deshace SET LOCAL.
  if (plan?.previous === "on") await tx.execute(sql`set local enable_nestloop = on`);
  if (rows.length > MAX_ROWS) throw new BulkError(422, "Demasiadas filas. Elige una carga o etiqueta de hasta 50,000 contactos.");
  if (selected.expected !== undefined && selected.expected !== rows.length) missing();

  const ids: string[] = [];
  const sample: string[] = [];
  let existing = 0, shared = 0, noLead = 0, unchanged = 0, leads = 0;
  for (const row of rows) {
    if (!row.created) { existing++; continue; }
    if (row.shared) { shared++; continue; }
    if (scope.kind !== "history") {
      if (row.trashed) { unchanged++; continue; }
      if (action !== "trashContact") {
        if (!row.leadId) { noLead++; continue; }
        if (row.leadTrashed || (action === "pause" && row.paused)) { unchanged++; continue; }
      }
    }
    ids.push(row.id);
    if (row.leadId) leads++;
    if (sample.length < 4) sample.push([row.name || "Sin nombre", row.last4 && `•••• ${row.last4}`].filter(Boolean).join(" · "));
  }
  const label = selected.label;
  const verb = scope.kind === "history" ? "RESTAURAR" : BULK_LABELS[action].verb;
  const summary = {
    label, matched: rows.length, eligible: ids.length, existing, shared, noLead, unchanged, leads, sample,
    phrase: `${verb} ${ids.length}`,
  };
  // Una selección distinta con IGUAL cantidad también invalida la confirmación.
  const sign = (id: string, expires: number) => createHmac("sha256", getEnv().BETTER_AUTH_SECRET)
    .update("dashfort:contacts:bulk:v1\0")
    .update(JSON.stringify([access.organizationId, access.userId, id, expires, action, scope, label, rows]))
    .digest("hex");
  return { summary, ids, sign };
}

export async function previewBulk(access: Access, request: BulkRequest): Promise<BulkPreview> {
  guard(access);
  return withTenant(access.organizationId, async (tx) => {
    const { summary, sign } = await inspect(tx, access, request, false);
    const id = newId("contactBulkAction");
    const expires = Date.now() + TTL_MS;
    return { ...summary, ticket: { id, expires, signature: sign(id, expires) } };
  });
}

export async function applyBulk(access: Access, request: BulkRequest, ticket: BulkTicket, confirm: string) {
  guard(access);
  const { organizationId, userId } = access;
  const undo = request.scope.kind === "history";
  const result = await withTenant(organizationId, async (tx) => {
    if (ticket.expires <= Date.now()) stale();
    const { summary, ids, sign } = await inspect(tx, access, request, true);
    const expected = Buffer.from(sign(ticket.id, ticket.expires), "hex");
    const actual = Buffer.from(ticket.signature, "hex");
    if (ticket.expires <= Date.now() || actual.length !== expected.length || !timingSafeEqual(actual, expected)) stale();
    if (!ids.length || confirm !== summary.phrase) throw new BulkError(422, "Revisa la cantidad y escribe la confirmación exacta.");

    // READ COMMITTED toma la foto de las relaciones al INICIAR el SELECT.
    // Mientras FOR UPDATE esperaba, una importación pudo añadir una membresía
    // sin cambiar updatedAt. Con los contactos ya bloqueados, confirmar también
    // la foto posterior antes de registrar o modificar una sola fila.
    if (request.scope.kind !== "history") {
      const current = await inspect(tx, access, request, false);
      if (ticket.expires <= Date.now() || current.sign(ticket.id, ticket.expires) !== ticket.signature) stale();
    }

    const inserted = await tx.insert(schema.contactBulkAction).values({
      id: ticket.id, organizationId, actorUserId: userId,
      action: undo ? `undo:${request.action}` : request.action,
      scopeLabel: summary.label, affected: ids.length,
    }).onConflictDoNothing().returning({ id: schema.contactBulkAction.id });
    if (!inserted.length) stale();
    const marker = markers[request.action];
    let changed = 0;
    for (let i = 0; i < ids.length; i += 1000) {
      const updates = await tx.update(schema.contact)
        .set({ [marker]: undo ? null : ticket.id, updatedAt: new Date() })
        .where(scopedContacts(schema.contact.organizationId, access, schema.contact.id,
          inArray(schema.contact.id, ids.slice(i, i + 1000))))
        .returning({ id: schema.contact.id });
      changed += updates.length;
    }
    if (changed !== ids.length) stale();
    return { affected: changed };
  });
  forgetInboxCounts(organizationId);
  return result;
}

/** Reparto estable, firmado y atómico. Nunca usa la paginación del navegador. */
export async function distributeContacts(access: Access, input: {
  users: string[]; filters: string; reassign: boolean; ids?: string[]; batch?: string;
  approval?: { signature: string; expires: number; confirm: string };
}) {
  guard(access);
  const { organizationId: org, userId } = access;
  const { approval, ...plan } = input;
  const { users, ids, batch } = plan;
  const params = new URLSearchParams(plan.filters);
  const filter = filterFromSearchParams(params);
  const keys = ["q", "stage", "tag", "untagged", "source", "origin", "consent", "assignee"];
  if ("error" in filter || [...params.keys()].some(k => !keys.includes(k)) ||
      params.getAll("tag").flatMap(t => t.split(",")).length > 50 ||
      !users.length || new Set(users).size !== users.length)
    throw new BulkError(422, "Revisa los filtros y los destinatarios.");
  const stage = params.get("stage");
  const notify: (() => void)[] = [];
  const result = await withTenant(org, async (tx) => {
    const m = schema.member, c = schema.contact;
    const team = await tx.select({ id: m.userId }).from(schema.member)
      .where(scoped(m.organizationId, org, inArray(m.userId, users))).orderBy(asc(m.userId)).for("share");
    if (team.length !== users.length) throw new BulkError(422, "El equipo cambió. Actualiza la página.");
    const read = async (lock: boolean) => {
      const query = tx.select({ id: c.id, owner: c.assignedUserId }).from(schema.contact)
        .where(scopedContacts(c.organizationId, access, c.id, notLabContact(c.id), isNull(c.waGroupJid),
          isNull(c.trashedByAction), isNull(c.archivedAt),
          ids ? inArray(c.id, ids) : undefined,
          batch ? sql`exists (select 1 from "contact_import_member" bm where bm.organization_id = ${c.organizationId}
            and bm.batch_id = ${batch} and bm.contact_id = ${c.id})` : undefined,
          contactSearchCondition(params.get("q")?.trim()), ...contactFilterConditions(filter),
          stage ? activeProspectContact() : undefined,
          stage ? sql`exists (select 1 from "lead" l join "pipeline_stage" ps
            on ps.organization_id = l.organization_id and ps.id = l.stage_id
            where l.organization_id = ${org} and l.contact_id = ${c.id} and ps.name = ${stage})` : undefined))
        .orderBy(asc(c.id)).limit(MAX_ROWS + 1);
      // Una carga reciente puede tener estadísticas atrasadas. Evitar recorrer las
      // etiquetas o la carga completa una vez por contacto antes del autoanálisis.
      const [settings] = ids ? [] : await tx.execute<{ previous: string }>(
        sql`select current_setting('enable_nestloop') as previous`);
      if (settings?.previous === "on") await tx.execute(sql`set local enable_nestloop = off`);
      const matches = await (lock ? query.for("update", { of: c }) : query);
      if (settings?.previous === "on") await tx.execute(sql`set local enable_nestloop = on`);
      return matches;
    };
    const rows = await read(!!approval);
    if (rows.length > MAX_ROWS) throw new BulkError(422, "Afina los filtros hasta 50,000 contactos por reparto.");
    const expires = approval?.expires ?? Date.now() + TTL_MS;
    const sign = (data: typeof rows) => createHmac("sha256", getEnv().BETTER_AUTH_SECRET)
      .update("dashfort:distribution:v1").update(JSON.stringify([org, userId, plan, expires, data])).digest("hex");
    const signature = sign(rows);
    const groups = users.map(() => [] as string[]);
    let included = 0, previous = 0;
    for (const row of rows) {
      if (row.owner && !plan.reassign) continue;
      const index = included++ % users.length;
      if (row.owner === users[index]) continue;
      if (row.owner) previous++;
      groups[index]!.push(row.id);
    }
    const counts = groups.map(group => group.length);
    const changed = counts.reduce((a, b) => a + b, 0);
    const summary = { matched: rows.length, changed, previous, counts, expires, signature };
    if (!approval) return summary;
    if (expires <= Date.now() || !timingSafeEqual(Buffer.from(signature), Buffer.from(approval.signature)) ||
        sign(await read(false)) !== signature) stale();
    if (!changed || approval.confirm !== "ASIGNAR " + changed)
      throw new BulkError(422, "Confirma la cantidad exacta.");
    const batchId = newId("assignmentBatch");
    for (const [i, group] of groups.entries()) {
      for (let start = 0; start < group.length; start += 500) {
        const contactIds = group.slice(start, start + 500);
        const assigned = await assignContacts({
          organizationId: org, actorUserId: userId, toUserId: users[i]!, source: "lote",
          batchId, contactIds, reason: "Gestión masiva", onlyIfUnassigned: !plan.reassign,
          afterCommit: fn => notify.push(fn),
        });
        if (!assigned.ok || assigned.changed.length !== contactIds.length) stale();
      }
    }
    return summary;
  });
  for (const fn of notify) fn();
  return result;
}
