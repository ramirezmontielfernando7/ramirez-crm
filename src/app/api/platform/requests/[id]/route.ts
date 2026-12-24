import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { NOTE_MAX, REQUEST_STATUSES } from "@/lib/platform-requests";
import { platformRequestById, updatePlatformRequest } from "@/server/platform-admin/requests";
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
  if (!row && parsed.data.revision) {
    const current = await platformRequestById(id);
    if (current) return Response.json({
      error: { code: "request_changed", message: "La solicitud cambió. Revisa la versión del equipo antes de guardar." },
      current,
    }, { status: 409 });
  }
  if (!row) return apiError(404, "not_found", "No existe esa solicitud");
  return Response.json({ request: row });
});
