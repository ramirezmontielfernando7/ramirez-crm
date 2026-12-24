import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { reauthenticate } from "@/server/platform-admin/admins";
import { failedWebhookSummary, retryFailedWebhook } from "@/server/webhooks/inbox";
import { actorOf, withPlatformAdmin } from "@/server/platform-admin/http";
import { listUnroutedGroups, UNROUTED_MAX_ROWS, UNROUTED_RETENTION_DAYS } from "@/server/webhooks/unrouted";

export const dynamic = "force-dynamic";

/**
 * 040 — Webhooks sin ruta: lo que llegó firmado por Meta para un número,
 * WABA o página que ninguna organización tiene (o cuya organización no
 * opera), agrupado por llave. Solo metadatos: el contenido no sale.
 */
export const GET = withPlatformAdmin(async (_admin, _ip, req) => {
  const offset = Number(new URL(req.url).searchParams.get("offset"));
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) return apiError(400, "offset", "Página no válida.");
  const { groups, total } = await listUnroutedGroups();
  return Response.json({
    groups: groups.map((g) => ({ ...g, firstAt: g.firstAt.toISOString(), lastAt: g.lastAt.toISOString() })),
    total,
    failed: await failedWebhookSummary(new Date(), offset),
    retentionDays: UNROUTED_RETENTION_DAYS,
    maxRows: UNROUTED_MAX_ROWS,
  });
});

const retry = z.object({
  id: z.string().min(1).max(128),
  password: z.string().min(1).max(200),
  confirmed: z.literal(true),
}).strict();

export const POST = withPlatformAdmin(async (admin, ip, req) => {
  const body = await parseBody(req, retry);
  if (!body.ok) return body.response;
  const auth = await reauthenticate(admin, body.data.password, ip);
  if (!auth.ok) return auth.reason === "locked"
    ? apiError(423, "locked", "Reautenticación bloqueada temporalmente.")
    : apiError(403, "wrong_password", "Contraseña de administrador incorrecta.");
  if (!await retryFailedWebhook(body.data.id, actorOf(admin), ip)) {
    return apiError(409, "not_retryable", "El evento ya no admite este reintento. Actualiza la lista.");
  }
  return Response.json({ queued: true }, { status: 202 });
});
