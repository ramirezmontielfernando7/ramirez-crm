import { randomBytes } from "node:crypto";
import { count, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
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
  type PaymentSubscriptionDto,
} from "@/lib/payments";
import { contactLabel } from "@/lib/phone-search";
import { getOrgCredentials, sealForStorage } from "@/server/credentials";
import { STRIPE_API_VERSION, stripeCall, StripeApiError, WEBHOOK_EVENTS } from "./stripe-api";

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
    message: string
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
  return {
    connected: true,
    status: row.status,
    accountName: row.accountName,
    livemode: row.livemode,
    last4: row.secretLast4,
    webhook: !!row.webhookSecretCipher,
  };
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
  const livemode = /_live_/.test(secretKey);
  const accountName = account.business_profile?.name ?? account.settings?.dashboard?.display_name ?? account.email ?? null;

  // Si ya había una conexión, su aviso viejo se borra (con la llave vieja).
  const previous = await getOrgCredentials(organizationId, "stripe");
  if (previous.ok && previous.value.webhookEndpointId) {
    await stripeCall(previous.value.secretKey, "DELETE", `/v1/webhook_endpoints/${previous.value.webhookEndpointId}`).catch(() => null);
  }

  let endpointId: string | null = null;
  let webhookSecret: string | null = null;
  try {
    const endpoint = await stripeCall<{ id: string; secret?: string }>(secretKey, "POST", "/v1/webhook_endpoints", {
      url: `${baseUrl()}/api/webhooks/stripe/${organizationId}`,
      enabled_events: [...WEBHOOK_EVENTS],
      description: "Dashfort — avisos de pagos",
      api_version: STRIPE_API_VERSION,
    });
    endpointId = endpoint.id;
    webhookSecret = endpoint.secret ?? null;
  } catch (err) {
    log.warn("no se pudo registrar el aviso (webhook) de Stripe", { org: organizationId, code: err instanceof StripeApiError ? err.code : "error" });
  }

  const sealedKey = sealForStorage(secretKey);
  const sealedHook = webhookSecret ? sealForStorage(webhookSecret) : null;
  const values = {
    accountId: account.id ?? null,
    accountName,
    livemode,
    secretCipher: sealedKey.cipher,
    secretIv: sealedKey.iv,
    secretTag: sealedKey.tag,
    secretLast4: secretKey.slice(-4),
    webhookEndpointId: endpointId,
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
  return connectionOf(organizationId);
}

export async function disconnectStripe(organizationId: string): Promise<void> {
  const creds = await getOrgCredentials(organizationId, "stripe");
  if (creds.ok && creds.value.webhookEndpointId) {
    await stripeCall(creds.value.secretKey, "DELETE", `/v1/webhook_endpoints/${creds.value.webhookEndpointId}`).catch(() => null);
  }
  await getDb()
    .delete(schema.stripeCredentials)
    .where(scoped(schema.stripeCredentials.organizationId, organizationId));
}

