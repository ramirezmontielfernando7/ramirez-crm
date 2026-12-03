import { rm } from "node:fs/promises";
import path from "node:path";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { getSystemDb, schema } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/log";
import { platformOrgId } from "@/server/platform";
import { recordPlatformAudit } from "./audit";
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

/**
 * «Borrar todos mis datos»: el Propietario borra su negocio YA, sin los 30
 * días de gracia del borrado de plataforma. Hace lo mismo que
 * `scripts/purge-organization.mjs`: borra la organización (todo lo de dominio
 * cuelga de ella con ON DELETE CASCADE), las cuentas de sus personas que no
 * pertenecen a otro negocio y sus archivos en MEDIA_DIR. De la bitácora de
 * plataforma solo queda UNA fila mínima: organización y fecha, sin contenido.
 *
 * Irreversible. No cubre las copias de respaldo que ya existan (se renuevan
 * solas) ni lo que esté del lado de Meta (cuenta de WhatsApp Business).
 */
export async function eraseOwnOrganization(input: {
  organizationId: string;
  userId: string;
  confirm: string;
  ip: string | null;
}): Promise<{ rows: number; accounts: number }> {
  if (input.confirm.trim() !== ERASE_PHRASE) {
    throw new EraseError(422, "confirm_mismatch", `Para borrar escribe exactamente «${ERASE_PHRASE}».`);
  }
  if (input.organizationId === platformOrgId()) {
    throw new EraseError(422, "platform_org", "La organización de la plataforma no se puede borrar.");
  }
  const db = getSystemDb();
  const [org] = await db
    .select({ id: schema.organization.id, name: schema.organization.name })
    .from(schema.organization)
    .where(eq(schema.organization.id, input.organizationId))
    .limit(1);
  if (!org) throw new EraseError(404, "not_found", "Organización no encontrada.");

  const children = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.organization)
    .where(eq(schema.organization.parentId, org.id));
  if ((children[0]?.n ?? 0) > 0) {
    throw new EraseError(409, "has_children", "Este negocio tiene organizaciones que dependen de él. Pide ayuda a soporte.");
  }

  // Cuentas que solo pertenecen a este negocio (un usuario pertenece a uno solo, pero se comprueba).
  const members = await db
    .select({ userId: schema.member.userId })
    .from(schema.member)
    .where(eq(schema.member.organizationId, org.id));
  const memberIds = members.map((m) => m.userId);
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

  await db.transaction(async (tx) => {
    // Fuera en el acto: sus sesiones se cierran.
    if (accountIds.length > 0) await tx.delete(schema.session).where(inArray(schema.session.userId, accountIds));
    await tx.delete(schema.organization).where(eq(schema.organization.id, org.id));
    if (accountIds.length > 0) await tx.delete(schema.user).where(inArray(schema.user.id, accountIds));
  });
  forgetOrgStatus(org.id);

  // Archivos (adjuntos, marca, chat de equipo). Si falla, la base ya quedó limpia: se avisa en el registro.
  const media = getEnv().MEDIA_DIR;
  if (media) {
    for (const dir of [path.resolve(media, org.id), path.resolve(media, "team-chat", org.id)]) {
      await rm(dir, { recursive: true, force: true }).catch((err: unknown) =>
        log.error("no se pudo borrar una carpeta de archivos al borrar un negocio", { org: org.id, err })
      );
    }
  }

  // Una sola fila mínima: quién (la organización) y cuándo. Sin contenido.
  await recordPlatformAudit({
    actor: null,
    action: "organization.self_erased",
    org: { id: org.id, name: org.name },
    detail: { filas: rows, cuentas: accountIds.length },
    ip: input.ip,
  });
  return { rows, accounts: accountIds.length };
}
