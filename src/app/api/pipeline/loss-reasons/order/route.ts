import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { listLossReasons, reorderLossReasons } from "@/server/leads/loss-reasons";

export const dynamic = "force-dynamic";

const orderSchema = z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(200) });

/** Guarda el orden de los motivos completo y de una vez (todo o nada). */
export const PUT = withAuth(
  async (session, req: Request) => {
    const body = await parseBody(req, orderSchema);
    if (!body.ok) return body.response;
    const ok = await reorderLossReasons(session.organizationId, body.data.ids);
    if (!ok) return apiError(404, "not_found", "Algún motivo no existe");
    return Response.json({ reasons: await listLossReasons(session.organizationId) });
  },
  { permission: "pipeline.edit" }
);
