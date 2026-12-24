import { z } from "zod";
import { withAuth, parseBody, apiError } from "@/lib/api";
import { paymentAccess } from "@/lib/auth/payment-access";
import { can } from "@/lib/auth/permissions";
import { checkRateLimit } from "@/lib/rate-limit";
import { getContactById } from "@/server/contacts";
import { getConversation } from "@/server/inbox/queries";
import { moduleOff } from "@/server/modules";
import {
  settlement,
  applyBalance,
  account,
  ledger,
  instructions,
  revoke,
  syncCash,
  authorize,
  SpeiError,
} from "@/server/payments/spei";
import { StripeApiError } from "@/server/payments/stripe-api";
import { readyConnection, PaymentsError } from "@/server/payments/store";
export const dynamic = "force-dynamic";
const shape = z
  .object({
    contactId: z.string().min(1).max(100),
    action: z.enum(["settlement", "instructions", "revoke", "sync", "apply", "authorize"]),
    payout: z
      .string()
      .regex(/^po_[A-Za-z0-9_]{1,120}$/)
      .optional(),
    amount: z.number().int().optional(),
    reference: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{3,64}$/)
      .optional(),
    confirmed: z.literal(true).optional(),
  })
  .strict();
function failure(err: unknown) {
  if (err instanceof SpeiError || err instanceof PaymentsError) return apiError(409, "spei", err.message);
  if (err instanceof StripeApiError && (err.status === 401 || err.status === 403))
    return apiError(502, "stripe_access", "Stripe rechazó el acceso del negocio. Pide al administrador que revise la llave y los permisos de SPEI.");
  return apiError(
    502,
    "stripe",
    err instanceof StripeApiError && err.status === 400
      ? "Stripe rechazó la solicitud. Pide al administrador que revise SPEI en MXN para el negocio."
      : "No se pudo verificar Stripe. Reintenta con la misma referencia.",
  );
}
export const GET = withAuth(
  async (session, req: Request) => {
    const off = await moduleOff(session.organizationId, "pagos");
    if (off) return off;
    const query = z.object({
      conversation: z.string().max(128).optional(), contact: z.string().max(128).optional(),
      page: z.coerce.number().int().min(0).max(40000000).optional(),
      search: z.string().max(200).optional(), state: z.string().max(64).optional(),
      method: z.string().max(64).optional(),
      from: z.string().datetime().optional(), to: z.string().datetime().optional(),
    }).safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!query.success) return apiError(400, "invalid", "Filtros de pagos inválidos.");
    if (query.data.from && query.data.to && Date.parse(query.data.from) >= Date.parse(query.data.to)) {
      return apiError(400, "invalid_range", "El intervalo de pagos no es válido.");
    }
    const id = query.data.conversation;
    const chat = id ? await getConversation(paymentAccess(session.access), id) : null;
    if (id && !chat) return apiError(404, "missing", "Chat no disponible");
    try {
      const x = await account(session.organizationId);
      return Response.json(
        { ...(await ledger(x, paymentAccess(session.access), chat?.contact.id, query.data)), contactId: chat?.contact.id },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    } catch (err) {
      return failure(err);
    }
  },
  { permission: "payments.read" },
);
export const POST = withAuth(
  async (session, req: Request) => {
    const off = await moduleOff(session.organizationId, "pagos");
    if (off) return off;
    const body = await parseBody(req, shape);
    if (!body.ok) return body.response;
    const { action, contactId, amount, reference, confirmed } = body.data;
    const required = {
      settlement: ["payments.reports"],
      instructions: ["payments.create"],
      revoke: ["payments.manage"],
      sync: ["payments.reconcile"],
      apply: ["payments.reconcile"],
      authorize: ["payments.create", "payments.reconcile"],
    } as const;
    if (!required[action].every((permission) => can(session, permission)))
      return apiError(403, "forbidden", "No tienes permiso para esta operación de pagos.");
    if (!checkRateLimit("spei:" + session.organizationId + ":" + session.userId, { windowMs: 60000, max: 30 }).allowed)
      return apiError(429, "limit", "Espera un minuto.");
    const ct = await getContactById(paymentAccess(session.access), contactId);
    if (!ct) return apiError(404, "missing", "Contacto no disponible");
    try {
      const x = await account(session.organizationId);
      if (action === "instructions" || action === "authorize") {
        const ready = await readyConnection(session.organizationId);
        if (ready.accountId !== x.accountId || ready.livemode !== x.livemode)
          return apiError(409, "stripe", "Cambió la cuenta de Stripe. Inténtalo de nuevo.");
      }
      if (action === "settlement") {
        if (!reference) return apiError(422, "missing", "Indica la venta.");
        return Response.json(await settlement(x, contactId, reference, body.data.payout), {
          headers: { "Cache-Control": "private, no-store" },
        });
      }
      if (action === "instructions")
        return Response.json(await instructions(x, ct, session.userId), {
          headers: { "Cache-Control": "private, no-store" },
        });
      if (action === "revoke") await revoke(x, contactId, session.userId);
      if (action === "authorize") {
        if (!confirmed || !amount || !reference)
          return apiError(422, "authorization", "Confirma el importe y la referencia de la venta.");
        await authorize(x, contactId, session.userId, reference.toUpperCase(), amount);
      }
      if (action === "apply") {
        if (!confirmed || !reference) return apiError(422, "authorization", "Confirma la referencia.");
        await applyBalance(x, contactId, session.userId, reference.toUpperCase());
      }
      if (action === "sync") {
        const { profiles } = await ledger(x, paymentAccess(session.access), contactId);
        if (profiles[0]) await syncCash(x, profiles[0].customer);
      }
      return Response.json({ ok: true });
    } catch (err) {
      return failure(err);
    }
  },
  { permission: "payments.read" },
);
