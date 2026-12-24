import { lstat, rm } from "node:fs/promises";
import path from "node:path";
import { and, eq, inArray, ne, sql, isNull, gt } from "drizzle-orm";
import { getSystemDb, schema } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/log";
import { platformOrgId } from "@/server/platform";
import { verifyPassword } from "better-auth/crypto";
import { alias } from "drizzle-orm/pg-core";
import { can } from "@/lib/auth/permissions";
import { newId } from "@/lib/db/ids";
import { forgetOrgStatus } from "./org-status";

const log = logger("platform");

/** Lo que la persona escribe para confirmar el borrado. */
export const ERASE_PHRASE = "BORRAR TODO";

export class EraseError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "EraseError";
  }
}

function sys() {
  return getSystemDb();
}

/** Dos eventos de solo inserción. El primero, en la transacción del borrado,
 * permite retomar la limpieza aunque se cierre el proceso tras el COMMIT.
 * El segundo tiene un ID determinista para que la confirmación sea idempotente. */
const REQUEST = "organization.self_erase_cleanup_requested";
const COMPLETE = "organization.self_erase_cleanup_completed";
const PREFIX = "cleanup_";
const validDirectory = (id: string) => /^[a-zA-Z0-9_-]+$/.test(id) && id.toLowerCase() !== "team-chat";

async function finishCleanup(id: string, orgId: string): Promise<boolean> {
  try {
    const media = getEnv().MEDIA_DIR;
    if (!media || !validDirectory(orgId)) throw new Error("Ruta de archivos no válida");
    const root = path.resolve(media);
    if (!(await lstat(root)).isDirectory()) throw new Error("Almacenamiento no disponible");
    const team = path.join(root, "team-chat");
    const teamDir = await lstat(team).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return null;
    });
    if (teamDir && !teamDir.isDirectory()) throw new Error("Ruta de adjuntos no válida");
    await rm(path.join(root, orgId), { recursive: true, force: true });
    if (teamDir) await rm(path.join(team, orgId), { recursive: true, force: true });
    await sys().insert(schema.platformAuditLog).values({
      id: PREFIX + id, action: COMPLETE, targetOrgId: orgId,
    }).onConflictDoNothing();
    return true;
  } catch (err) {
    log.error("Limpieza de archivos pendiente de reintento", { org: orgId, err });
    return false;
  }
}

export async function retryErasedFiles() {
  const requested = schema.platformAuditLog;
  const completed = alias(requested, "completed");
  let cursor = "";
  for (;;) {
    const jobs = await sys().select({ id: requested.id, orgId: requested.targetOrgId })
      .from(requested)
      .leftJoin(completed, eq(completed.id, sql`${PREFIX}::text || ${requested.id}`))
      .leftJoin(schema.organization, eq(schema.organization.id, requested.targetOrgId))
      .where(and(eq(requested.action, REQUEST), gt(requested.id, cursor), isNull(completed.id), isNull(schema.organization.id)))
      .orderBy(requested.id).limit(25);
    if (!jobs.length) return;
    for (const job of jobs) {
      if (job.orgId) await finishCleanup(job.id, job.orgId);
      cursor = job.id;
    }
  }
}

let started = false;
export function startErasedFilesRecovery() {
  if (started) return;
  started = true;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await retryErasedFiles();
    } catch (err) {
      log.error("No se pudo consultar la limpieza pendiente", { err });
    } finally {
      running = false;
    }
  };
  void run();
  setInterval(run, 5 * 60_000).unref();
}

