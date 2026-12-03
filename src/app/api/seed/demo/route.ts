import { apiError, withAuth } from "@/lib/api";
import { getDb } from "@/lib/db";
import { DEMO_DATASETS, demoBlockReason, removeDemo, seedDemo } from "@/server/seed/demo";

export const dynamic = "force-dynamic";

/**
 * Carga el negocio demo (FR-075). Solo en una empresa realmente vacía (sin contactos, sin conocimiento y sin agente editado) — la
 * versión por script (`pnpm seed:demo`) permite recargar con --force.
 */
export const POST = withAuth(async (session, req: Request) => {
  const db = getDb();
  const reason = await demoBlockReason(db, session.organizationId);
  if (reason) return apiError(409, "not_empty", reason);
  // Opcional: ?negocio=tours carga la agencia de tours en vez de la ferretería.
  const negocio = new URL(req.url).searchParams.get("negocio") ?? "ferreteria";
  const dataset = DEMO_DATASETS[negocio];
  if (!dataset) return apiError(400, "bad_request", "Negocio de ejemplo desconocido");
  const result = await seedDemo(db, session.organizationId, dataset);
  return Response.json({ ok: true, ...result });
}, { permission: "settings.manage" });

/**
 * «Quitar ejemplo» (auditoría UX 2026-11, punto 6): borra solo lo que puso la
 * demo, en una transacción. Lo que la persona agregó después se queda.
 */
export const DELETE = withAuth(async (session) => {
  const result = await getDb().transaction((tx) => removeDemo(tx, session.organizationId));
  return Response.json({ ok: true, ...result });
}, { permission: "settings.manage" });
