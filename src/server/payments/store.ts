import { PAYMENT_PAGE_SIZE as LIST_LIMIT, type PaymentPage } from "@/lib/payments-page";
import { account, customer, syncCash, type Intent } from "./spei";
import { chargeEvidence, stripeDate } from "./payment-evidence";
import { randomBytes } from "node:crypto";
import { count, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { getDb, schema, withTenant } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped, scopedContacts, type Access } from "@/lib/db/tenant";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/log";
import {
  CONCEPT_MAX,
  cleanConcept,
  isActiveSubscription,
  looksLikeStripeSecretKey,
  methodsFor,
  PAYMENT_CURRENCY,
  validAmountCents,
  type CheckoutStatus,
  type PaymentCheckoutDto,
  type PaymentChatLinkDto,
  type PaymentConnectionDto,
  type PaymentKind,
  type PaymentLinkDto,
  type PaymentsOverviewDto,
  type CheckoutSync,
  type PaymentSubscriptionDto,
} from "@/lib/payments";
import { contactLabel } from "@/lib/phone-search";
import { getOrgCredentials, sealForStorage, type StripeCreds } from "@/server/credentials";
import { STRIPE_API_VERSION, stripeCall, StripeApiError, WEBHOOK_EVENTS } from "./stripe-api";
import { checkStripeWebhook, endpointMatches, hasVerifiedStripeWebhook, webhookUrl, type StripeEndpoint } from "./stripe-readiness";
import { canRetireFixedCheckout, chooseFixedCheckout, isCheckoutReservationRecoverable, type FixedCheckoutAttempt } from "./checkout-policy";

/**
 * 051 — Pagos con Stripe: la puerta única de los datos de cobro.
 *
 * Todo corre a nombre de UNA organización (contexto de `withAuth` o
 * `runWithOrganization`); jamás se llama a Stripe dentro de una transacción.
 * La llave secreta y el secreto del webhook solo existen cifrados
 * (`src/server/credentials/`); hacia fuera sale lo que muestra `connectionOf`
 * (últimos 4). Un fallo de Stripe se dice en español y no toca nada más.
 */

const log = logger("payments");

export class PaymentsError extends Error {
  constructor(
    readonly code:
      | "not_connected"
      | "bad_key"
      | "stripe_failed"
      | "invalid_amount"
      | "invalid_concept"
      | "link_not_found"
      | "link_inactive",
    message: string,
  ) {
    super(message);
    this.name = "PaymentsError";
  }
}

function baseUrl(): string {
  return getEnv().APP_BASE_URL.replace(/\/$/, "");
}

export function linkUrl(token: string): string {
  return `${baseUrl()}/pagar/${token}`;
}

/* ------------------------------ conexión ------------------------------ */

export async function connectionOf(organizationId: string): Promise<PaymentConnectionDto> {
  const [row] = await getDb()
    .select()
    .from(schema.stripeCredentials)
    .where(scoped(schema.stripeCredentials.organizationId, organizationId))
    .limit(1);
  if (!row) return { connected: false };
  const webhook = row.status === "connected" && hasVerifiedStripeWebhook(row);
  return {
    connected: true,
    status: row.status,
    accountName: row.accountName,
    accountId: row.accountId,
    livemode: row.livemode,
    last4: row.secretLast4,
    webhook,
    webhookState: !webhook ? "pending" : row.webhookReceivedAt ? "receiving" : "configured",
  };
}

/** Una verificación caducada no significa que el negocio se haya desconectado. */
export async function billingConnection(organizationId: string): Promise<PaymentConnectionDto> {
  const current = await connectionOf(organizationId);
  if (!current.connected || current.status !== "connected" || current.webhook) return current;
  const creds = await getOrgCredentials(organizationId, "stripe", { requireUsable: true });
  if (!creds.ok || !creds.value.webhookEndpointId || !creds.value.webhookSecret) return current;
  await checkStripeWebhook(organizationId, creds.value);
  // Otra petición puede haber ganado la actualización condicional.
  return connectionOf(organizationId);
}

type StripeAccount = {
  id?: string;
  business_profile?: { name?: string | null } | null;
  settings?: { dashboard?: { display_name?: string | null } | null } | null;
  email?: string | null;
};

/**
 * Conecta la cuenta de Stripe del negocio: comprueba la llave (pide la cuenta),
 * registra el aviso automático (webhook) y guarda todo cifrado. Si el aviso no
 * se pudo registrar (p. ej. la dirección de la app no es pública todavía), la
 * conexión queda pero «avisos» sale apagado y la pantalla lo dice.
 */
export async function connectStripe(organizationId: string, rawKey: string): Promise<PaymentConnectionDto> {
  const secretKey = rawKey.trim();
  if (!looksLikeStripeSecretKey(secretKey)) {
    throw new PaymentsError("bad_key", "Esa llave no parece de Stripe. Empieza con sk_live_ o sk_test_ (o rk_…).");
  }
  let account: StripeAccount;
  try {
    account = await stripeCall<StripeAccount>(secretKey, "GET", "/v1/account");
  } catch (err) {
    if (err instanceof StripeApiError && (err.status === 401 || err.status === 403)) {
      throw new PaymentsError("bad_key", "Stripe no aceptó esa llave. Cópiala de nuevo desde tu panel de Stripe.");
    }
    throw new PaymentsError("stripe_failed", "No pude hablar con Stripe. Inténtalo en un minuto.");
  }
  if (!account?.id || !/^acct_[A-Za-z0-9_]+$/.test(account.id))
    throw new PaymentsError("stripe_failed", "Stripe no identificó la cuenta de cobro.");
  const accountId = account.id;
  const livemode = /_live_/.test(secretKey);
  const accountName =
    account.business_profile?.name ?? account.settings?.dashboard?.display_name ?? account.email ?? null;

  // Ajustar eventos en el endpoint existente conserva su secreto y la entrega en curso.
  const previous = await getOrgCredentials(organizationId, "stripe");
  const url = webhookUrl(organizationId);
  let endpointId: string | null = null;
  let webhookSecret: string | null = null;
  let sameEndpoint = false;
  try {
    if (previous.ok && previous.value.accountId === accountId && previous.value.livemode === livemode &&
        previous.value.webhookSecret && previous.value.webhookEndpointId &&
        /^we_[A-Za-z0-9_]+$/.test(previous.value.webhookEndpointId)) {
      const id = previous.value.webhookEndpointId;
      const path = "/v1/webhook_endpoints/" + id;
      const scope = { id, url, livemode };
      let endpoint = await stripeCall<StripeEndpoint>(secretKey, "GET", path).catch(() => null);
      if (endpoint?.id === id && endpoint.livemode === livemode && endpoint.api_version === STRIPE_API_VERSION) {
        if (!endpointMatches(endpoint, scope)) {
          endpoint = await stripeCall<StripeEndpoint>(secretKey, "POST", path, {
            url, disabled: false, enabled_events: [...WEBHOOK_EVENTS],
          });
        }
        if (endpointMatches(endpoint, scope)) {
          endpointId = id;
          webhookSecret = previous.value.webhookSecret;
          sameEndpoint = true;
        }
      }
    }
    if (!endpointId) {
      const endpoint = await stripeCall<StripeEndpoint>(secretKey, "POST", "/v1/webhook_endpoints", {
        url, enabled_events: [...WEBHOOK_EVENTS], description: "Dashfort — avisos de pagos",
        api_version: STRIPE_API_VERSION,
      });
      const id = endpoint?.id;
      if (id && /^we_[A-Za-z0-9_]+$/.test(id)) {
        if (endpointMatches(endpoint, { id, url, livemode }) && endpoint.secret?.startsWith("whsec_")) {
          endpointId = id;
          webhookSecret = endpoint.secret;
        } else {
          await stripeCall(secretKey, "DELETE", "/v1/webhook_endpoints/" + id).catch(() => null);
        }
      }
    }
  } catch (err) {
    log.warn("no se pudo registrar el aviso (webhook) de Stripe", {
      org: organizationId, code: err instanceof StripeApiError ? err.code : "error",
    });
  }

  if (previous.ok && previous.value.webhookEndpointId && !webhookSecret)
    throw new PaymentsError(
      "stripe_failed",
      "Conservamos tu conexión anterior porque Stripe no verificó el nuevo webhook.",
    );
  const sealedKey = sealForStorage(secretKey);
  const sealedHook = webhookSecret ? sealForStorage(webhookSecret) : null;
  const values = {
    accountId,
    accountName,
    livemode,
    secretCipher: sealedKey.cipher,
    secretIv: sealedKey.iv,
    secretTag: sealedKey.tag,
    secretLast4: secretKey.slice(-4),
    webhookEndpointId: endpointId,
    webhookConfiguredAt: endpointId && webhookSecret ? new Date() : null,
    webhookReceivedAt: sameEndpoint ? undefined : null,
    webhookSecretCipher: sealedHook?.cipher ?? null,
    webhookSecretIv: sealedHook?.iv ?? null,
    webhookSecretTag: sealedHook?.tag ?? null,
    keyVersion: sealedKey.keyVersion,
    status: "connected" as const,
  };
  await getDb()
    .insert(schema.stripeCredentials)
    .values({ id: newId("stripeCredentials"), organizationId, ...values })
    .onConflictDoUpdate({
      target: [schema.stripeCredentials.organizationId],
      set: { ...values, updatedAt: new Date() },
    });
  if (previous.ok && previous.value.webhookEndpointId && previous.value.webhookEndpointId !== endpointId) {
    await stripeCall(
      previous.value.secretKey,
      "DELETE",
      `/v1/webhook_endpoints/${previous.value.webhookEndpointId}`,
    ).catch(() => null);
  }

  return connectionOf(organizationId);
}

