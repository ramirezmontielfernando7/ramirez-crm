import { eq, isNotNull, lte } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { getEnv } from "@/lib/env";
import { getOrgCredentials, type StripeCreds } from "@/server/credentials";
import { STRIPE_API_VERSION, stripeCall, WEBHOOK_EVENTS } from "./stripe-api";

const w = schema.stripeCredentials;
const CONFIG_TTL_MS = 5 * 60 * 1000;

export type StripeEndpoint = {
  id?: string;
  status?: string;
  url?: string;
  livemode?: boolean;
  api_version?: string | null;
  enabled_events?: string[];
  secret?: string;
};

export const webhookUrl = (organizationId: string) =>
  getEnv().APP_BASE_URL.replace(/\/$/, "") + "/api/webhooks/stripe/" + organizationId;

export function endpointMatches(
  endpoint: StripeEndpoint | null,
  scope: { id: string; url: string; livemode: boolean },
): boolean {
  return (
    endpoint?.id === scope.id &&
    endpoint.status === "enabled" &&
    endpoint.url === scope.url &&
    endpoint.livemode === scope.livemode &&
    endpoint.api_version === STRIPE_API_VERSION &&
    Array.isArray(endpoint.enabled_events) &&
    WEBHOOK_EVENTS.every((event) => endpoint.enabled_events!.includes(event))
  );
}

export function hasVerifiedStripeWebhook(row: {
  accountId: string | null;
  webhookEndpointId: string | null;
  webhookSecretCipher: string | null;
  webhookSecretIv: string | null;
  webhookSecretTag: string | null;
  webhookConfiguredAt: Date | null;
}, now = Date.now()): boolean {
  const age = row.webhookConfiguredAt ? now - row.webhookConfiguredAt.getTime() : Infinity;
  return !!(
    row.accountId && row.webhookEndpointId && row.webhookSecretCipher &&
    row.webhookSecretIv && row.webhookSecretTag && age >= 0 && age < CONFIG_TTL_MS
  );
}

/** Lee el endpoint registrado, sin repararlo ni cambiar la cuenta por sí solo. */
export async function checkStripeWebhook(
  organizationId: string,
  creds: StripeCreds,
  force = false,
): Promise<boolean> {
  const { accountId, webhookEndpointId: endpointId, livemode, webhookSecret, secretKey } = creds;
  if (!accountId || !endpointId || !webhookSecret || !/^we_[A-Za-z0-9_]+$/.test(endpointId)) return false;
  const filter = scoped(w.organizationId, organizationId,
    eq(w.accountId, accountId), eq(w.livemode, livemode),
    eq(w.webhookEndpointId, endpointId), eq(w.status, "connected"));
  const [row] = await getDb().select().from(w).where(filter).limit(1);
  if (!row) return false;
  if (!force && hasVerifiedStripeWebhook(row)) return true;

  const checkedAt = new Date();
  const endpoint = await stripeCall<StripeEndpoint>(secretKey, "GET", "/v1/webhook_endpoints/" + endpointId)
    .catch(() => null);
  const ok = endpointMatches(endpoint, { id: endpointId, url: webhookUrl(organizationId), livemode });
  // No pisa una verificación más reciente ni un endpoint ya rotado.
  const rows = await getDb().update(w).set({ webhookConfiguredAt: ok ? checkedAt : null, updatedAt: checkedAt })
    .where(scoped(w.organizationId, organizationId, filter, isNotNull(w.webhookSecretCipher),
      lte(w.updatedAt, checkedAt)))
    .returning({ id: w.id });
  return ok && rows.length === 1;
}

export async function refreshStripeWebhook(organizationId: string): Promise<void> {
  const creds = await getOrgCredentials(organizationId, "stripe", { requireUsable: true });
  if (creds.ok) await checkStripeWebhook(organizationId, creds.value, true);
}
