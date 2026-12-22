import { addDaysISO, zonedWallClockToUtc } from "@/lib/time/slots";

export const PAYMENT_PAGE_SIZE = 100;
export type PaymentList = "links" | "pending" | "paid" | "subs" | "ledger";
export type PaymentPage = { tab?: PaymentList; page: number; history: number };

export function paymentPage(url: string): PaymentPage | null {
  const p = new URL(url).searchParams;
  const tab = p.get("tab") ?? undefined;
  if (tab !== undefined && tab !== "links" && tab !== "pending" && tab !== "paid" && tab !== "subs" && tab !== "ledger") return null;
  const page = Number(p.get("page")), history = Number(p.get("history"));
  if ([page, history].some((n) => !Number.isInteger(n) || n < 0 || n > 20_000_000)) return null;
  return { tab, page, history };
}

/** Un solo intervalo semiabierto para filtrar y presentar los movimientos. */
export function paymentRange(from: string, to: string, zone: string) {
  if (from && to && from > to) return null;
  const start = from ? zonedWallClockToUtc(from, "00:00", zone) : null;
  const end = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? zonedWallClockToUtc(addDaysISO(to, 1), "00:00", zone) : null;
  if ((from && !start) || (to && !end)) return null;
  return { from: start?.toISOString(), to: end?.toISOString() };
}