export async function disconnectStripe(organizationId: string): Promise<void> {
  const creds = await getOrgCredentials(organizationId, "stripe");
  if (creds.ok && creds.value.webhookEndpointId) {
    await stripeCall(creds.value.secretKey, "DELETE", `/v1/webhook_endpoints/${creds.value.webhookEndpointId}`).catch(
      () => null,
    );
  }
  await getDb().delete(schema.stripeCredentials).where(scoped(schema.stripeCredentials.organizationId, organizationId));
}

async function markStripeError(organizationId: string): Promise<void> {
  await getDb()
    .update(schema.stripeCredentials)
    .set({ status: "error", updatedAt: new Date() })
    .where(scoped(schema.stripeCredentials.organizationId, organizationId));
}

/** La lectura y conciliación siguen disponibles. La emisión requiere avisos verificados. */
export async function readyConnection(organizationId: string): Promise<StripeCreds & { accountId: string }> {
  const creds = await getOrgCredentials(organizationId, "stripe", { requireUsable: true });
  if (!creds.ok || !creds.value.accountId) {
    throw new PaymentsError("not_connected", "El negocio no puede cobrar en este momento.");
  }
  if (!(await checkStripeWebhook(organizationId, creds.value))) {
    throw new PaymentsError("not_connected", "Verifica los avisos de Stripe en Pagos antes de emitir un cobro.");
  }
  return { ...creds.value, accountId: creds.value.accountId };
}

/* -------------------------------- links -------------------------------- */

export async function createLink(input: {
  organizationId: string;
  userId: string;
  kind: PaymentKind;
  concept: string;
  amountCents: number;
  contactId?: string | null;
  conversationId?: string | null;
}): Promise<{ id: string; token: string; url: string; concept: string; amountCents: number; kind: PaymentKind }> {
  const concept = cleanConcept(input.concept);
  if (!concept) throw new PaymentsError("invalid_concept", "Escribe para qué es el cobro.");
  if (concept.length > CONCEPT_MAX) throw new PaymentsError("invalid_concept", "El concepto es muy largo.");
  if (!validAmountCents(input.amountCents)) {
    throw new PaymentsError("invalid_amount", "El monto debe estar entre $10 y $1,000,000 pesos.");
  }
  const conn = await readyConnection(input.organizationId);

  const token = `${input.organizationId}~${randomBytes(15).toString("hex")}`;
  const id = newId("paymentLink");
  await getDb()
    .insert(schema.paymentLink)
    .values({
      stripeAccount: conn.accountId,
      stripeLive: conn.livemode,
      id,
      organizationId: input.organizationId,
      token,
      kind: input.kind,
      concept,
      amountCents: input.amountCents,
      currency: PAYMENT_CURRENCY,
      contactId: input.contactId ?? null,
      conversationId: input.conversationId ?? null,
      createdBy: input.userId,
    });
  return { id, token, url: linkUrl(token), concept, amountCents: input.amountCents, kind: input.kind };
}

function currentMode(connection: Awaited<ReturnType<typeof connectionOf>>) {
  return (t: typeof schema.paymentSubscription | typeof schema.paymentCheckout | typeof schema.paymentLink) =>
    connection.connected && connection.accountId
      ? sql`(${t.stripeLive}=${connection.livemode} and ${t.stripeAccount}=${connection.accountId})`
      : sql`false`;
}

export async function setLinkActive(access: Access, linkId: string, active: boolean): Promise<boolean> {
  const link = schema.paymentLink;
  const conn = await connectionOf(access.organizationId);
  const rows = await getDb()
    .update(link)
    .set({ active, updatedAt: new Date() })
    .where(scopedContacts(link.organizationId, access, link.contactId, eq(link.id, linkId), currentMode(conn)(link)))
    .returning({ id: schema.paymentLink.id });
  return rows.length > 0;
}

/** Lo que la página pública enseña de un link (nada del cliente ni de Stripe). */
export async function publicLinkOf(
  organizationId: string,
  token: string,
): Promise<{
  concept: string;
  amountCents: number;
  kind: PaymentKind;
  active: boolean;
  paid: boolean;
  businessName: string;
} | null> {
  const [link] = await getDb()
    .select()
    .from(schema.paymentLink)
    .where(scoped(schema.paymentLink.organizationId, organizationId, eq(schema.paymentLink.token, token)))
    .limit(1);
  if (!link) return null;
  const connection = await connectionOf(organizationId);
  if (!connection.connected || !connection.accountId ||
    !belongsToConnection(link, { accountId: connection.accountId, livemode: connection.livemode })) return null;
  const [paidRow] = await getDb()
    .select({ n: count() })
    .from(schema.paymentCheckout)
    .where(
      scoped(
        schema.paymentCheckout.organizationId,
        organizationId,
        eq(schema.paymentCheckout.linkId, link.id),
        currentMode(connection)(schema.paymentCheckout),
        eq(schema.paymentCheckout.status, "paid"),
      ),
    );
  const [org] = await getDb()
    .select({ name: schema.organization.name })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);
  return {
    concept: link.concept,
    amountCents: link.amountCents,
    kind: link.kind,
    active: link.active,
    paid: link.kind === "one_time" && (paidRow?.n ?? 0) > 0,
    businessName: org?.name ?? "",
  };
}

