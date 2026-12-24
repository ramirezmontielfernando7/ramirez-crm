import { and, asc, sql, count, desc, eq, inArray } from "drizzle-orm";
import { getSystemDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { logger } from "@/lib/log";
import { runWithOrganization } from "@/lib/request-context";
import { platformOrgId } from "@/server/platform";
import { postSystemNotice } from "@/server/team-chat/messages";
import { resolvedAtFor, type RequestDto, type RequestKind, type RequestStatus } from "@/lib/platform-requests";

const log = logger("platform");

/**
 * 053 — Bandeja de solicitudes de la plataforma. Solo el pool de sistema; solo
 * metadatos y lo que la persona escribió al pedir (nunca contenido de chats).
 * Crear una solicitud nunca rompe lo que la originó: si falla, se registra.
 */

/** Uno solo por archivo, para que el guardarraíl lo cuente una vez. */
function sys() {
  return getSystemDb();
}

type Row = typeof schema.platformRequest.$inferSelect;

function toDto(r: Row): RequestDto {
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    orgName: r.sourceOrgName,
    orgId: r.sourceOrgId,
    fromEmail: r.fromEmail,
    title: r.title,
    body: r.body,
    note: r.note,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
  };
}

export async function createPlatformRequest(input: {
  kind: RequestKind;
  org: { id: string; name: string } | null;
  user: { id: string; email: string } | null;
  title: string;
  body?: string | null;
  detail?: Record<string, unknown>;
}): Promise<string | null> {
  try {
    const id = newId("platformRequest");
    await sys()
      .insert(schema.platformRequest)
      .values({
        id,
        kind: input.kind,
        sourceOrgId: input.org?.id ?? null,
        sourceOrgName: input.org?.name ?? null,
        fromUserId: input.user?.id ?? null,
        fromEmail: input.user?.email ?? null,
        title: input.title,
        body: input.body ?? null,
        detail: input.detail ?? null,
      });
    return id;
  } catch (err) {
    log.error("no se pudo guardar la solicitud", { kind: input.kind, err });
    return null;
  }
}

/** Quién pide y desde qué organización (solo metadatos), para armar la solicitud. */
export async function requesterInfo(organizationId: string, userId: string) {
  const [org] = await sys().select({ id: schema.organization.id, name: schema.organization.name }).from(schema.organization).where(eq(schema.organization.id, organizationId)).limit(1);
  const [who] = await sys().select({ id: schema.user.id, email: schema.user.email }).from(schema.user).where(eq(schema.user.id, userId)).limit(1);
  return { org: org ?? { id: organizationId, name: "(sin nombre)" }, user: who ?? null };
}

export async function listPlatformRequests(opts: { status?: RequestStatus; limit?: number; offset?: number; oldest?: boolean; after?: string } = {}): Promise<RequestDto[]> {
  const order = opts.oldest ? asc : desc;
  const a = schema.platformRequest;
  const cursor = opts.after ? sys().select({ at: a.createdAt, id: a.id }).from(a).where(eq(a.id, opts.after)) : undefined;
  const key = sql`(${a.createdAt}, ${a.id})`;
  const rows = await sys().select().from(a).where(and(
    opts.status ? eq(a.status, opts.status) : undefined,
    cursor ? (opts.oldest ? sql`${key} > ${cursor}` : sql`${key} < ${cursor}`) : undefined,
  ))
    .orderBy(order(a.createdAt), order(a.id))
    .offset(cursor ? 0 : opts.offset ?? 0)
    .limit(Math.min(opts.limit ?? 200, 500));
  return rows.map(toDto);
}

export async function platformRequestById(id: string) {
  const [row] = await sys().select().from(schema.platformRequest).where(eq(schema.platformRequest.id, id));
  return row ? toDto(row) : null;
}

export async function requestTotal(status?: RequestStatus) {
  const [row] = await sys().select({ n: count() }).from(schema.platformRequest)
    .where(status ? eq(schema.platformRequest.status, status) : undefined);
  return row?.n ?? 0;
}

/** Cuántas hay sin atender (nuevas + en proceso), para la insignia de la pestaña. */
export async function countOpenRequests(): Promise<{ new: number; inProgress: number }> {
  const rows = await sys()
    .select({ status: schema.platformRequest.status, n: count() })
    .from(schema.platformRequest)
    .where(inArray(schema.platformRequest.status, ["new", "in_progress"]))
    .groupBy(schema.platformRequest.status);
  return {
    new: rows.find((r) => r.status === "new")?.n ?? 0,
    inProgress: rows.find((r) => r.status === "in_progress")?.n ?? 0,
  };
}

export async function updatePlatformRequest(
  id: string,
  patch: { status?: RequestStatus; note?: string | null; revision?: string }
): Promise<RequestDto | null> {
  const now = new Date();
  const set: Partial<typeof schema.platformRequest.$inferInsert> = { updatedAt: now };
  if (patch.status) {
    set.status = patch.status;
    set.resolvedAt = resolvedAtFor(patch.status, now);
  }
  if (patch.note !== undefined) set.note = patch.note;
  const [row] = await sys()
    .update(schema.platformRequest)
    .set({ ...set, updatedAt: sql`greatest(clock_timestamp()::timestamp, ${schema.platformRequest.updatedAt} + interval '1 millisecond')` })
    .where(and(eq(schema.platformRequest.id, id), patch.revision
      ? sql`date_trunc('milliseconds', ${schema.platformRequest.updatedAt}) = ${patch.revision}::timestamp`
      : undefined))
    .returning();
  return row ? toDto(row) : null;
}

/** Aviso a «Avisos» de la organización de la plataforma (best-effort). */
export async function noticeToPlatform(sourceOrgId: string | null, text: string): Promise<void> {
  const platform = platformOrgId();
  if (!platform || platform === sourceOrgId) return;
  try {
    await runWithOrganization(platform, () => postSystemNotice(platform, text));
  } catch (err) {
    log.error("no se pudo avisar la solicitud", { err });
  }
}
