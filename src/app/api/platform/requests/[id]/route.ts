import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { NOTE_MAX, REQUEST_STATUSES } from "@/lib/platform-requests";
import { updatePlatformRequest } from "@/server/platform-admin/requests";
import { withPlatformAdmin } from "@/server/platform-admin/http";

export const dynamic = "force-dynamic";

const patchSchema = z
  .object({ revision: z.string().datetime().optional(), status: z.enum(REQUEST_STATUSES).optional(), note: z.string().trim().max(NOTE_MAX).nullable().optional() })
  .strict()
  .refine((v) => v.status !== undefined || v.note !== undefined, "Nada que cambiar");

/** 053 — Cambiar el estado o la nota de una solicitud (solo administradores). */
export const PATCH = withPlatformAdmin(async (_admin, _ip, req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const parsed = await parseBody(req, patchSchema);
  if (!parsed.ok) return parsed.response;
  const row = await updatePlatformRequest(id, parsed.data);
  if (!row && parsed.data.revision) return apiError(409, "request_changed", "La solicitud cambió. Copia tu nota y actualiza la lista para comparar.");
  if (!row) return apiError(404, "not_found", "No existe esa solicitud");
  return Response.json({ request: row });
});