async function markStripeError(organizationId: string): Promise<void> {
  await getDb()
    .update(schema.stripeCredentials)
    .set({ status: "error", updatedAt: new Date() })
    .where(scoped(schema.stripeCredentials.organizationId, organizationId));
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
  const conn = await connectionOf(input.organizationId);
  if (!conn.connected) throw new PaymentsError("not_connected", "Primero conecta tu cuenta de Stripe en Pagos.");
  if (conn.status !== "connected") throw new PaymentsError("not_connected", "Tu conexión con Stripe falló. Vuelve a conectarla en Pagos.");

  const token = `${input.organizationId}~${randomBytes(15).toString("hex")}`;
  const id = newId("paymentLink");
  await getDb().insert(schema.paymentLink).values({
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

export async function setLinkActive(organizationId: string, linkId: string, active: boolean): Promise<boolean> {
  const rows = await getDb()
    .update(schema.paymentLink)
    .set({ active, updatedAt: new Date() })
    .where(scoped(schema.paymentLink.organizationId, organizationId, eq(schema.paymentLink.id, linkId)))
    .returning({ id: schema.paymentLink.id });
  return rows.length > 0;
}

/** Lo que la página pública enseña de un link (nada del cliente ni de Stripe). */
export async function publicLinkOf(
  organizationId: string,
  token: string
): Promise<{ concept: string; amountCents: number; kind: PaymentKind; active: boolean; paid: boolean; businessName: string } | null> {
  const [link] = await getDb()
    .select()
    .from(schema.paymentLink)
    .where(scoped(schema.paymentLink.organizationId, organizationId, eq(schema.paymentLink.token, token)))
    .limit(1);
  if (!link) return null;
  const [paidRow] = await getDb()
    .select({ n: count() })
    .from(schema.paymentCheckout)
    .where(scoped(schema.paymentCheckout.organizationId, organizationId, eq(schema.paymentCheckout.linkId, link.id), eq(schema.paymentCheckout.status, "paid")));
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

/**
 * Quien abre el link y toca «Pagar»: se crea el cobro en Stripe (con tarjeta,
 * OXXO y SPEI según el monto) y se devuelve la dirección de Stripe a la que
 * mandarlo. Cada toque cuenta como una «apertura» del link.
 */
export async function startCheckout(organizationId: string, token: string): Promise<{ url: string }> {
  const [link] = await getDb()
    .select()
    .from(schema.paymentLink)
    .where(scoped(schema.paymentLink.organizationId, organizationId, eq(schema.paymentLink.token, token)))
    .limit(1);
  if (!link) throw new PaymentsError("link_not_found", "Este link no existe.");
  if (!link.active) throw new PaymentsError("link_inactive", "Este link ya no está disponible.");

  const creds = await getOrgCredentials(organizationId, "stripe", { requireUsable: true });
  if (!creds.ok) throw new PaymentsError("not_connected", "El negocio no puede cobrar en este momento.");
  const key = creds.value.secretKey;

  let contactName: string | null = null;
  if (link.contactId) {
    const [ct] = await getDb()
      .select({ name: schema.contact.name, phone: schema.contact.phone })
      .from(schema.contact)
      .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, link.contactId)))
      .limit(1);
    if (ct) contactName = contactLabel(ct);
  }

  const methods = methodsFor(link.kind, link.amountCents);
  const returnUrl = linkUrl(token);
  const monthly = link.kind === "monthly";
  const params: Record<string, unknown> = {
    mode: monthly ? "subscription" : "payment",
    locale: "es-419",
    success_url: `${returnUrl}?ok=1&sid={CHECKOUT_SESSION_ID}`,
    // ?c=1: si la persona se arrepiente, vuelve a la pantalla con el botón (no se reabre Stripe sola).
    cancel_url: `${returnUrl}?c=1`,
    "line_items": [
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
    if (!monthly) {
      // La transferencia SPEI de Stripe exige un cliente (Customer).
      const customer = await stripeCall<{ id: string }>(key, "POST", "/v1/customers", {
        ...(contactName ? { name: contactName } : {}),
        metadata: { link_id: link.id, organization_id: organizationId },
      });
      params.customer = customer.id;
    }
    try {
      session = await stripeCall<SessionResponse>(key, "POST", "/v1/checkout/sessions", params as Record<string, never>);
    } catch (first) {
      // Una cuenta recién abierta puede no tener OXXO o SPEI activados: Stripe
      // rechaza el cobro (400). No se pierde la venta: se reintenta solo con tarjeta.
      if (!(first instanceof StripeApiError) || first.status !== 400 || methods.length === 1) throw first;
      log.warn("Stripe rechazó los métodos; se reintenta con tarjeta", { org: organizationId, detail: first.message.slice(0, 200) });
      const { payment_method_options: _omit, ...rest } = params;
      void _omit;
      session = await stripeCall<SessionResponse>(key, "POST", "/v1/checkout/sessions", {
        ...rest,
        payment_method_types: ["card"],
      } as unknown as Record<string, never>);
    }
  } catch (err) {
    if (err instanceof StripeApiError && err.status === 401) await markStripeError(organizationId);
    log.warn("Stripe no creó el cobro", {
      org: organizationId,
      code: err instanceof StripeApiError ? err.code : "error",
      detail: err instanceof StripeApiError ? err.message.slice(0, 200) : undefined,
    });
    throw new PaymentsError("stripe_failed", "No pude abrir el pago en este momento. Inténtalo de nuevo en un minuto.");
  }
  if (!session.url) throw new PaymentsError("stripe_failed", "Stripe no devolvió la página de pago.");

  await getDb().insert(schema.paymentCheckout).values({
    id: newId("paymentCheckout"),
    organizationId,
    linkId: link.id,
    stripeSessionId: session.id,
    stripeUrl: session.url,
    status: "open",
    amountCents: link.amountCents,
    currency: link.currency,
    expiresAt: session.expires_at ? new Date(session.expires_at * 1000) : null,
  });
  await getDb()
    .update(schema.paymentLink)
    .set({ opens: sql`${schema.paymentLink.opens} + 1`, updatedAt: new Date() })
    .where(scoped(schema.paymentLink.organizationId, organizationId, eq(schema.paymentLink.id, link.id)));
  return { url: session.url };
}

/* ------------------------------ webhooks ------------------------------- */

type StripeEvent = {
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
  to: CheckoutStatus,
  extra: { method?: string | null; email?: string | null; paidAt?: Date | null } = {}
): Promise<void> {
  const [row] = await getDb()
    .select()
    .from(schema.paymentCheckout)
    .where(scoped(schema.paymentCheckout.organizationId, organizationId, eq(schema.paymentCheckout.stripeSessionId, sessionId)))
    .limit(1);
  if (!row) return;
  // Monotónico: un cobro pagado no vuelve atrás; uno que falló o venció sí
  // puede pagarse después (un OXXO tardío).
  if (row.status === "paid") return;
  if (to === "expired" && RANK[row.status] >= RANK.awaiting && row.status === "awaiting") {
    // La ficha emitida sigue esperando su pago: el aviso de «vencida» de la
    // sesión de Checkout no la cancela (OXXO vive 3 días).
    return;
  }
  await getDb()
    .update(schema.paymentCheckout)
    .set({
      status: to,
      method: extra.method ?? row.method,
      customerEmail: extra.email ?? row.customerEmail,
      paidAt: to === "paid" ? (extra.paidAt ?? new Date()) : row.paidAt,
      updatedAt: new Date(),
    })
    .where(scoped(schema.paymentCheckout.organizationId, organizationId, eq(schema.paymentCheckout.id, row.id)));
}

async function upsertSubscription(
  organizationId: string,
  sub: { id: string; status: string; amountCents: number | null; linkId: string | null; email: string | null; periodEnd: Date | null; canceledAt: Date | null }
): Promise<void> {
  const [existing] = await getDb()
    .select()
    .from(schema.paymentSubscription)
    .where(scoped(schema.paymentSubscription.organizationId, organizationId, eq(schema.paymentSubscription.stripeSubscriptionId, sub.id)))
    .limit(1);
  const values = {
    status: sub.status.slice(0, 40),
    amountCents: sub.amountCents ?? existing?.amountCents ?? 0,
    linkId: sub.linkId ?? existing?.linkId ?? null,
    customerEmail: sub.email ?? existing?.customerEmail ?? null,
    currentPeriodEnd: sub.periodEnd ?? existing?.currentPeriodEnd ?? null,
    canceledAt: sub.canceledAt ?? existing?.canceledAt ?? null,
    updatedAt: new Date(),
  };
  if (existing) {
    await getDb()
      .update(schema.paymentSubscription)
      .set(values)
      .where(scoped(schema.paymentSubscription.organizationId, organizationId, eq(schema.paymentSubscription.id, existing.id)));
  } else {
    await getDb().insert(schema.paymentSubscription).values({
      id: newId("paymentSubscription"),
      organizationId,
      stripeSubscriptionId: sub.id,
      currency: PAYMENT_CURRENCY,
      ...values,
    });
  }
}

/** Aplica un aviso de Stripe (ya con la firma verificada). Idempotente. */
export async function applyStripeEvent(organizationId: string, event: StripeEvent): Promise<void> {
  const obj = event.data.object;
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired": {
      const sessionId = asString(obj.id);
      if (!sessionId) return;
      const email = asString((obj.customer_details as Record<string, unknown> | undefined)?.email) ?? asString(obj.customer_email);
      if (event.type === "checkout.session.expired") return moveCheckout(organizationId, sessionId, "expired");
      if (event.type === "checkout.session.async_payment_failed") return moveCheckout(organizationId, sessionId, "failed", { email });

      const paidNow = event.type === "checkout.session.async_payment_succeeded" || obj.payment_status === "paid" || obj.payment_status === "no_payment_required";
      // El medio se averigua con el PaymentIntent (fuera de cualquier transacción).
      let method: string | null = obj.mode === "subscription" ? "card" : null;
      const piId = asString(obj.payment_intent);
      if (!method && piId) {
        const creds = await getOrgCredentials(organizationId, "stripe");
        if (creds.ok) {
          const pi = await stripeCall<Record<string, unknown>>(creds.value.secretKey, "GET", `/v1/payment_intents/${piId}`, { expand: ["latest_charge"] }).catch(() => null);
          method = methodFromIntent(pi);
        }
      }
      await moveCheckout(organizationId, sessionId, paidNow ? "paid" : "awaiting", { method, email });
      if (obj.mode === "subscription") {
        const subId = asString(obj.subscription);
        const linkId = asString((obj.metadata as Record<string, unknown> | undefined)?.link_id);
        if (subId) {
          await upsertSubscription(organizationId, {
            id: subId,
            status: "active",
            amountCents: asNumber(obj.amount_total),
            linkId,
            email,
            periodEnd: null,
            canceledAt: null,
          });
        }
      }
      return;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const id = asString(obj.id);
      if (!id) return;
      const item = ((obj.items as { data?: Record<string, unknown>[] } | undefined)?.data ?? [])[0];
      const price = item?.price as Record<string, unknown> | undefined;
      // Desde la versión 2025-03 de la API el fin del periodo vive en el renglón.
      const periodEnd = secondsToDate(obj.current_period_end) ?? secondsToDate(item?.current_period_end);
      await upsertSubscription(organizationId, {
        id,
        status: event.type === "customer.subscription.deleted" ? "canceled" : (asString(obj.status) ?? "active"),
        amountCents: asNumber(price?.unit_amount),
        linkId: asString((obj.metadata as Record<string, unknown> | undefined)?.link_id),
        email: null,
        periodEnd,
        canceledAt: secondsToDate(obj.canceled_at) ?? (event.type === "customer.subscription.deleted" ? new Date() : null),
      });
      return;
    }
    default:
      return;
  }
}

