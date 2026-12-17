import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { runWithOrganization } from "@/lib/request-context";
import { orgHasPagos } from "@/server/modules";
import { isOrgActive } from "@/server/platform-admin/org-status";
import { applyStripeEvent } from "./store";
import { stripeDate } from "./payment-evidence";
import { WEBHOOK_EVENTS } from "./stripe-api";

export type StripeWebhookScope = {
  organizationId: string;
  accountId: string;
  livemode: boolean;
};

type StripeObjectReference = Record<string, unknown> & {
  id?: string;
  customer?: string;
  metadata?: Record<string, string>;
};

export type StripeWebhookPayload = StripeWebhookScope & {
  event: { id: string; created?: number; type: (typeof WEBHOOK_EVENTS)[number]; data: { object: StripeObjectReference } };
};

const supportedTypes = new Set<string>(WEBHOOK_EVENTS);

function asObject(x: unknown): Record<string, unknown> | null {
  return x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
}

function identifier(x: unknown, prefix = ""): string | undefined {
  return typeof x === "string" && x.startsWith(prefix) && /^[a-zA-Z0-9_-]{1,160}$/.test(x) ? x : undefined;
}

/** Solo después de verificar la firma: prepara una referencia al evento, no su contenido. */
export function stripeWebhookReference(
  scope: StripeWebhookScope,
  input: unknown,
): { ok: true; payload: StripeWebhookPayload | null } | { ok: false; code: "mode" | "invalid_body" } {
  const event = asObject(input);
  const id = identifier(event?.id, "evt_");
  if (!event || !id || typeof event.type !== "string") return { ok: false, code: "invalid_body" };
  if (event.livemode !== scope.livemode || (event.account != null && event.account !== scope.accountId))
    return { ok: false, code: "mode" };
  if (!supportedTypes.has(event.type)) return { ok: true, payload: null };

  const data = asObject(event.data);
  const object = asObject(data?.object);
  if (!object) return { ok: false, code: "invalid_body" };
  const objectId = identifier(object.id);
  const customer = identifier(object.customer, "cus_");
  if (event.type.startsWith("checkout.session.") || event.type.startsWith("customer.subscription.")) {
    if (!objectId) return { ok: false, code: "invalid_body" };
  } else if (!customer) {
    // Un PaymentIntent que nunca tuvo cliente no interviene en el saldo SPEI.
    return { ok: true, payload: null };
  }

  // La fecha de una sesión completada pero aún sin pagar no acredita un ingreso.
  const confirmsPayment = event.type === "payment_intent.succeeded" ||
    event.type === "checkout.session.async_payment_succeeded" ||
    (event.type === "checkout.session.completed" && object.payment_status === "paid");
  const confirmation = confirmsPayment && stripeDate(event.created) ? { created: Number(event.created) } : {};
  const ref: StripeObjectReference = {};
  if (objectId) ref.id = objectId;
  if (customer) ref.customer = customer;
  const suppliedMetadata = asObject(object.metadata);
  const metadata: Record<string, string> = {};
  for (const key of ["organization_id", "link_id", "dashfort_order", "dashfort_profile"] as const) {
    const v = identifier(suppliedMetadata?.[key]);
    if (v) metadata[key] = v;
  }
  if (Object.keys(metadata).length) ref.metadata = metadata;
  return {
    ok: true,
    payload: {
      ...scope,
      event: { id, ...confirmation, type: event.type as StripeWebhookPayload["event"]["type"], data: { object: ref } },
    },
  };
}

export function stripeWebhookIdentity(p: StripeWebhookPayload): string {
  return JSON.stringify([p.organizationId, p.accountId, p.livemode, p.event.id]);
}

export async function processStripeWebhookPayload(payload: StripeWebhookPayload): Promise<void> {
  const { organizationId, accountId, livemode, event } = payload;
  try {
    if (!(await isOrgActive(organizationId)) || !(await orgHasPagos(organizationId))) throw new Error();
    await runWithOrganization(organizationId, () =>
      applyStripeEvent(organizationId, event, false, { accountId, livemode }),
    );
  } catch {
    // La bandeja guarda el último error: no propagar respuestas de Stripe con datos personales.
    throw new Error("Aviso de Stripe pendiente de conciliación");
  }
}

/** Una firma válida demuestra recepción solo en la configuración que la verificó. */
export async function markStripeWebhookReceived(scope: StripeWebhookScope & { webhookEndpointId: string }): Promise<void> {
  const c = schema.stripeCredentials;
  await getDb()
    .update(c)
    .set({ webhookReceivedAt: new Date() })
    .where(
      scoped(
        c.organizationId,
        scope.organizationId,
        eq(c.accountId, scope.accountId),
        eq(c.livemode, scope.livemode),
        eq(c.webhookEndpointId, scope.webhookEndpointId),
      ),
    );
}
