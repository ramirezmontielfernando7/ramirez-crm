import { paymentPage } from "@/lib/payments-page";
import { paymentAccess } from "@/lib/auth/payment-access";
import { can } from "@/lib/auth/permissions";
import { apiError, withAuth } from "@/lib/api";
import { moduleOff } from "@/server/modules";
import { overview } from "@/server/payments/store";

export const dynamic = "force-dynamic";

/** 051 — Todo lo de la sección Pagos: conexión, links, cobros y suscripciones. */
export const GET = withAuth(
  async (session, req: Request) => {
    const options = paymentPage(req.url);
    if (!options) return apiError(400, "invalid_page", "La página de pagos no es válida.");
    const off = await moduleOff(session.organizationId, "pagos");
    if (off) return off;
    const dto = await overview(paymentAccess(session.access), options);
    if (!can(session, "payments.manage") && dto.connection.connected) {
      dto.connection.last4 = "";
      delete dto.connection.accountId;
    }
    if (!can(session, "payments.create")) dto.links.forEach((link) => { link.url = ""; });
    return Response.json(dto, { headers: { "Cache-Control": "private, no-store" } });
  },
  { permission: "payments.read" }
);