type SessionResponse = { id: string; url?: string | null; expires_at?: number | null };
type StripeScope = { accountId: string; livemode: boolean };
type LinkRow = typeof schema.paymentLink.$inferSelect;
type CheckoutRow = typeof schema.paymentCheckout.$inferSelect;

function belongsToConnection(
  row: { stripeAccount: string | null; stripeLive: boolean | null },
  scope: StripeScope,
): boolean {
  return row.stripeAccount === scope.accountId && row.stripeLive === scope.livemode;
}

type FixedPlan = { kind: "create"; generation: number; reservedAt: Date }
  | { kind: "verify" | "reuse"; row: CheckoutRow }
  | { kind: "paid" | "review" | "wait" };

async function planFixedCheckout(
  link: LinkRow,
  scope: StripeScope,
  observed: Map<string, FixedCheckoutAttempt["remote"]>,
): Promise<FixedPlan> {
  const l = schema.paymentLink;
  const c = schema.paymentCheckout;
  return withTenant(link.organizationId, async (tx) => {
    const [locked] = await tx.select().from(l)
      .where(scoped(l.organizationId, link.organizationId, eq(l.id, link.id))).for("update");
    if (!locked?.active || !belongsToConnection(locked, scope)) {
      throw new PaymentsError("link_inactive", "Este enlace ya no está disponible.");
    }
    const rows = await tx.select().from(c)
      .where(scoped(c.organizationId, link.organizationId, eq(c.linkId, link.id),
        or(isNull(c.retiredAt), eq(c.status, "paid"),
          locked.checkoutSessionId ? eq(c.stripeSessionId, locked.checkoutSessionId) : undefined))).limit(101);
    if (rows.length > 100 || rows.some((row) => !belongsToConnection(row, scope))) return { kind: "review" };
    const previous = locked.checkoutSessionId;
    // En caso de escritura incompleta jamás se crea otra sesión por deducción.
    if (previous && !rows.some((r) => r.stripeSessionId === previous)) return { kind: "review" };
    const choice = chooseFixedCheckout(rows.filter((r) => !r.retiredAt || r.status === "paid").map((row) => ({
      sessionId: row.stripeSessionId, status: row.status, remote: observed.get(row.stripeSessionId),
    })));
    if (choice.kind === "verify" || choice.kind === "reuse") {
      return { kind: choice.kind, row: rows.find((r) => r.stripeSessionId === choice.sessionId)! };
    }
    if (choice.kind === "wait") {
      const waiting = rows.find((r) => r.status === "awaiting" && !observed.has(r.stripeSessionId));
      return waiting ? { kind: "verify", row: waiting } : { kind: "wait" };
    }
    if (choice.kind === "paid" || choice.kind === "review") return { kind: choice.kind };
    if (!previous && locked.checkoutStartedAt) {
      if (!isCheckoutReservationRecoverable(locked.checkoutStartedAt)) return { kind: "review" };
      return { kind: "create", generation: locked.checkoutGeneration, reservedAt: locked.checkoutStartedAt };
    }
    const reservedAt = new Date();
    const generation = locked.checkoutGeneration + 1;
    await tx.update(l).set({
      checkoutGeneration: generation, checkoutStartedAt: reservedAt, checkoutSessionId: null,
    }).where(scoped(l.organizationId, link.organizationId, eq(l.id, link.id)));
    return { kind: "create", generation, reservedAt };
  });
}

async function observeFixedCheckout(scope: StripeScope & { secretKey: string }, link: LinkRow, row: CheckoutRow) {
  const session = await stripeCall<Record<string, unknown>>(
    scope.secretKey, "GET", "/v1/checkout/sessions/" + encodeURIComponent(row.stripeSessionId),
  );
  const metadata = session?.metadata as Record<string, unknown> | undefined;
  if (session?.id !== row.stripeSessionId || session.livemode !== scope.livemode ||
      session.currency !== link.currency.toLowerCase() || session.amount_total !== link.amountCents ||
      session.mode !== "payment" || metadata?.link_id !== link.id || metadata.organization_id !== link.organizationId) {
    throw new PaymentsError("stripe_failed", "Stripe devolvió una sesión que no coincide con esta venta.");
  }
  let intentStatus: string | null | undefined = session.payment_intent === null ? null : undefined;
  if (typeof session.payment_intent === "string") {
    const pi = await stripeCall<Intent>(scope.secretKey, "GET", "/v1/payment_intents/" + encodeURIComponent(session.payment_intent));
    if (pi?.id !== session.payment_intent || pi.livemode !== scope.livemode ||
        pi.currency !== link.currency.toLowerCase() || pi.amount !== link.amountCents) {
      throw new PaymentsError("stripe_failed", "El pago pendiente no coincide con esta venta.");
    }
    intentStatus = pi.status;
  }
  if (session.status !== "open") {
    await applyStripeEvent(link.organizationId, {
      id: "sync_" + row.stripeSessionId, type: "checkout.session.completed", data: { object: session },
    }, true, scope);
  }
  const state = { status: asString(session.status), paymentStatus: asString(session.payment_status), intentStatus };
  if (canRetireFixedCheckout({ sessionId: row.stripeSessionId, status: row.status, remote: state })) {
    const c = schema.paymentCheckout;
    await getDb().update(c).set({ retiredAt: new Date(), status: "expired", updatedAt: new Date() })
      .where(scoped(c.organizationId, link.organizationId, eq(c.id, row.id), eq(c.linkId, link.id),
        eq(c.stripeAccount, scope.accountId), eq(c.stripeLive, scope.livemode), ne(c.status, "paid")));
  }
  return { session, state };
}


/**
 * Quien abre el link y toca «Pagar»: se crea el cobro en Stripe (con tarjeta,
 * OXXO y SPEI según el monto) y se devuelve la dirección de Stripe a la que
 * mandarlo. Un pago único reutiliza la sesión vigente y solo cuenta sesiones distintas.
 */
