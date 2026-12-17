export type Bank = { clabe: string; bank: string; beneficiary?: string; live: boolean };
export type Movement = {
  id: string;
  kind: string;
  amount: number;
  at: string;
  dated?: boolean;
  intent: string | null;
  contactId: string;
  name: string;
  fee?: number | null;
  net?: number | null;
  availableAt?: string | null;
  remaining?: number | null;
  reference?: string;
  status?: string;
  method?: string;
  legacy?: boolean;
  /** ID of a fixed one-time Checkout sale, not a subscription or a free deposit. */
  fixedSaleId?: string;
};
export type Profile = {
  contactId: string;
  name: string;
  customer: string;
  enabled: boolean;
  balance: number | null;
  syncedAt: string | null;
};
export type Ledger = {
  report: ReturnType<typeof totals> & {
    count: number; size: number; duplicates: number; undated: number; deposits: number;
    last: { at: string; amount: number } | null;
  };
  profiles: Profile[]; movements: Movement[]; activeSubs: number };
export type Instructions = Bank & { url: string; name: string; phone: string | null; contactId: string };
export function bankText(b: Bank) {
  return [
    b.live ? null : "PRUEBA · No depositar",
    "Banco: " + b.bank,
    b.beneficiary ? "Beneficiario: " + b.beneficiary : null,
    "CLABE: " + b.clabe,
    "Moneda: MXN",
  ]
    .filter(Boolean)
    .join("\n");
}
export function greeting(b: Bank) {
  return (
    "Hola, te comparto los datos para realizar tu transferencia bancaria.\n\n" +
    bankText(b) +
    "\n\nPuedes realizar tu transferencia por el importe acordado. Una vez confirmado el pago, te notificaremos."
  );
}
/** `all` must contain the same account-scoped ledger before UI filters. */
export function totals(rows: readonly Movement[], all: readonly Movement[] = rows) {
  const entries = rows.filter((m) => !m.legacy);
  const sale = (m: Movement) => (m.kind === "checkout" ? m.fixedSaleId : undefined);
  const paidSales = new Set(
    all
      .filter((m) => !m.legacy && m.status === "paid")
      .map(sale)
      .filter((id): id is string => Boolean(id)),
  );
  const sum = (predicate: (m: Movement) => boolean) =>
    entries.reduce((n, m) => n + (predicate(m) ? m.amount : 0), 0);
  const pendingBySale = new Map<string, number>();
  let pending = 0;
  for (const m of entries) {
    if (!["awaiting", "open", "partial"].includes(m.status ?? "")) continue;
    const id = sale(m);
    const amount = m.remaining ?? m.amount;
    if (id) {
      if (!paidSales.has(id)) pendingBySale.set(id, Math.max(pendingBySale.get(id) ?? 0, amount));
    } else {
      pending += amount;
    }
  }
  for (const amount of pendingBySale.values()) pending += amount;
  return {
    received: sum((m) => m.kind === "funded"),
    // Preserve actual receipts, even if more than one cleared against a fixed link.
    paid: sum((m) => m.status === "paid"),
    pending,
    failed: entries.filter((m) => m.status === "failed").length,
  };
}
