import { paymentAccess } from "@/lib/auth/payment-access";
import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { formatMoneyCents } from "@/lib/money";
import { CONCEPT_MAX, paymentMessageText } from "@/lib/payments";
import { getConversation } from "@/server/inbox/queries";
import { SEND_ERROR_STATUS } from "@/server/inbox/send-http";
import { SendError, sendText } from "@/server/inbox/send";
import { moduleOff } from "@/server/modules";
import { checkRateLimit } from "@/lib/rate-limit";
import { billingConnection, createLink, linksOfConversation, PaymentsError, syncPendingCheckouts } from "@/server/payments/store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * 051 — ¿Este negocio ya puede mandar links de pago desde el chat? Y los links
 * que ya se mandaron aquí con su estado. Con `?sync=1` primero consulta a Stripe
 * los que siguen pendientes (no espera el aviso automático).
 */
export const GET = withAuth(async (session, req: Request, ctx: Params) => {
  const off = await moduleOff(session.organizationId, "pagos");
  if (off) return off;
  const { id } = await ctx.params;
  if (!(await getConversation(paymentAccess(session.access), id))) return apiError(404, "not_found", "Conversación no encontrada");
  const connection = await billingConnection(session.organizationId);
  let links = await linksOfConversation(session.organizationId, id);
  const pending = links.filter((l) => l.status === "pending" || l.status === "awaiting");
  if (new URL(req.url).searchParams.get("sync") === "1" && pending.length > 0) {
    const limit = checkRateLimit(`paysync:${session.organizationId}`, { windowMs: 60 * 1000, max: 20 });
    if (limit.allowed) {
      await syncPendingCheckouts(session.organizationId, pending.map((l) => l.id));
      links = await linksOfConversation(session.organizationId, id);
    }
  }
  const connected = connection.connected && connection.status === "connected";
  return Response.json({ ready: !!(connected && connection.connected && connection.webhook), connected, links },
    { headers: { "Cache-Control": "private, no-store" } });
}, { permission: "payments.read" });

/**
 * 051 — Crea un link de pago por el monto y concepto que escribió la persona y
 * lo manda al chat. Se exige acceso financiero al contacto y permiso de creación.
 */
export const POST = withAuth(async (session, req: Request, ctx: Params) => {
  const off = await moduleOff(session.organizationId, "pagos");
  if (off) return off;
  const { id } = await ctx.params;
  // 020: un chat ajeno es tan 404 como leerlo.
  const conversation = await getConversation(paymentAccess(session.access), id);
  if (!conversation) return apiError(404, "not_found", "Conversación no encontrada");
  const body = await parseBody(
    req,
    z
      .object({
        concept: z.string().trim().min(1).max(CONCEPT_MAX),
        amountCents: z.number().int(),
        kind: z.enum(["one_time", "monthly"]).default("one_time"),
      })
      .strict()
  );
  if (!body.ok) return body.response;
  try {
    const link = await createLink({
      organizationId: session.organizationId,
      userId: session.userId,
      contactId: conversation.contact.id,
      conversationId: id,
      ...body.data,
    });
    const text = paymentMessageText({
      concept: link.concept,
      amountLabel: formatMoneyCents(link.amountCents, "MXN") ?? "",
      kind: link.kind,
      url: link.url,
    });
    const result = await sendText({
      conversationId: id,
      organizationId: session.organizationId,
      text,
      allowDirect: true,
    });
    return Response.json({ messageId: result.messageId, linkId: link.id, url: link.url }, { status: 201 });
  } catch (err) {
    if (err instanceof PaymentsError) return apiError(422, err.code, err.message);
    if (err instanceof SendError) return apiError(SEND_ERROR_STATUS[err.code], err.code, err.message);
    throw err;
  }
}, { permission: "payments.create" });
