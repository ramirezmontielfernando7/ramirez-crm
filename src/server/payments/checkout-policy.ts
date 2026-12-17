const RECOVERY_MS = 23 * 60 * 60 * 1_000;

export function isCheckoutReservationRecoverable(createdAt: Date, now = Date.now()): boolean {
  const age = now - createdAt.getTime();
  return age >= 0 && age < RECOVERY_MS;
}

export type FixedCheckoutAttempt = {
  sessionId: string;
  status: string;
  /** Only after validating the Stripe account, mode, session, link and amount. */
  remote?: {
    status: string | null;
    paymentStatus: string | null;
    /** null means the verified session has no intent; undefined means unknown. */
    intentStatus?: string | null;
  };
};

export type FixedCheckoutDecision =
  | { kind: "create" | "paid" | "review" | "wait" }
  | { kind: "verify" | "reuse"; sessionId: string };

export function canRetireFixedCheckout({ remote }: FixedCheckoutAttempt): boolean {
  return (
    remote?.status === "expired" &&
    remote.paymentStatus === "unpaid" &&
    (remote.intentStatus === null || remote.intentStatus === "canceled")
  );
}

/**
 * A fixed one-time link represents one order. Pass every local attempt for
 * that link within the exact organization, Stripe account and mode. A remote
 * snapshot cannot settle a sale here; callers reconcile Stripe first.
 */
export function chooseFixedCheckout(attempts: readonly FixedCheckoutAttempt[]): FixedCheckoutDecision {
  if (attempts.some(({ status }) => status === "paid")) return { kind: "paid" };
  const unsettled = attempts.filter((attempt) => !canRetireFixedCheckout(attempt));
  const [first, second] = unsettled;
  if (!first) return { kind: "create" };
  if (second) return { kind: "review" };
  const { sessionId, status, remote } = first;
  if (remote?.paymentStatus === "paid" || remote?.intentStatus === "succeeded") return { kind: "review" };
  if (
    status === "open" &&
    remote?.status === "open" &&
    remote.paymentStatus === "unpaid" &&
    (remote.intentStatus === null || remote.intentStatus === "requires_payment_method" ||
      remote.intentStatus === "requires_confirmation")
  ) {
    return { kind: "reuse", sessionId };
  }
  if (
    status === "awaiting" ||
    remote?.intentStatus === "processing" ||
    remote?.intentStatus === "requires_action"
  ) {
    return { kind: "wait" };
  }
  if (!remote && (status === "open" || status === "expired" || status === "failed")) {
    return { kind: "verify", sessionId };
  }
  return { kind: "review" };
}

/** Stripe may provide settlement metadata after completion, but not unpay an order. */
export function mayPersistSpeiStatus(current: string, next: string): boolean {
  return (current !== "paid" || next === "paid") && (current !== "canceled" || next === "canceled");
}