export async function startCheckout(organizationId: string, token: string, attempt?: string): Promise<{ url: string }> {
  const [link] = await getDb()
    .select()
    .from(schema.paymentLink)
    .where(scoped(schema.paymentLink.organizationId, organizationId, eq(schema.paymentLink.token, token)))
    .limit(1);
  if (!link) throw new PaymentsError("link_not_found", "Este link no existe.");
  if (!link.active) throw new PaymentsError("link_inactive", "Este link ya no está disponible.");

  if (link.stripeAccount === null || link.stripeLive === null) {
    throw new PaymentsError("link_inactive", "Este enlace antiguo no es cobrable. Pide uno nuevo al negocio.");
  }
  const creds = await readyConnection(organizationId);
  if (!belongsToConnection(link, creds)) {
    throw new PaymentsError("link_inactive", "El enlace corresponde a otra conexión.");
  }
  const key = creds.secretKey;
  let reservation: Extract<FixedPlan, { kind: "create" }> | null = null;
  if (link.kind === "one_time") {
    const observed = new Map<string, FixedCheckoutAttempt["remote"]>();
    const urls = new Map<string, string>();
    for (let n = 0; n < 3; n++) {
      const plan = await planFixedCheckout(link, creds, observed);
      if (plan.kind === "paid") throw new PaymentsError("link_inactive", "Esta venta ya está pagada.");
      if (plan.kind === "review") {
        throw new PaymentsError("link_inactive", "Esta venta requiere revisión. Pide al negocio que verifique el cobro anterior.");
      }
      if (plan.kind === "wait") {
        throw new PaymentsError("link_inactive", "Ya hay un pago en proceso. Usa las instrucciones emitidas o consulta al negocio.");
      }
      if (plan.kind === "create") {
        if (!isCheckoutReservationRecoverable(plan.reservedAt))
          throw new PaymentsError("stripe_failed", "El cobro requiere verificar la reserva anterior.");
        reservation = plan;
        break;
      }
      if (plan.kind === "reuse") {
        const url = urls.get(plan.row.stripeSessionId);
        if (url && url === plan.row.stripeUrl) return { url };
        throw new PaymentsError("stripe_failed", "No pude recuperar la página de pago.");
      }
      if (plan.kind === "verify") {
        const checked = await observeFixedCheckout(creds, link, plan.row).catch(() => null);
        if (!checked) throw new PaymentsError("stripe_failed", "No pude verificar el pago anterior. Intenta de nuevo en un minuto.");
        observed.set(plan.row.stripeSessionId, checked.state);
        if (typeof checked.session.url === "string") urls.set(plan.row.stripeSessionId, checked.session.url);
      }
    }
    if (!reservation) throw new PaymentsError("stripe_failed", "El cobro se está verificando. Inténtalo de nuevo.");
  }

  let contactName: string | null = null;
  if (link.contactId) {
    const [ct] = await getDb()
      .select({ name: schema.contact.name, phone: schema.contact.phone })
      .from(schema.contact)
      .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, link.contactId)))
      .limit(1);
    if (ct) contactName = contactLabel(ct);
  }

  const operation = reservation
    ? "checkout-fixed-" + link.id + "-" + reservation.generation
    : "checkout-" + link.id + "-" + (attempt ?? randomBytes(16).toString("hex"));
  const methods = methodsFor(link.kind, link.amountCents);
  const returnUrl = linkUrl(token);
  const monthly = link.kind === "monthly";
  const params: Record<string, unknown> = {
    mode: monthly ? "subscription" : "payment",
    locale: "es-419",
    success_url: `${returnUrl}?ok=1&sid={CHECKOUT_SESSION_ID}`,
    cancel_url: `${returnUrl}?cancelado=1`,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: link.currency.toLowerCase(),
          unit_amount: link.amountCents,
          product_data: { name: link.concept },
          ...(monthly ? { recurring: { interval: "month" } } : {}),
        },
      },
    ],
    payment_method_types: methods,
    metadata: { link_id: link.id, organization_id: organizationId },
  };
  if (monthly) {
    params.subscription_data = { metadata: { link_id: link.id, organization_id: organizationId } };
  } else {
    if (methods.includes("oxxo")) {
      params.payment_method_options = { oxxo: { expires_after_days: 3 } };
    }
    if (methods.includes("customer_balance")) {
      params.payment_method_options = {
        ...(params.payment_method_options as object | undefined),
        customer_balance: { funding_type: "bank_transfer", bank_transfer: { type: "mx_bank_transfer" } },
      };
    }
  }

  let session: SessionResponse;
  try {
    if (!monthly && link.contactId) {
      const x = { organizationId, accountId: creds.accountId, key, livemode: creds.livemode };
      params.customer = (await customer(x, link.contactId, contactName ?? "", "checkout")).customerId;
    } else if (!monthly) {
      // La transferencia SPEI de Stripe exige un cliente (Customer).
      const customer = await stripeCall<{ id: string }>(
        key,
        "POST",
        "/v1/customers",
        {
          ...(contactName ? { name: contactName } : {}),
          metadata: { link_id: link.id, organization_id: organizationId },
        },
        operation + "-customer",
      );
      params.customer = customer.id;
    }
    try {
      session = await stripeCall<SessionResponse>(
        key,
        "POST",
        "/v1/checkout/sessions",
        params as Record<string, never>,
        operation,
      );
    } catch (first) {
      // Una cuenta recién abierta puede no tener OXXO o SPEI activados: Stripe
      // rechaza el cobro (400). No se pierde la venta: se reintenta solo con tarjeta.
      // Un segundo conjunto de parámetros no puede convivir con la reserva
      // fija. No abras una sesión alternativa mientras existe una operación.
      if (reservation || !(first instanceof StripeApiError) || first.status !== 400 || methods.length === 1) throw first;
      log.warn("Stripe rechazó los métodos; se reintenta con tarjeta", {
        org: organizationId,
        code: first.code,
      });
      const { payment_method_options: _omit, ...rest } = params;
      void _omit;
      session = await stripeCall<SessionResponse>(
        key,
        "POST",
        "/v1/checkout/sessions",
        {
          ...rest,
          payment_method_types: ["card"],
        } as unknown as Record<string, never>,
        operation + "-card",
      );
    }
  } catch (err) {
    if (err instanceof StripeApiError && err.status === 401) await markStripeError(organizationId);
    log.warn("Stripe no creó el cobro", {
      org: organizationId,
      code: err instanceof StripeApiError ? err.code : "error",
    });
    throw new PaymentsError("stripe_failed", "No pude abrir el pago en este momento. Inténtalo de nuevo en un minuto.");
  }
  if (!session?.url || !/^cs_[A-Za-z0-9_]+$/.test(session.id)) {
    throw new PaymentsError("stripe_failed", "Stripe no devolvió la página de pago.");
  }

  const c = schema.paymentCheckout;
  const l = schema.paymentLink;
  const mayReturn = await withTenant(organizationId, async (tx) => {
    const [locked] = await tx.select().from(l)
      .where(scoped(l.organizationId, organizationId, eq(l.id, link.id))).for("update");
    if (!locked || !belongsToConnection(locked, creds)) return false;
    if (reservation && (locked.checkoutGeneration !== reservation.generation ||
      (locked.checkoutSessionId && locked.checkoutSessionId !== session.id))) {
      throw new PaymentsError("stripe_failed", "La sesión no coincide con la reserva. Revisa el cobro en Stripe.");
    }
    const inserted = await tx.insert(c).values({
      id: newId("paymentCheckout"), organizationId, linkId: link.id,
      stripeSessionId: session.id, stripeAccount: creds.accountId, stripeLive: creds.livemode,
      stripeUrl: session.url, status: "open", amountCents: link.amountCents, currency: link.currency,
      expiresAt: session.expires_at ? new Date(session.expires_at * 1000) : null,
    }).onConflictDoNothing().returning({ id: c.id });
    if (!inserted.length) {
      const [existing] = await tx.select().from(c).where(scoped(c.organizationId, organizationId, eq(c.stripeSessionId, session.id)));
      if (!existing || !belongsToConnection(existing, creds) || existing.linkId !== link.id) {
        throw new PaymentsError("stripe_failed", "No pude asociar la sesión con esta venta.");
      }
      if (existing.status !== "open") return false;
    }
    await tx.update(l).set({
      ...(reservation ? { checkoutSessionId: session.id } : {}),
      opens: sql`${l.opens} + ${inserted.length}`,
      updatedAt: new Date(),
    }).where(scoped(l.organizationId, organizationId, eq(l.id, link.id)));
    return locked.active;
  });
  if (!mayReturn) throw new PaymentsError("link_inactive", "Este enlace ya no está disponible.");
  return { url: session.url };
}

/* ------------------------------ webhooks ------------------------------- */

type StripeEvent = {
  created?: number;
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
};

const asString = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const asNumber = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const secondsToDate = (v: unknown): Date | null => {
  const n = asNumber(v);
  return n === null ? null : new Date(n * 1000);
};

