import { boundedText } from "@/lib/bounded-body";
import { after } from "next/server";
import { apiError } from "@/lib/api";
import { logger } from "@/lib/log";
import { runWithOrganization } from "@/lib/request-context";
import { getOrgCredentials } from "@/server/credentials";
import { orgHasPagos } from "@/server/modules";
import { isOrgActive } from "@/server/platform-admin/org-status";
import { verifyStripeSignature } from "@/server/payments/stripe-api";
import { markStripeWebhookReceived, stripeWebhookReference } from "@/server/payments/webhook-inbox";
import { acceptsWebhooks } from "@/server/shutdown";
import { enqueueWebhookEvent, processSoon } from "@/server/webhooks/inbox";

export const dynamic = "force-dynamic";

const log = logger("payments");

type Params = { params: Promise<{ orgId: string }> };

/** Verifica y guarda el aviso antes de responder; el worker aplica y reintenta. */
export async function POST(req: Request, { params }: Params) {
  const { orgId } = await params;
  if (!/^org_[a-z0-9]{10,40}$/.test(orgId)) return new Response(null, { status: 404 });
  if (!acceptsWebhooks()) return new Response(null, { status: 503, headers: { "Retry-After": "5" } });
  if (!(await isOrgActive(orgId)) || !(await orgHasPagos(orgId))) return new Response(null, { status: 404 });
  const raw = await boundedText(req, 8 * 1024 * 1024);
  if (typeof raw !== "string") return raw;
  if (raw.length > 512_000) return new Response(null, { status: 413 });
  return runWithOrganization(orgId, async () => {
    const creds = await getOrgCredentials(orgId, "stripe");
    if (!creds.ok || !creds.value.webhookSecret || !creds.value.accountId)
      return new Response(null, { status: 404 });
    if (!verifyStripeSignature(raw, req.headers.get("stripe-signature"), creds.value.webhookSecret)) {
      return apiError(400, "bad_signature", "Firma inválida");
    }
    let event: unknown;
    try {
      event = JSON.parse(raw);
    } catch {
      return apiError(400, "invalid_body", "JSON inválido");
    }
    const scope = { organizationId: orgId, accountId: creds.value.accountId, livemode: creds.value.livemode };
    const reference = stripeWebhookReference(scope, event);
    if (!reference.ok) {
      return apiError(400, reference.code, reference.code === "mode" ? "Cuenta o modo incorrecto" : "Aviso incompleto");
    }
    if (reference.payload) {
      let id: string | null;
      try {
        id = await enqueueWebhookEvent("stripe", reference.payload);
      } catch {
        log.error("no se pudo guardar un aviso de Stripe", { org: orgId, type: reference.payload.event.type });
        return new Response(null, { status: 500 });
      }
      if (id) processSoon(id, after);
    }
    if (creds.value.webhookEndpointId) {
      await markStripeWebhookReceived({ ...scope, webhookEndpointId: creds.value.webhookEndpointId }).catch(() => {
        log.warn("no se pudo registrar la recepción del aviso de Stripe", { org: orgId });
      });
    }
    return new Response(null, { status: 200 });
  });
}