/** Operación irreversible. No incluye copias de respaldo ni servicios externos. */
export async function eraseOwnOrganization(input: {
  organizationId: string;
  userId: string;
  confirm: string;
  password: string;
  ip: string | null;
}): Promise<{ rows: number; accounts: number; cleanupPending: boolean }> {
  if (input.confirm.trim() !== ERASE_PHRASE) {
    throw new EraseError(422, "confirm_mismatch", `Para borrar escribe exactamente «${ERASE_PHRASE}».`);
  }
  if (input.organizationId === platformOrgId()) {
    throw new EraseError(422, "platform_org", "La organización de la plataforma no se puede borrar.");
  }
  if (!validDirectory(input.organizationId)) {
    throw new EraseError(409, "invalid_directory", "Contacta con soporte antes de eliminar este negocio.");
  }
  const jobId = newId("platformAudit");
  const result = await sys().transaction(async (db) => {
    const [org] = await db
      .select({ id: schema.organization.id, name: schema.organization.name, status: schema.organization.status })
      .from(schema.organization)
      .where(eq(schema.organization.id, input.organizationId))
      .limit(1).for("update");
    if (!org) throw new EraseError(404, "not_found", "Organización no encontrada.");

    if (org.status !== "active") throw new EraseError(403, "inactive", "El negocio no está activo.");
    const children = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.organization)
      .where(eq(schema.organization.parentId, org.id));
    if ((children[0]?.n ?? 0) > 0) {
      throw new EraseError(409, "has_children", "Este negocio tiene organizaciones que dependen de él. Pide ayuda a soporte.");
    }

    // Cuentas que solo pertenecen a este negocio (un usuario pertenece a uno solo, pero se comprueba).
    const members = await db
      .select({ userId: schema.member.userId, role: schema.member.role })
      .from(schema.member)
      .where(eq(schema.member.organizationId, org.id)).for("update");
    const actor = members.find((m) => m.userId === input.userId);
    if (!actor || !can(actor, "data.erase")) throw new EraseError(403, "forbidden", "No tienes permiso para eliminar este negocio.");
    const [account] = await db.select({ hash: schema.account.password }).from(schema.account)
      .where(and(eq(schema.account.userId, actor.userId), eq(schema.account.providerId, "credential")))
      .limit(1).for("update");
    if (!account?.hash || !input.password || !(await verifyPassword({ hash: account.hash, password: input.password }))) {
      throw new EraseError(403, "reauth_required", "No pudimos confirmar tu contraseña actual. El negocio se conserva.");
    }
    const memberIds = members.map((m) => m.userId);
    // Las claves foráneas impiden añadir una membresía durante la comprobación.
    await db.select({ id: schema.user.id }).from(schema.user)
      .where(inArray(schema.user.id, memberIds)).orderBy(schema.user.id).for("update");
    const elsewhere = memberIds.length
      ? await db
          .select({ userId: schema.member.userId })
          .from(schema.member)
          .where(and(inArray(schema.member.userId, memberIds), ne(schema.member.organizationId, org.id)))
      : [];
    const keep = new Set(elsewhere.map((m) => m.userId));
    const accountIds = memberIds.filter((id) => !keep.has(id));

    // Cuántas filas de negocio se van (solo un conteo para la bitácora).
    const tables = await db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.columns where table_schema = 'public' and column_name = 'organization_id'`
    );
    let rows = 0;
    for (const { table_name } of tables as unknown as { table_name: string }[]) {
      if (!/^[a-z0-9_]+$/.test(table_name)) continue;
      const r = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from ${sql.identifier(table_name)} where organization_id = ${org.id}`
      );
      rows += Number((r as unknown as { n: number }[])[0]?.n ?? 0);
    }

    await db.insert(schema.platformAuditLog).values({
      id: jobId, action: REQUEST, targetOrgId: org.id, targetOrgName: org.name,
      detail: { filas: rows, cuentas: accountIds.length }, ip: input.ip,
    });
    if (accountIds.length > 0) await db.delete(schema.session).where(inArray(schema.session.userId, accountIds));
    await db.delete(schema.organization).where(eq(schema.organization.id, org.id));
    if (accountIds.length > 0) await db.delete(schema.user).where(inArray(schema.user.id, accountIds));
    return { rows, accounts: accountIds.length };
  });
  forgetOrgStatus(input.organizationId);
  const complete = await finishCleanup(jobId, input.organizationId);
  return { ...result, cleanupPending: !complete };
}
