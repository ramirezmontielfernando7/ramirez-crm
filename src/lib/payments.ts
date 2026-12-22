/**
 * 051 — Pagos con Stripe: reglas PURAS (sin servidor ni React).
 *
 * El negocio conecta SU cuenta de Stripe y manda un link de Dashfort
 * (`/pagar/<token>`). Al abrirlo, Dashfort crea el cobro en Stripe con lo que
 * Stripe acepta en México: tarjeta, OXXO y transferencia SPEI (pago único) o
 * solo tarjeta (suscripción mensual: OXXO y SPEI no cobran solos cada mes).
 * Verificado en la documentación oficial (docs.stripe.com/payments/oxxo y
 * docs.stripe.com/payments/mx-bank-transfers).
 */

export const PAYMENT_CURRENCY = "MXN";

/** Stripe pide mínimo 10 pesos en OXXO y SPEI. */
export const MIN_AMOUNT_CENTS = 1_000;
/** Tope de un link: un millón de pesos. */
export const MAX_AMOUNT_CENTS = 100_000_000;
/** OXXO no acepta más de 10,000 pesos por cobro. */
export const OXXO_MAX_CENTS = 1_000_000;
export const CONCEPT_MAX = 120;

export type PaymentKind = "one_time" | "monthly";
export type CheckoutStatus = "open" | "awaiting" | "paid" | "failed" | "expired";

export const KIND_LABEL: Record<PaymentKind, string> = {
  one_time: "Pago único",
  monthly: "Mensual",
};

export const CHECKOUT_STATUS_LABEL: Record<CheckoutStatus, string> = {
  open: "Abierto",
  awaiting: "Esperando el pago",
  paid: "Pagado",
  failed: "Falló",
  expired: "Venció",
};

export type PaymentMethodKey = "card" | "oxxo" | "customer_balance";

export const METHOD_LABEL: Record<string, string> = {
  card: "Tarjeta",
  oxxo: "OXXO",
  customer_balance: "Transferencia SPEI",
  mx_bank_transfer: "Transferencia SPEI",
};

/** Qué formas de pago se ofrecen según el tipo y el monto. */
export function methodsFor(kind: PaymentKind, amountCents: number): PaymentMethodKey[] {
  // La suscripción solo cobra sola cada mes con tarjeta.
  if (kind === "monthly") return ["card"];
  const methods: PaymentMethodKey[] = ["card"];
  if (amountCents <= OXXO_MAX_CENTS) methods.push("oxxo");
  methods.push("customer_balance");
  return methods;
}

/** Texto para mostrar qué formas aceptará el link. */
export function methodsLabel(kind: PaymentKind, amountCents: number): string {
  return methodsFor(kind, amountCents)
    .map((m) => METHOD_LABEL[m] ?? m)
    .join(", ");
}

/**
 * Un `sk_…` / `rk_…` de Stripe. Se acepta la llave de prueba (`sk_test`) y la
 * real (`sk_live`); la restringida (`rk_`) también si el dueño la prefiere.
 */
export function looksLikeStripeSecretKey(value: string): boolean {
  return /^(sk|rk)_(test|live)_[A-Za-z0-9]{16,}$/.test(value.trim());
}

/** Quita lo que rompe un mensaje: saltos, espacios repetidos. */
export function cleanConcept(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, CONCEPT_MAX);
}

export function validAmountCents(cents: number): boolean {
  return Number.isInteger(cents) && cents >= MIN_AMOUNT_CENTS && cents <= MAX_AMOUNT_CENTS;
}

/**
 * La clave pública de un link: `<organización>~<azar>`. Lleva la organización
 * para que la página pública sepa a nombre de quién abrir la base sin usar el
 * pool de sistema; lo secreto es el azar (20 caracteres, ~100 bits).
 */
export function splitLinkToken(token: string): { organizationId: string; random: string } | null {
  const i = token.indexOf("~");
  if (i <= 0) return null;
  const organizationId = token.slice(0, i);
  const random = token.slice(i + 1);
  if (!/^org_[a-z0-9]{10,40}$/.test(organizationId)) return null;
  if (!/^[a-z0-9]{16,40}$/.test(random)) return null;
  return { organizationId, random };
}