/** Traduce el medio con el que se pagó (o se emitió la ficha) a nuestras claves. */
function methodFromIntent(pi: Record<string, unknown> | null): string | null {
  if (!pi) return null;
  const charge = pi.latest_charge as Record<string, unknown> | string | null | undefined;
  if (charge && typeof charge === "object") {
    const t = asString((charge.payment_method_details as Record<string, unknown> | undefined)?.type);
    if (t === "card" || t === "oxxo" || t === "customer_balance") return t;
  }
  const next = asString((pi.next_action as Record<string, unknown> | null | undefined)?.type);
  if (next === "oxxo_display_details") return "oxxo";
  if (next === "display_bank_transfer_instructions") return "customer_balance";
  return null;
}

const RANK: Record<CheckoutStatus, number> = { open: 0, awaiting: 1, failed: 2, expired: 2, paid: 3 };

async function moveCheckout(
  organizationId: string,
  sessionId: string,
  scope: StripeScope,
  to: CheckoutStatus,
  extra: {
    intentId?: string | null;
    fee?: number | null;
    net?: number | null;
    method?: string | null;
    email?: string | null;
    paidAt?: Date | null;
  } = {},
): Promise<void> {
  const [row] = await getDb()
    .select()
    .from(schema.paymentCheckout)
    .where(
      scoped(
        schema.paymentCheckout.organizationId,
        organizationId,
        eq(schema.paymentCheckout.stripeSessionId, sessionId),
        eq(schema.paymentCheckout.stripeAccount, scope.accountId),
        eq(schema.paymentCheckout.stripeLive, scope.livemode),
      ),
    )
    .limit(1);
  if (!row) throw new Error("Sesión de Checkout pendiente de vínculo");
  // Monotónico: un cobro pagado no vuelve atrás; uno que falló o venció sí
  // puede pagarse después (un OXXO tardío).
  if (RANK[to] < RANK[row.status]) return;
  if (row.status === "paid" && row.net !== null && row.fee !== null && row.paidAt) return;
  if (row.intentId && extra.intentId && row.intentId !== extra.intentId)
    throw new Error("Intento de pago incompatible");
  if (to === "expired" && RANK[row.status] >= RANK.awaiting && row.status === "awaiting") {
    // La ficha emitida sigue esperando su pago: el aviso de «vencida» de la
    // sesión de Checkout no la cancela (OXXO vive 3 días).
    return;
  }
  await getDb()
    .update(schema.paymentCheckout)
    .set({
      status: to,
      intentId: extra.intentId ?? row.intentId,
      fee: extra.fee ?? sql`${schema.paymentCheckout.fee}`,
      net: extra.net ?? sql`${schema.paymentCheckout.net}`,
      method: extra.method ?? row.method,
      customerEmail: extra.email ?? row.customerEmail,
      paidAt: to === "paid"
        ? sql`coalesce(${schema.paymentCheckout.paidAt}, ${extra.paidAt?.toISOString() ?? null}::timestamp)`
        : row.paidAt,
      updatedAt: new Date(),
    })
    .where(
      scoped(
        schema.paymentCheckout.organizationId,
        organizationId,
        eq(schema.paymentCheckout.id, row.id),
        eq(schema.paymentCheckout.status, row.status),
        eq(schema.paymentCheckout.stripeAccount, scope.accountId),
        eq(schema.paymentCheckout.stripeLive, scope.livemode),
      ),
    )
    .returning({ id: schema.paymentCheckout.id })
    .then((rows) => {
      if (!rows.length) throw new Error("Reintentar cambio concurrente de Checkout");
    });
}

async function syncSubscription(
  x: StripeScope & { organizationId: string; key: string },
  id: string,
  checkout?: { linkId: string; email: string | null },
) {
  const s = schema.paymentSubscription;
  const l = schema.paymentLink;
  const identity = scoped(s.organizationId, x.organizationId, eq(s.stripeSubscriptionId, id));
  for (let n = 0; n < 4; n++) {
    const [prior] = await getDb().select().from(s).where(identity).limit(1);
    if (prior && !belongsToConnection(prior, x)) return; // Histórico sin procedencia: no atribuirlo.
    const obj = await stripeCall<Record<string, unknown>>(x.key, "GET", "/v1/subscriptions/" + encodeURIComponent(id));
    if (obj?.id !== id || obj.livemode !== x.livemode) throw new Error("Suscripción incompatible");
    const meta = obj.metadata as Record<string, unknown> | undefined;
    if (meta?.organization_id !== x.organizationId) {
      if (checkout) throw new Error("La suscripción no corresponde a esta organización");
      return;
    }
    const linkId = asString(meta.link_id);
    if (!linkId || (checkout && linkId !== checkout.linkId) || (prior?.linkId && prior.linkId !== linkId)) {
      throw new Error("La suscripción no corresponde a esta liga");
    }
    const [link] = await getDb().select().from(l)
      .where(scoped(l.organizationId, x.organizationId, eq(l.id, linkId), eq(l.kind, "monthly"))).limit(1);
    if (!link || !belongsToConnection(link, x)) return;
    const item = ((obj.items as { data?: Record<string, unknown>[] } | undefined)?.data ?? [])[0];
    const price = item?.price as Record<string, unknown> | undefined;
    const status = asString(obj.status);
    if (!status || (price?.currency && price.currency !== "mxn")) throw new Error("Suscripción incompatible");
    if (prior?.status === "canceled" && status !== "canceled") return;
    const values = {
      stripeLive: x.livemode, stripeAccount: x.accountId, status: status.slice(0, 40),
      amountCents: asNumber(price?.unit_amount) ?? prior?.amountCents ?? link.amountCents,
      linkId, customerEmail: checkout?.email ?? prior?.customerEmail ?? null,
      currentPeriodEnd: secondsToDate(obj.current_period_end) ?? secondsToDate(item?.current_period_end) ?? prior?.currentPeriodEnd ?? null,
      canceledAt: secondsToDate(obj.canceled_at) ?? prior?.canceledAt ?? (status === "canceled" ? new Date() : null),
      updatedAt: new Date(),
    };
    const changed = prior
      ? await getDb().update(s).set({ ...values, revision: sql`${s.revision} + 1` })
        .where(scoped(s.organizationId, x.organizationId, identity, eq(s.id, prior.id), eq(s.revision, prior.revision)))
        .returning({ id: s.id })
      : await getDb().insert(s).values({
          id: newId("paymentSubscription"), organizationId: x.organizationId, stripeSubscriptionId: id,
          currency: PAYMENT_CURRENCY, ...values,
        }).onConflictDoNothing().returning({ id: s.id });
    if (changed.length) return;
    // Si otra escritura se adelantó, se vuelve a consultar Stripe. No se reutiliza la lectura remota anterior.
  }
  throw new Error("Suscripción pendiente de actualización");
}

