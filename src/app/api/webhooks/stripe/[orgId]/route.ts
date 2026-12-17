import { apiError } from "@/lib/api";
import { logger } from "@/lib/log";
import { runWithOrganization } from "@/lib/request-context";
import { getOrgCredentials } from "@/server/credentials";
import { orgHasPagos } from "@/server/modules";
import { isOrgActive } from "@/server/platform-admin/org-status";
import { applyStripeEvent } from "@/server/payments/store";
import { verifyStripeSignature } from "@/server/payments/stripe-api";
import { acceptsWebhooks } from "@/server/shutdown";

export const dynamic = "force-dynamic";

const log = logger("payments");

type Params = { params: Promise<{ orgId: string }> };

/**
 * 051 — Los avisos de Stripe de UN negocio (pago hecho, ficha emitida, pago
 * fallido, suscripción cambiada). La organización va en la dirección y la
 * AUTENTICIDAD la da la firma con el secreto del webhook de ese negocio
 * (`Stripe-Signature`, HMAC-SHA256, 5 minutos de tolerancia): sin firma
 * válida, 400 sin efectos. Idempotente: Stripe repite avisos.
 */
export async function POST(req: Request, { params }: Params) {
  const { orgId } = await params;
  if (!/^org_[a-z0-9]{10,40}$/.test(orgId)) return new Response(null, { status: 404 });
  if (!acceptsWebhooks()) return new Response(null, { status: 503, headers: { "Retry-After": "5" } });
  if (!(await isOrgActive(orgId)) || !(await orgHasPagos(orgId))) return new Response(null, { status: 404 });
  const raw = await req.text();
  if (raw.length > 512_000) return new Response(null, { status: 413 });
  return runWithOrganization(orgId, async () => {
    const creds = await getOrgCredentials(orgId, "stripe");
    if (!creds.ok || !creds.value.webhookSecret) return new Response(null, { status: 404 });
    if (!verifyStripeSignature(raw, req.headers.get("stripe-signature"), creds.value.webhookSecret)) {
      return apiError(400, "bad_signature", "Firma inválida");
    }
    let event: {
      livemode: boolean;
      account?: string;
      id: string;
      type: string;
      data: { object: Record<string, unknown> };
    };
    try {
      event = JSON.parse(raw);
    } catch {
      return apiError(400, "invalid_body", "JSON inválido");
    }
    if (!event?.id || typeof event.type !== "string" || !event.data?.object)
      return apiError(400, "invalid_body", "Aviso incompleto");
    try {
      if (event.livemode !== creds.value.livemode || (event.account && event.account !== creds.value.accountId))
        return apiError(400, "mode", "Cuenta o modo incorrecto");
      await applyStripeEvent(orgId, event);
    } catch (err) {
      // 500: Stripe lo reintenta (varias horas).
      log.error("no se pudo aplicar un aviso de Stripe", {
        org: orgId,
        type: event.type,
        error: err instanceof Error ? err.name : "unknown",
      });
      return new Response(null, { status: 500 });
    }
    return new Response(null, { status: 200 });
  });
}
