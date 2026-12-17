import { createHmac, timingSafeEqual } from "node:crypto";
import { getEnv } from "@/lib/env";

/**
 * 051 — El adaptador de Stripe (REST, sin SDK: una dependencia menos que
 * auditar). Es el ÚNICO archivo que habla con `api.stripe.com`
 * (`STRIPE_API_BASE_URL` solo cambia en pruebas, hacia el mock). Si Stripe
 * falla o tarda, lanza `StripeApiError` y quien llama lo dice en español: un
 * hipo de Stripe nunca toca la Bandeja ni el resto del CRM.
 */

/**
 * Versión de la API de Stripe que Dashfort habla, FIJA. Sin ella Stripe usa la
 * de la cuenta (la más nueva al abrirla), y la 2026-11-18 ya no acepta
 * `payment_method_types` en Checkout (400): el link de pago fallaba.
 */
export const STRIPE_API_VERSION = "2025-09-30.clover";

export class StripeApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "StripeApiError";
  }
}

type FormValue = string | number | boolean | null | undefined | FormValue[] | { [k: string]: FormValue };

/** Objeto anidado → `a[b][0]=c` (lo que Stripe espera, con arreglos indexados). */
export function encodeForm(params: { [k: string]: FormValue }): string {
  const parts: string[] = [];
  const walk = (prefix: string, value: FormValue) => {
    if (value === null || value === undefined) return;
    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(`${prefix}[${i}]`, v));
    } else if (typeof value === "object") {
      for (const [k, v] of Object.entries(value)) walk(`${prefix}[${k}]`, v);
    } else {
      parts.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(value))}`);
    }
  };
  for (const [k, v] of Object.entries(params)) walk(k, v);
  return parts.join("&");
}

export async function stripeCall<T>(
  secretKey: string,
  method: "GET" | "POST" | "DELETE",
  path: string,
  params?: { [k: string]: FormValue },
  idempotencyKey?: string
): Promise<T> {
  const base = getEnv().STRIPE_API_BASE_URL.replace(/\/$/, "");
  const body = params && method !== "GET" ? encodeForm(params) : undefined;
  const query = params && method === "GET" ? `?${encodeForm(params)}` : "";
  let res: Response;
  try {
    res = await fetch(`${base}${path}${query}`, {
      method,
      headers: {
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        authorization: `Bearer ${secretKey}`,
        "stripe-version": STRIPE_API_VERSION,
        ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      },
      body,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new StripeApiError(0, "unreachable", "No pude comunicarme con Stripe");
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!res.ok) {
    const err = (json as { error?: { code?: string; type?: string; message?: string } } | null)?.error;
    throw new StripeApiError(res.status, err?.code ?? err?.type ?? "stripe_error", err?.message ?? `Stripe respondió ${res.status}`);
  }
  return json as T;
}

/** Los eventos que le pedimos a Stripe avisar. */
export const WEBHOOK_EVENTS = [
  "customer_cash_balance_transaction.created",
  "cash_balance.funds_available",
  "payment_intent.partially_funded",
  "payment_intent.succeeded",
  "payment_intent.payment_failed",
  "payment_intent.canceled",
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
] as const;

const TOLERANCE_SECONDS = 300;

/**
 * Verifica la firma de un aviso de Stripe: `Stripe-Signature: t=…,v1=…` con
 * HMAC-SHA256 de `t.cuerpo` y el secreto del webhook. Rechaza avisos de más de
 * 5 minutos (repetición). Compara en tiempo constante.
 */
export function verifyStripeSignature(
  rawBody: string,
  header: string | null,
  secret: string,
  nowMs: number = Date.now()
): boolean {
  if (!header) return false;
  let t = "";
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=");
    if (k === "t" && v) t = v;
    if (k === "v1" && v) v1.push(v);
  }
  const ts = Number(t);
  if (!Number.isFinite(ts) || v1.length === 0) return false;
  if (Math.abs(nowMs / 1000 - ts) > TOLERANCE_SECONDS) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest();
  return v1.some((sig) => {
    if (!/^[a-f0-9]{64}$/.test(sig)) return false;
    return timingSafeEqual(Buffer.from(sig, "hex"), expected);
  });
}

/** Solo pruebas: firma como lo hace Stripe. */
export function signStripePayload(rawBody: string, secret: string, nowMs: number = Date.now()): string {
  const t = Math.floor(nowMs / 1000);
  const sig = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  return `t=${t},v1=${sig}`;
}