/** Aplica un aviso de Stripe (ya con la firma verificada). Idempotente. */
export async function applyStripeEvent(
  organizationId: string,
  event: StripeEvent,
  verifiedSession = false,
  expectedScope?: StripeScope,
): Promise<void> {
  let obj = event.data.object;
  const x = await account(organizationId);
  if (expectedScope && (expectedScope.accountId !== x.accountId || expectedScope.livemode !== x.livemode))
    throw new Error("Aviso pendiente de su cuenta de Stripe original");
  const c = schema.paymentCheckout;
  const l = schema.paymentLink;
  if (
    event.type === "customer_cash_balance_transaction.created" ||
    event.type === "cash_balance.funds_available" ||
    event.type.startsWith("payment_intent.")
  ) {
    const cus = asString(obj.customer);
    if (!cus || !/^cus_[A-Za-z0-9_]+$/.test(cus)) return;
    const intentId = event.type.startsWith("payment_intent.") ? asString(obj.id) : null;
    const confirmedAt = intentId && event.type === "payment_intent.succeeded" ? stripeDate(event.created) : null;
    const found = await syncCash(x, cus, intentId ?? undefined, confirmedAt ?? undefined);
    if (found) return;
    const meta = obj.metadata as Record<string, unknown> | undefined;
    if (meta?.organization_id === organizationId && meta.dashfort_order) {
      throw new Error("Orden SPEI pendiente de vínculo");
    }
    // Los abonos no llevan metadata. Comprueba si Stripe ya creó el cliente propio
    // pero aún no se guardó su relación con el perfil del CRM.
    const customer = await stripeCall<{ id?: string; livemode?: boolean; metadata?: Record<string, string> }>(
      x.key, "GET", "/v1/customers/" + cus,
    );
    if (customer?.id === cus && customer.livemode === x.livemode &&
      customer.metadata?.organization_id === organizationId && customer.metadata?.dashfort_profile) {
      throw new Error("Perfil SPEI pendiente de vínculo");
    }
    return;
  }
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired": {
      const sessionId = asString(obj.id);
      if (!sessionId || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return;
      const [local] = await getDb().select({ c, l }).from(c).innerJoin(l, eq(l.id, c.linkId))
        .where(scoped(c.organizationId, organizationId, eq(c.stripeSessionId, sessionId),
          eq(l.organizationId, organizationId))).limit(1);
      if (!local) {
        const meta = obj.metadata as Record<string, unknown> | undefined;
        const ownLinkId = asString(meta?.link_id);
        if (meta?.organization_id === organizationId && ownLinkId) {
          const [link] = await getDb().select().from(l)
            .where(scoped(l.organizationId, organizationId, eq(l.id, ownLinkId))).limit(1);
          if (link && belongsToConnection(link, x)) throw new Error("Sesión de Checkout pendiente de vínculo");
        }
        return;
      }
      if (!belongsToConnection(local.c, x) || !belongsToConnection(local.l, x)) return;
      if (!verifiedSession)
        obj = await stripeCall(x.key, "GET", "/v1/checkout/sessions/" + encodeURIComponent(sessionId));
      if (
        obj.id !== sessionId ||
        obj.livemode !== x.livemode ||
        obj.currency !== "mxn" ||
        obj.amount_total !== local.c.amountCents ||
        obj.mode !== (local.l.kind === "monthly" ? "subscription" : "payment") ||
        (obj.metadata as Record<string, unknown> | undefined)?.organization_id !== organizationId ||
        (obj.metadata as Record<string, unknown> | undefined)?.link_id !== local.l.id
      )
        throw new Error("Sesión de Stripe incompatible");
      if (obj.status === "open") return;
      const email =
        asString((obj.customer_details as Record<string, unknown> | undefined)?.email) ?? asString(obj.customer_email);
      if (obj.status === "expired") return moveCheckout(organizationId, sessionId, x, "expired");
      if (obj.payment_status !== "paid" && event.type === "checkout.session.async_payment_failed")
        return moveCheckout(organizationId, sessionId, x, "failed", { email });

      const paidNow = obj.status === "complete" && obj.payment_status === "paid";
      // El medio se averigua con el PaymentIntent (fuera de cualquier transacción).
      let method: string | null = obj.mode === "subscription" ? "card" : null;
      const piId = asString(obj.payment_intent);
      let fee = null, net = null;
      let paidAt = paidNow ? stripeDate(event.created) : null;
      if (paidNow && obj.mode === "payment" && !piId) throw new Error("Falta el PaymentIntent del cobro");
      if (piId) {
        const pi = await stripeCall<Intent>(x.key, "GET", "/v1/payment_intents/" + encodeURIComponent(piId), {
          expand: ["latest_charge.balance_transaction"],
        });
        if (
          pi.id !== piId ||
          pi.livemode !== x.livemode ||
          pi.currency !== "mxn" ||
          pi.amount !== local.c.amountCents ||
          (paidNow && (pi.status !== "succeeded" || pi.amount_received !== local.c.amountCents))
        )
          throw new Error("Importe de pago incompatible");
        method = methodFromIntent(pi);
        if (paidNow) {
          ({ fee, net, paidAt } = chargeEvidence(local.c.amountCents, pi.latest_charge?.balance_transaction, paidAt));
        }
      }
      const subscription = asString(obj.subscription);
      if (obj.mode === "subscription" && subscription) {
        await syncSubscription(x, subscription, { linkId: local.l.id, email });
      }
      await moveCheckout(organizationId, sessionId, x, paidNow ? "paid" : "awaiting", {
        method,
        email,
        intentId: piId,
        paidAt,
        fee,
        net,
      });
      return;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const id = asString(obj.id);
      if (id && /^sub_[A-Za-z0-9_]+$/.test(id)) await syncSubscription(x, id);
      return;
    }
    default:
      return;
  }
}

/* ------------------- consultar a Stripe (sin esperar el aviso) ------------------- */

const SYNC_MAX = 15;