/* ------------------- consultar a Stripe (sin esperar el aviso) ------------------- */

const SYNC_MAX = 15;

/** Pregunta a Stripe cómo va UNA sesión de cobro y lo aplica igual que el aviso. */
async function syncSession(organizationId: string, key: string, sessionId: string): Promise<void> {
  const s = await stripeCall<Record<string, unknown>>(key, "GET", `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`);
  const status = asString(s.status);
  const type =
    status === "expired" ? "checkout.session.expired" : status === "complete" ? "checkout.session.completed" : null;
  if (type) await applyStripeEvent(organizationId, { id: `sync_${sessionId}`, type, data: { object: s } });
}

/**
 * Revisa en Stripe los cobros que siguen «abiertos» o «esperando el pago» (los
 * más recientes, hasta 15; opcionalmente solo los de ciertos links). Sirve
 * cuando el aviso automático (webhook) no llegó o tarda: el botón «Actualizar»
 * de Pagos y el panel del chat lo usan. Un fallo de Stripe no tumba nada.
 */
export async function syncPendingCheckouts(organizationId: string, linkIds?: string[]): Promise<number> {
  if (linkIds && linkIds.length === 0) return 0;
  const creds = await getOrgCredentials(organizationId, "stripe", { requireUsable: true });
  if (!creds.ok) return 0;
  const rows = await getDb()
    .select({ sessionId: schema.paymentCheckout.stripeSessionId })
    .from(schema.paymentCheckout)
    .where(
      scoped(
        schema.paymentCheckout.organizationId,
        organizationId,
        inArray(schema.paymentCheckout.status, ["open", "awaiting"]),
        linkIds ? inArray(schema.paymentCheckout.linkId, linkIds) : undefined
      )
    )
    .orderBy(desc(schema.paymentCheckout.createdAt))
    .limit(SYNC_MAX);
  let ok = 0;
  await Promise.all(
    rows.map(async (r) => {
      try {
        await syncSession(organizationId, creds.value.secretKey, r.sessionId);
        ok += 1;
      } catch (err) {
        log.warn("no pude consultar un cobro en Stripe", { org: organizationId, code: err instanceof StripeApiError ? err.code : "error" });
      }
    })
  );
  return ok;
}

