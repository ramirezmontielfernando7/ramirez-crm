import { getSql } from "@/lib/db";
import { logger } from "@/lib/log";

/**
 * Auditoría DF-12 — ¿La app conecta con un usuario que RESPETA el
 * aislamiento entre empresas (RLS)?
 *
 * Las barreras de la base (`FORCE ROW LEVEL SECURITY`, ver docs/rls.md)
 * solo sirven si `DATABASE_URL` usa `vocero_app`. Si apunta a `postgres` (o a
 * cualquier usuario superusuario o con BYPASSRLS), todo funciona igual y
 * `/api/health` se veía sano, pero una consulta con un error ya no tendría
 * la red de seguridad. Al arrancar se comprueba y:
 *
 * - si está bien, no dice nada;
 * - si no, lo grita en el log con el arreglo; con `DB_ROLE_STRICT=true` el
 *   arranque además FALLA (para no atender así). Por defecto solo avisa, para
 *   no tumbar una instalación que todavía no separó sus usuarios.
 *
 * El resultado sale también en `/api/health` (`rls`): `true` = aislamiento
 * activo; `false` = no. Solo un sí/no, sin nombres de usuarios.
 */

type DbRoleCheck = { user: string; superuser: boolean; bypassRls: boolean; safe: boolean };

const log = logger("boot");

const globalForCheck = globalThis as unknown as { __voceroDbRole?: DbRoleCheck | null };

/** El último resultado (null si todavía no se comprobó o falló la consulta). */
export function lastDbRoleCheck(): DbRoleCheck | null {
  return globalForCheck.__voceroDbRole ?? null;
}

export async function checkDbRole(): Promise<DbRoleCheck | null> {
  let row: { user: string; superuser: boolean; bypass: boolean; policies: boolean } | undefined;
  try {
    [row] = await getSql()<{ user: string; superuser: boolean; bypass: boolean; policies: boolean }[]>`
      select current_user as "user", r.rolsuper as superuser, r.rolbypassrls as bypass,
        (select count(*) = 5
           from pg_catalog.pg_class c
           join pg_catalog.pg_namespace n on n.oid = c.relnamespace
           join pg_catalog.pg_policy p on p.polrelid = c.oid
          where n.nspname = 'public'
            and c.relname in ('contact', 'conversation', 'message', 'lead', 'organization')
            and c.relrowsecurity and c.relforcerowsecurity
            and p.polname = 'aislamiento_por_organizacion' and p.polcmd = '*'
            and pg_catalog.row_security_active(c.oid)
            and p.polqual is not null and p.polwithcheck is not null
            and exists (
              select 1 from pg_catalog.unnest(p.polroles) as roles(role_oid)
              where case when role_oid = 0 then true
                         else pg_catalog.pg_has_role(role_oid, 'USAGE') end
            )
        ) as policies
      from pg_catalog.pg_roles r where r.rolname = current_user
    `;
  } catch (err) {
    log.error("no se pudo comprobar con qué usuario conecta la app a la base", { err });
  }
  if (!row) {
    globalForCheck.__voceroDbRole = null;
    const message = "DF-12: no se pudo verificar el aislamiento entre empresas al arrancar.";
    if (process.env.DB_ROLE_STRICT === "true") throw new Error(message);
    log.warn(message);
    return null;
  }
  const result: DbRoleCheck = { user: row.user, superuser: row.superuser, bypassRls: row.bypass, safe: row.superuser === false && row.bypass === false && row.policies === true };
  globalForCheck.__voceroDbRole = result;
  if (!result.safe) {
    const msg = !row.superuser && !row.bypass
      ? "DF-12: faltan políticas de aislamiento o RLS forzado en tablas críticas. Verifica las migraciones."
      : `DF-12: la app conecta a la base como «${result.user}», que ${result.superuser ? "es superusuario" : "tiene BYPASSRLS"}: ` +
      "el aislamiento entre empresas de la base (RLS) NO está activo. Arreglo: en el entorno pon DATABASE_URL con el usuario " +
      "vocero_app y DATABASE_URL_SYSTEM con vocero_system (y sus contraseñas VOCERO_APP_DB_PASSWORD / VOCERO_SYSTEM_DB_PASSWORD); " +
      "ver docs/roles-de-bd.md.";
    log.error(msg);
    if (process.env.DB_ROLE_STRICT === "true") throw new Error(msg);
  }
  return result;
}
