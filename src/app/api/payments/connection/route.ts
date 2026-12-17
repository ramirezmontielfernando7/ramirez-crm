import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { moduleOff } from "@/server/modules";
import { connectStripe, disconnectStripe, PaymentsError } from "@/server/payments/store";

export const dynamic = "force-dynamic";

/**
 * 051 — Conectar la cuenta de Stripe del negocio (permiso de administración de pagos). La
 * llave viaja una vez, se comprueba con Stripe y se guarda cifrada; hacia
 * fuera solo vuelven sus últimos 4.
 */
export const PUT = withAuth(
  async (session, req: Request) => {
    const off = await moduleOff(session.organizationId, "pagos");
    if (off) return off;
    const body = await parseBody(req, z.object({ secretKey: z.string().trim().min(10).max(300) }).strict());
    if (!body.ok) return body.response;
    try {
      const connection = await connectStripe(session.organizationId, body.data.secretKey);
      return Response.json({ connection });
    } catch (err) {
      if (err instanceof PaymentsError) return apiError(err.code === "stripe_failed" ? 502 : 422, err.code, err.message);
      throw err;
    }
  },
  { permission: "payments.manage" }
);

export const DELETE = withAuth(
  async (session) => {
    const off = await moduleOff(session.organizationId, "pagos");
    if (off) return off;
    await disconnectStripe(session.organizationId);
    return Response.json({ ok: true });
  },
  { permission: "payments.manage" }
);
