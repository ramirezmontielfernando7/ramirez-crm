import { getSql, getSystemSql } from "@/lib/db";
import { APP_VERSION, resolveCommit } from "@/lib/version";
import { isShuttingDown } from "@/server/shutdown";
import { checkDbRole, lastDbRoleCheck } from "@/server/db-role-check";

export const dynamic = "force-dynamic";

// Evitar que un proxy devuelva un 200 antiguo durante una incidencia.
function healthResponse(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(req: Request) {
  // Operación 1: apagándose, el contenedor deja de decirse sano (no se
  // consulta la base: sus pools están por cerrarse).
  if (isShuttingDown()) {
    return healthResponse(
      { ok: false, error: { code: "shutting_down", message: "Apagándose" } },
      503
    );
  }
  try {
    // PR 3: los DOS pools (vocero_app y vocero_system). Una contraseña mal
    // puesta en cualquiera deja el contenedor sin salud y la plataforma no
    // lo pone en servicio: el anterior sigue atendiendo.
    await Promise.all([getSql()`select 1`, getSystemSql()`select 1`]);
    // La versión viaja aquí a propósito: confirmar un despliegue tiene que
    // poder hacerse con un `curl`, desde un script o desde la plataforma de
    // hosting, sin abrir la app ni iniciar sesión. Es la única forma de que un
    // pipeline pueda comprobar que el build que subió es el que corre.
    //
    // `commitVerified` dice de dónde salió `commit`: `true` si se congeló en
    // el build, `false` si es el `SOURCE_COMMIT` que la plataforma puso en el
    // entorno — que puede estar desfasado (#50). Un pipeline que compare
    // commits tiene que exigir `true`; `commit` sigue ahí igual para no romper
    // a quien ya lo lee.
    const { commit, verified } = resolveCommit();
    // DF-12: aislamiento entre empresas activo en la base (solo sí/no).
    // Los orquestadores pueden verificar el rol sin cambiar el contrato de salud básico.
    const ready = process.env.DB_ROLE_STRICT === "true" || new URL(req.url).searchParams.get("ready") === "1";
    const role = ready ? await checkDbRole() : lastDbRoleCheck();
    if (ready && !role?.safe) {
      return healthResponse({ ok: false, rls: false, error: { code: "db_role_unverified" } }, 503);
    }
    return healthResponse({
      ok: true,
      version: APP_VERSION,
      ...(commit ? { commit, commitVerified: verified } : {}),
      ...(role ? { rls: role.safe } : {}),
    });
  } catch {
    return healthResponse(
      { ok: false, error: { code: "db_unavailable", message: "Base de datos no disponible" } },
      503
    );
  }
}
