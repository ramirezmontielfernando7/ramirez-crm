import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { moduleOff } from "@/server/modules";
import { setLinkActive } from "@/server/payments/store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 051 — Apagar o volver a encender un link (un link apagado ya no abre el pago). */
export const PATCH = withAuth(
  async (session, req: Request, ctx: Params) => {
    const off = await moduleOff(session.organizationId, "pagos");
    if (off) return off;
    const { id } = await ctx.params;
    const body = await parseBody(req, z.object({ active: z.boolean() }).strict());
    if (!body.ok) return body.response;
    const ok = await setLinkActive(session.organizationId, id, body.data.active);
    if (!ok) return apiError(404, "not_found", "Link no encontrado");
    return Response.json({ ok: true });
  },
  { permission: "payments.read" }
);