/** Pregunta a Stripe cómo va UNA sesión de cobro y lo aplica igual que el aviso. */
async function syncSession(organizationId: string, scope: StripeScope & { secretKey: string }, sessionId: string): Promise<void> {
  const s = await stripeCall<Record<string, unknown>>(
    scope.secretKey,
    "GET",
    `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
  );
  const status = asString(s.status);
  const type =
    status === "expired" ? "checkout.session.expired" : status === "complete" ? "checkout.session.completed" : null;
  if (type) await applyStripeEvent(organizationId, { id: `sync_${sessionId}`, type, data: { object: s } }, true, scope);
}

/**
 * Revisa en Stripe los cobros que siguen «abiertos» o «esperando el pago» (los
 * más recientes, hasta 15; opcionalmente solo los de ciertos links). Sirve
 * cuando el aviso automático (webhook) no llegó o tarda: el botón «Actualizar»
 * de Pagos y el panel del chat lo usan. Un fallo de Stripe no tumba nada.
 */
export async function syncPendingCheckouts(organizationId: string, linkIds?: string[], batch?: { access: Access; before?: string }): Promise<CheckoutSync> {
  const empty = { checked: 0, failed: 0, next: null, unavailable: false };
  if (linkIds && linkIds.length === 0) return empty;
  const creds = await getOrgCredentials(organizationId, "stripe", { requireUsable: true });
  if (!creds.ok || !creds.value.accountId) return { ...empty, unavailable: true };
  const scope = { ...creds.value, accountId: creds.value.accountId };
  const c = schema.paymentCheckout, l = schema.paymentLink;
  const rows = await getDb()
    .select({ id: c.id, sessionId: schema.paymentCheckout.stripeSessionId })
    .from(schema.paymentCheckout)
    .innerJoin(l, eq(l.id, c.linkId))
    .where(
      scoped(
        schema.paymentCheckout.organizationId,
        organizationId,
        eq(schema.paymentCheckout.stripeAccount, scope.accountId),
        eq(schema.paymentCheckout.stripeLive, scope.livemode),
        or(inArray(schema.paymentCheckout.status, ["open", "awaiting"]),
          sql`(${schema.paymentCheckout.status} = 'paid' and
            (${schema.paymentCheckout.net} is null or ${schema.paymentCheckout.paidAt} is null))`),
        batch ? scopedContacts(l.organizationId, batch.access, l.contactId) : undefined,
        batch?.before ? sql`(${c.createdAt},${c.id}) < (
          select anchor.created_at,anchor.id from payment_checkout anchor
          where anchor.organization_id=${organizationId} and anchor.id=${batch.before}
            and anchor.stripe_account=${scope.accountId} and anchor.stripe_live=${scope.livemode})` : undefined,
        linkIds ? inArray(schema.paymentCheckout.linkId, linkIds) : undefined,
      ),
    )
    .orderBy(desc(c.createdAt), desc(c.id))
    .limit(SYNC_MAX + 1);
  const current = rows.slice(0, SYNC_MAX);
  let ok = 0;
  await Promise.all(
    current.map(async (r) => {
      try {
        await syncSession(organizationId, scope, r.sessionId);
        ok += 1;
      } catch (err) {
        log.warn("no pude consultar un cobro en Stripe", {
          org: organizationId,
          code: err instanceof StripeApiError ? err.code : "error",
        });
      }
    }),
  );
  return { checked: ok, failed: current.length - ok, next: rows.length > SYNC_MAX ? current[SYNC_MAX - 1]!.id : null, unavailable: false };
}

/**
 * Al volver de Stripe (`?ok=1&sid=…`): confirma EN ESE MOMENTO el cobro de esa
 * sesión, sin depender del webhook. Solo vale si la sesión es de este link.
 */
export async function confirmReturn(
  organizationId: string,
  token: string,
  sessionId: string,
): Promise<CheckoutStatus | null> {
  if (!/^cs_[A-Za-z0-9_]{8,200}$/.test(sessionId)) return null;
  const conn = await connectionOf(organizationId);
  const find = () =>
    getDb()
      .select({ status: schema.paymentCheckout.status })
      .from(schema.paymentCheckout)
      .innerJoin(schema.paymentLink, eq(schema.paymentLink.id, schema.paymentCheckout.linkId))
      .where(
        scoped(
          schema.paymentCheckout.organizationId,
          organizationId,
          eq(schema.paymentCheckout.stripeSessionId, sessionId),
          currentMode(conn)(schema.paymentCheckout),
          currentMode(conn)(schema.paymentLink),
          eq(schema.paymentLink.token, token),
        ),
      )
      .limit(1);
  const [before] = await find();
  if (!before) return null;
  if (before.status === "paid") return "paid";
  const creds = await getOrgCredentials(organizationId, "stripe", { requireUsable: true });
  if (creds.ok && creds.value.accountId) {
    await syncSession(organizationId, { ...creds.value, accountId: creds.value.accountId }, sessionId).catch((err) =>
      log.warn("no pude confirmar el pago al volver de Stripe", {
        org: organizationId,
        code: err instanceof StripeApiError ? err.code : "error",
      }),
    );
  }
  return (await find())[0]?.status ?? null;
}

/** Los links que se mandaron en un chat, con su estado actual (pagado / esperando / pendiente). */
export async function linksOfConversation(
  organizationId: string,
  conversationId: string,
): Promise<PaymentChatLinkDto[]> {
  const db = getDb();
  const conn = await connectionOf(organizationId);
  const links = await db
    .select()
    .from(schema.paymentLink)
    .where(
      scoped(
        schema.paymentLink.organizationId,
        organizationId,
        eq(schema.paymentLink.conversationId, conversationId),
        currentMode(conn)(schema.paymentLink),
      ),
    )
    .orderBy(desc(schema.paymentLink.createdAt))
    .limit(10);
  if (links.length === 0) return [];
  const ids = links.map((l) => l.id);
  const checkouts = await db
    .select({
      linkId: schema.paymentCheckout.linkId,
      status: schema.paymentCheckout.status,
      paidAt: schema.paymentCheckout.paidAt,
    })
    .from(schema.paymentCheckout)
    .where(
      scoped(
        schema.paymentCheckout.organizationId,
        organizationId,
        inArray(schema.paymentCheckout.linkId, ids),
        currentMode(conn)(schema.paymentCheckout),
      ),
    );
  const subs = await db
    .select({ linkId: schema.paymentSubscription.linkId, status: schema.paymentSubscription.status })
    .from(schema.paymentSubscription)
    .where(
      scoped(
        schema.paymentSubscription.organizationId,
        organizationId,
        inArray(schema.paymentSubscription.linkId, ids),
        currentMode(conn)(schema.paymentSubscription),
      ),
    );
  return links.map((l): PaymentChatLinkDto => {
    const mine = checkouts.filter((c) => c.linkId === l.id);
    const paidRow = mine.find((c) => c.status === "paid");
    let status: PaymentChatLinkDto["status"] = "pending";
    if (l.kind === "monthly"
      ? subs.some((s) => s.linkId === l.id && isActiveSubscription(s.status) && s.status !== "past_due")
      : !!paidRow) status = "paid";
    else if (mine.some((c) => c.status === "awaiting")) status = "awaiting";
    else if (!l.active) status = "inactive";
    return {
      id: l.id,
      concept: l.concept,
      amountCents: l.amountCents,
      kind: l.kind,
      status,
      opened: l.opens > 0,
      paidAt: paidRow?.paidAt?.toISOString() ?? null,
      createdAt: l.createdAt.toISOString(),
    };
  });
}

/* ------------------------------- listados ------------------------------ */



/** Todo lo de la sección Pagos (con lo que esta sesión puede ver de clientes). */
export async function overview(access: Access, options: PaymentPage = { page: 0, history: 0 }): Promise<PaymentsOverviewDto> {
  const org = access.organizationId;
  const db = getDb();
  const connection = await billingConnection(org);
  const current = currentMode(connection);

  const { tab, page, history } = options;
  const l = schema.paymentLink, c = schema.paymentCheckout, sub = schema.paymentSubscription;
  // Una venta fija liquidada deja de estar pendiente. En las demás se conserva
  // únicamente el último intento abierto, antes de contar y paginar.
  const pending = sql`${c.status} in ('open','awaiting') and (
    ${l.kind} <> 'one_time' or not exists (
      select 1 from payment_checkout recent
      where recent.organization_id=${c.organizationId} and recent.link_id=${c.linkId}
        and recent.stripe_account=${c.stripeAccount} and recent.stripe_live=${c.stripeLive}
        and (recent.status='paid' or (recent.status in ('open','awaiting')
          and (recent.created_at,recent.id) > (${c.createdAt},${c.id})))
    ))`;
  const paid = eq(c.status, "paid");
  const [[linkCount], [checkoutCount], [subCount]] = await Promise.all([
    db.select({ links: sql<number>`count(*) filter (where ${current(l)})::int`,
      history: sql<number>`count(*) filter (where ${l.stripeAccount} is null or ${l.stripeLive} is null)::int` })
      .from(l).where(scopedContacts(l.organizationId, access, l.contactId)),
    db.select({ pending: sql<number>`count(*) filter (where ${pending})::int`,
      paid: sql<number>`count(*) filter (where ${paid})::int` })
      .from(c).innerJoin(l, eq(l.id, c.linkId)).where(scopedContacts(c.organizationId, access, l.contactId, current(c), current(l))),
    db.select({ subs: count() }).from(sub).leftJoin(l, eq(l.id, sub.linkId)).where(scopedContacts(sub.organizationId, access, l.contactId, current(sub))),
  ]);
  const totals = { links: linkCount?.links ?? 0, history: linkCount?.history ?? 0,
    pending: checkoutCount?.pending ?? 0, paid: checkoutCount?.paid ?? 0, subs: subCount?.subs ?? 0 };
  const offset = (index: number, n: number) => Math.max(0, Math.min(index, Math.ceil(n / LIST_LIMIT) - 1)) * LIST_LIMIT;
  const links = await db
    .select({ link: schema.paymentLink, contactName: schema.contact.name, contactPhone: schema.contact.phone })
    .from(schema.paymentLink)
    .leftJoin(schema.contact, eq(schema.contact.id, schema.paymentLink.contactId))
    .where(scopedContacts(l.organizationId, access, l.contactId, current(l)))
    .orderBy(desc(schema.paymentLink.createdAt), desc(schema.paymentLink.id))
    .limit(tab && tab !== "links" ? 0 : LIST_LIMIT)
    .offset(offset(page, totals.links));
  const linkIds = links.map((l) => l.link.id);
  const paidByLink = new Map<string, number>();
  if (linkIds.length > 0) {
    const rows = await db
      .select({ linkId: schema.paymentCheckout.linkId, n: count() })
      .from(schema.paymentCheckout)
      .where(
        scoped(
          schema.paymentCheckout.organizationId,
          org,
          inArray(schema.paymentCheckout.linkId, linkIds),
          current(schema.paymentCheckout),
          eq(schema.paymentCheckout.status, "paid"),
        ),
      )
      .groupBy(schema.paymentCheckout.linkId);
    for (const r of rows) paidByLink.set(r.linkId, r.n);
  }

  const checkouts = await db
    .select({
      c: schema.paymentCheckout,
      kind: schema.paymentLink.kind,
      fixedSalePaid: sql<boolean>`exists(
        select 1 from payment_checkout settled
        where settled.organization_id=${schema.paymentCheckout.organizationId}
          and settled.link_id=${schema.paymentCheckout.linkId}
          and settled.stripe_account=${schema.paymentCheckout.stripeAccount}
          and settled.stripe_live=${schema.paymentCheckout.stripeLive}
          and settled.status='paid'
      )`,
      concept: schema.paymentLink.concept,
      contactName: schema.contact.name,
      contactPhone: schema.contact.phone,
    })
    .from(schema.paymentCheckout)
    .innerJoin(schema.paymentLink, eq(schema.paymentLink.id, schema.paymentCheckout.linkId))
    .leftJoin(schema.contact, eq(schema.contact.id, schema.paymentLink.contactId))
    .where(scopedContacts(c.organizationId, access, l.contactId, current(c), current(l),
    tab === "paid" ? paid : tab === "pending" ? pending : undefined))
    .orderBy(desc(schema.paymentCheckout.createdAt), desc(schema.paymentCheckout.id))
    .limit(tab && tab !== "paid" && tab !== "pending" ? 0 : LIST_LIMIT)
    .offset(tab === "paid" || tab === "pending" ? offset(page, totals[tab]) : page * LIST_LIMIT);

  const subs = await db
    .select({
      s: schema.paymentSubscription,
      concept: schema.paymentLink.concept,
      contactName: schema.contact.name,
      contactPhone: schema.contact.phone,
    })
    .from(schema.paymentSubscription)
    .leftJoin(schema.paymentLink, eq(schema.paymentLink.id, schema.paymentSubscription.linkId))
    .leftJoin(schema.contact, eq(schema.contact.id, schema.paymentLink.contactId))
    .where(scopedContacts(sub.organizationId, access, l.contactId, current(sub)))
    .orderBy(desc(schema.paymentSubscription.createdAt), desc(schema.paymentSubscription.id))
    .limit(tab && tab !== "subs" ? 0 : LIST_LIMIT)
    .offset(offset(page, totals.subs));

  const legacyLinks = await db.select({
    id: schema.paymentLink.id, kind: schema.paymentLink.kind, concept: schema.paymentLink.concept,
    amountCents: schema.paymentLink.amountCents, currency: schema.paymentLink.currency,
    createdAt: schema.paymentLink.createdAt,
  }).from(schema.paymentLink)
    .where(scopedContacts(l.organizationId, access, l.contactId, or(isNull(l.stripeAccount), isNull(l.stripeLive))))
    .orderBy(desc(schema.paymentLink.createdAt), desc(schema.paymentLink.id))
    .limit(tab && tab !== "links" ? 0 : LIST_LIMIT)
    .offset(offset(history, totals.history));

  const nameOf = (name: string | null, phone: string | null) => (name || phone ? contactLabel({ name, phone }) : null);
  return {
    connection,
    totals,
    legacyLinks: legacyLinks.map((link) => ({ ...link, createdAt: link.createdAt.toISOString() })),
    links: links.map(({ link, contactName, contactPhone }): PaymentLinkDto => ({
      id: link.id,
      kind: link.kind,
      concept: link.concept,
      amountCents: link.amountCents,
      currency: link.currency,
      url: linkUrl(link.token),
      active: link.active,
      opens: link.opens,
      paid: paidByLink.get(link.id) ?? 0,
      contactName: nameOf(contactName, contactPhone),
      createdAt: link.createdAt.toISOString(),
    })),
    checkouts: checkouts.map(({ c, kind, fixedSalePaid, concept, contactName, contactPhone }): PaymentCheckoutDto => ({
      id: c.id,
      fixedSaleId: kind === "one_time" ? c.linkId : undefined,
      fixedSalePaid: kind === "one_time" ? fixedSalePaid : undefined,
      stripeSessionId: c.stripeSessionId,
      intentId: c.intentId,
      fee: c.fee,
      net: c.net,
      linkId: c.linkId,
      concept,
      amountCents: c.amountCents,
      currency: c.currency,
      status: c.status,
      method: c.method,
      contactName: nameOf(contactName, contactPhone),
      customerEmail: c.customerEmail,
      createdAt: c.createdAt.toISOString(),
      paidAt: c.paidAt?.toISOString() ?? null,
    })),
    subscriptions: subs.map(({ s, concept, contactName, contactPhone }): PaymentSubscriptionDto => ({
      id: s.id,
      concept: concept ?? null,
      amountCents: s.amountCents,
      currency: s.currency,
      status: s.status,
      customerEmail: s.customerEmail,
      contactName: nameOf(contactName, contactPhone),
      currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null,
      canceledAt: s.canceledAt?.toISOString() ?? null,
      createdAt: s.createdAt.toISOString(),
    })),
  };
}

/** Los cobros de un cliente (para su chat). */
export async function checkoutsOfContact(access: Access, contactId: string): Promise<PaymentCheckoutDto[]> {
  const conn = await connectionOf(access.organizationId);
  const rows = await getDb()
    .select({ c: schema.paymentCheckout, concept: schema.paymentLink.concept })
    .from(schema.paymentCheckout)
    .innerJoin(schema.paymentLink, eq(schema.paymentLink.id, schema.paymentCheckout.linkId))
    .where(
      scopedContacts(
        schema.paymentCheckout.organizationId,
        access,
        schema.paymentLink.contactId,
        eq(schema.paymentLink.contactId, contactId),
        currentMode(conn)(schema.paymentCheckout),
      ),
    )
    .orderBy(desc(schema.paymentCheckout.createdAt))
    .limit(20);
  return rows.map(({ c, concept }) => ({
    id: c.id,
    linkId: c.linkId,
    concept,
    amountCents: c.amountCents,
    currency: c.currency,
    status: c.status,
    method: c.method,
    contactName: null,
    customerEmail: c.customerEmail,
    createdAt: c.createdAt.toISOString(),
    paidAt: c.paidAt?.toISOString() ?? null,
  }));
}