/** El mensaje que viaja al chat con el link. */
export function paymentMessageText(input: {
  concept: string;
  amountLabel: string;
  kind: PaymentKind;
  url: string;
}): string {
  const cuota = input.kind === "monthly" ? `${input.amountLabel} al mes` : input.amountLabel;
  return `${input.concept}: ${cuota}\nPuedes pagar aquí con tarjeta${input.kind === "one_time" ? ", OXXO o transferencia" : ""}:\n${input.url}`;
}

/** ¿Un cobro cuenta como «pendiente»? (abierto o esperando que lo paguen). */
export function isPendingStatus(status: CheckoutStatus): boolean {
  return status === "open" || status === "awaiting";
}

const ACTIVE_SUBSCRIPTION = new Set(["active", "trialing", "past_due"]);
export function isActiveSubscription(status: string): boolean {
  return ACTIVE_SUBSCRIPTION.has(status);
}

export const SUBSCRIPTION_STATUS_LABEL: Record<string, string> = {
  active: "Activa",
  trialing: "En prueba",
  past_due: "Pago atrasado",
  canceled: "Cancelada",
  unpaid: "Sin pagar",
  incomplete: "Incompleta",
  incomplete_expired: "Vencida",
  paused: "En pausa",
};

/** Qué dice el panel del chat sobre un cobro (para pintar la lista del cliente). */
export type PaymentLinkDto = {
  id: string;
  kind: PaymentKind;
  concept: string;
  amountCents: number;
  currency: string;
  url: string;
  active: boolean;
  /** Cuántas veces se abrió para pagar. */
  opens: number;
  /** Cuántos cobros terminaron pagados. */
  paid: number;
  contactName: string | null;
  createdAt: string;
};

export type PaymentCheckoutDto = {
  fixedSaleId?: string;
  fixedSalePaid?: boolean;
  stripeSessionId?:string;intentId?:string|null;fee?:number|null;net?:number|null;
  id: string;
  linkId: string;
  concept: string;
  amountCents: number;
  currency: string;
  status: CheckoutStatus;
  method: string | null;
  contactName: string | null;
  customerEmail: string | null;
  createdAt: string;
  paidAt: string | null;
};

export type PaymentSubscriptionDto = {
  id: string;
  concept: string | null;
  amountCents: number;
  currency: string;
  status: string;
  customerEmail: string | null;
  contactName: string | null;
  currentPeriodEnd: string | null;
  canceledAt: string | null;
  createdAt: string;
};

export type PaymentConnectionDto =
  | { connected: false }
  | {
      connected: true;
      status: "connected" | "error";
      accountName: string | null;
      accountId?: string | null;
      livemode: boolean;
      last4: string;
      webhook: boolean;
      webhookState: "pending" | "configured" | "receiving";
    };

export type CheckoutSync = { checked: number; failed: number; next: string | null; unavailable: boolean };
export type PaymentsOverviewDto = {
  totals: { links: number; pending: number; paid: number; subs: number; history: number };
  sync?: CheckoutSync;
  connection: PaymentConnectionDto;
  links: PaymentLinkDto[];
  checkouts: PaymentCheckoutDto[];
  subscriptions: PaymentSubscriptionDto[];
  /** Históricos sin cuenta o modo atribuidos, sin acciones ni métricas. */
  legacyLinks: Array<Pick<PaymentLinkDto, "id" | "kind" | "concept" | "amountCents" | "currency" | "createdAt">>;
};

/** Un link mandado en un chat, con su estado en vivo (panel Detalles → Cobro). */
export type PaymentChatLinkDto = {
  id: string;
  concept: string;
  amountCents: number;
  kind: PaymentKind;
  /** paid = pagado/suscrito · awaiting = ficha emitida, falta pagar · pending = aún sin pagar · inactive = desactivado */
  status: "paid" | "awaiting" | "pending" | "inactive";
  opened: boolean;
  paidAt: string | null;
  createdAt: string;
};
