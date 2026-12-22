import { paymentAccess } from "@/lib/auth/payment-access";
import { paymentPage } from "@/lib/payments-page";
import { can } from "@/lib/auth/permissions";
import { apiError, withAuth } from "@/lib/api";
import { checkRateLimit } from "@/lib/rate-limit";
import { moduleOff } from "@/server/modules";
import { overview, syncPendingCheckouts } from "@/server/payments/store";
import { refreshStripeWebhook } from "@/server/payments/stripe-readiness";

export const dynamic = "force-dynamic";

/**
 * 051 — «Actualizar» de Pagos: pregunta a Stripe cómo van los cobros que siguen
 * pendientes (sin esperar el aviso automático) y devuelve la sección al día.
 */
export const POST = withAuth(
  async (session, req: Request) => {
    const options = paymentPage(req.url);
    if (!options) return apiError(400, "invalid_page", "La página de pagos no es válida.");
    const off = await moduleOff(session.organizationId, "pagos");
    if (off) return off;
    const limit = checkRateLimit(`paysync:${session.organizationId}`, { windowMs: 60 * 1000, max: 20 });
    if (!limit.allowed) return apiError(429, "rate_limited", "Un momento: ya actualizaste hace poco.");
    const access = paymentAccess(session.access);
    const before = new URL(req.url).searchParams.get("before") || undefined;
    if (before && before.length > 128) return apiError(400, "invalid_cursor", "El lote no es válido.");
    const [, sync] = await Promise.all([refreshStripeWebhook(session.organizationId),
      syncPendingCheckouts(session.organizationId, undefined, { access, before })]);
    const dto = await overview(access, options);
    dto.sync = sync;
    if (!can(session, "payments.create")) dto.links.forEach((link) => { link.url = ""; });
    return Response.json(dto, { headers: { "Cache-Control": "private, no-store" } });
  },
  { permission: "payments.manage" }
);