/**
 * Al volver de Stripe (`?ok=1&sid=…`): confirma EN ESE MOMENTO el cobro de esa
 * sesión, sin depender del webhook. Solo vale si la sesión es de este link.
 */
export async function confirmReturn(organizationId: string, token: string, sessionId: string): Promise<CheckoutStatus | null> {
  if (!/^cs_[A-Za-z0-9_]{8,200}$/.test(sessionId)) return null;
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
          eq(schema.paymentLink.token, token)
        )
      )
      .limit(1);
  const [before] = await find();
  if (!before) return null;
  if (before.status === "paid") return "paid";
  const creds = await getOrgCredentials(organizationId, "stripe", { requireUsable: true });
  if (creds.ok) {
    await syncSession(organizationId, creds.value.secretKey, sessionId).catch((err) =>
      log.warn("no pude confirmar el pago al volver de Stripe", { org: organizationId, code: err instanceof StripeApiError ? err.code : "error" })
    );
  }
  return (await find())[0]?.status ?? null;
}

/** Los links que se mandaron en un chat, con su estado actual (pagado / esperando / pendiente). */
export async function linksOfConversation(organizationId: string, conversationId: string): Promise<PaymentChatLinkDto[]> {
  const db = getDb();
  const links = await db
    .select()
    .from(schema.paymentLink)
    .where(scoped(schema.paymentLink.organizationId, organizationId, eq(schema.paymentLink.conversationId, conversationId)))
    .orderBy(desc(schema.paymentLink.createdAt))
    .limit(10);
  if (links.length === 0) return [];
  const ids = links.map((l) => l.id);
  const checkouts = await db
    .select({ linkId: schema.paymentCheckout.linkId, status: schema.paymentCheckout.status, paidAt: schema.paymentCheckout.paidAt })
    .from(schema.paymentCheckout)
    .where(scoped(schema.paymentCheckout.organizationId, organizationId, inArray(schema.paymentCheckout.linkId, ids)));
  const subs = await db
    .select({ linkId: schema.paymentSubscription.linkId, status: schema.paymentSubscription.status })
    .from(schema.paymentSubscription)
    .where(scoped(schema.paymentSubscription.organizationId, organizationId, inArray(schema.paymentSubscription.linkId, ids)));
  return links.map((l): PaymentChatLinkDto => {
    const mine = checkouts.filter((c) => c.linkId === l.id);
    const paidRow = mine.find((c) => c.status === "paid");
    let status: PaymentChatLinkDto["status"] = "pending";
    if (paidRow || subs.some((s) => s.linkId === l.id && isActiveSubscription(s.status))) status = "paid";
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

const LIST_LIMIT = 100;

/** Todo lo de la sección Pagos (con lo que esta sesión puede ver de clientes). */
export async function overview(access: Access): Promise<PaymentsOverviewDto> {
  const org = access.organizationId;
  const db = getDb();
  const connection = await connectionOf(org);

  const links = await db
    .select({ link: schema.paymentLink, contactName: schema.contact.name, contactPhone: schema.contact.phone })
    .from(schema.paymentLink)
    .leftJoin(schema.contact, eq(schema.contact.id, schema.paymentLink.contactId))
    .where(scopedContacts(schema.paymentLink.organizationId, access, schema.paymentLink.contactId))
    .orderBy(desc(schema.paymentLink.createdAt))
    .limit(LIST_LIMIT);
  const linkIds = links.map((l) => l.link.id);
  const paidByLink = new Map<string, number>();
  if (linkIds.length > 0) {
    const rows = await db
      .select({ linkId: schema.paymentCheckout.linkId, n: count() })
      .from(schema.paymentCheckout)
      .where(scoped(schema.paymentCheckout.organizationId, org, inArray(schema.paymentCheckout.linkId, linkIds), eq(schema.paymentCheckout.status, "paid")))
      .groupBy(schema.paymentCheckout.linkId);
    for (const r of rows) paidByLink.set(r.linkId, r.n);
  }

  const checkouts = await db
    .select({
      c: schema.paymentCheckout,
      concept: schema.paymentLink.concept,
      contactName: schema.contact.name,
      contactPhone: schema.contact.phone,
    })
    .from(schema.paymentCheckout)
    .innerJoin(schema.paymentLink, eq(schema.paymentLink.id, schema.paymentCheckout.linkId))
    .leftJoin(schema.contact, eq(schema.contact.id, schema.paymentLink.contactId))
    .where(scopedContacts(schema.paymentCheckout.organizationId, access, schema.paymentLink.contactId))
    .orderBy(desc(schema.paymentCheckout.createdAt))
    .limit(LIST_LIMIT);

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
    .where(scopedContacts(schema.paymentSubscription.organizationId, access, schema.paymentLink.contactId))
    .orderBy(desc(schema.paymentSubscription.createdAt))
    .limit(LIST_LIMIT);

  const nameOf = (name: string | null, phone: string | null) => (name || phone ? contactLabel({ name, phone }) : null);
  return {
    connection,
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
    checkouts: checkouts.map(({ c, concept, contactName, contactPhone }): PaymentCheckoutDto => ({
      id: c.id,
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
  const rows = await getDb()
    .select({ c: schema.paymentCheckout, concept: schema.paymentLink.concept })
    .from(schema.paymentCheckout)
    .innerJoin(schema.paymentLink, eq(schema.paymentLink.id, schema.paymentCheckout.linkId))
    .where(
      scopedContacts(
        schema.paymentCheckout.organizationId,
        access,
        schema.paymentLink.contactId,
        eq(schema.paymentLink.contactId, contactId)
      )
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

