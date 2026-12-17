export type Bank = { clabe: string; bank: string; beneficiary?: string; live: boolean };
export type Movement = {
  id: string;
  kind: string;
  amount: number;
  at: string;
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
};
export type Profile = {
  contactId: string;
  name: string;
  customer: string;
  enabled: boolean;
  balance: number | null;
  syncedAt: string | null;
};
export type Ledger = { profiles: Profile[]; movements: Movement[]; activeSubs: number };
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
export function totals(rows: Movement[]) {
  rows = rows.filter((m) => !m.legacy);
  const sum = (predicate: (m: Movement) => boolean) => rows.reduce((n, m) => (predicate(m) ? n + m.amount : n), 0);
  return {
    received: sum((m) => m.kind === "funded"),
    paid: sum((m) => m.status === "paid"),
    pending: rows.reduce(
      (n, m) => n + (["awaiting", "open", "partial"].includes(m.status ?? "") ? (m.remaining ?? m.amount) : 0),
      0,
    ),
    failed: rows.filter((m) => m.status === "failed").length,
  };
}
