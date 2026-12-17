import { describe, expect, it } from "vitest";
import {
  chooseFixedCheckout,
  isCheckoutReservationRecoverable,
  mayPersistSpeiStatus,
  type FixedCheckoutAttempt,
} from "@/server/payments/checkout-policy";
import { totals, type Movement } from "@/lib/spei";

const attempt = (
  status: string,
  remote?: FixedCheckoutAttempt["remote"],
  sessionId = "session-a",
): FixedCheckoutAttempt => ({ sessionId, status, remote });
const expired = { status: "expired", paymentStatus: "unpaid", intentStatus: null };
const open = { status: "open", paymentStatus: "unpaid", intentStatus: null };

describe("checkout de venta única", () => {
  it("crea la primera sesión y reutiliza una apertura verificada", () => {
    expect(chooseFixedCheckout([])).toEqual({ kind: "create" });
    expect(chooseFixedCheckout([attempt("open")])).toEqual({ kind: "verify", sessionId: "session-a" });
    expect(chooseFixedCheckout([attempt("open", open)])).toEqual({ kind: "reuse", sessionId: "session-a" });
  });
  it("no abre otra sesión con cobro conciliado, pendiente o situación incierta", () => {
    expect(chooseFixedCheckout([attempt("awaiting")])).toEqual({ kind: "wait" });
    expect(chooseFixedCheckout([attempt("paid"), attempt("open", open, "session-b")])).toEqual({ kind: "paid" });
    expect(chooseFixedCheckout([attempt("open", open), attempt("open", open, "session-b")])).toEqual({ kind: "review" });
    expect(chooseFixedCheckout([attempt("open", { ...open, paymentStatus: "paid" })])).toEqual({ kind: "review" });
  });
  it("solo libera una renovación cuando Stripe acredita que todos los intentos caducaron sin liquidación posible", () => {
    expect(chooseFixedCheckout([attempt("expired")])).toEqual({ kind: "verify", sessionId: "session-a" });
    expect(chooseFixedCheckout([attempt("failed")])).toEqual({ kind: "verify", sessionId: "session-a" });
    expect(chooseFixedCheckout([attempt("expired", { ...expired, intentStatus: undefined })])).toEqual({ kind: "review" });
    expect(chooseFixedCheckout([attempt("awaiting", { ...expired, intentStatus: "processing" })])).toEqual({ kind: "wait" });
    expect(chooseFixedCheckout([
      attempt("expired", expired),
      attempt("failed", { ...expired, intentStatus: "canceled" }, "session-b"),
    ])).toEqual({ kind: "create" });
  });
  it("permite recuperar una reserva dentro de 23 h, pero no después ni con fechas inválidas", () => {
    const at = new Date(0);
    const hour = 60 * 60 * 1000;
    expect(isCheckoutReservationRecoverable(at, 0)).toBe(true);
    expect(isCheckoutReservationRecoverable(at, 23 * hour - 1)).toBe(true);
    expect(isCheckoutReservationRecoverable(at, 23 * hour)).toBe(false);
    expect(isCheckoutReservationRecoverable(at, 24 * hour)).toBe(false);
    expect(isCheckoutReservationRecoverable(at, -1)).toBe(false);
    expect(isCheckoutReservationRecoverable(new Date(""), 1)).toBe(false);
  });
});

describe("conciliación de pagos", () => {
  const movement = (status: string, data: Partial<Movement> = {}): Movement => ({
    id: "", kind: "checkout", amount: 5000, at: "", intent: null,
    contactId: "", name: "", status, ...data,
  });
  it("cuenta una obligación por liga y mantiene independientes depósitos y renovaciones", () => {
    const first = movement("open", { fixedSaleId: "sale-a" });
    const second = movement("awaiting", { fixedSaleId: "sale-a" });
    const other = movement("open", { fixedSaleId: "sale-b" });
    const monthly = movement("open");
    const free = movement("", { kind: "funded", amount: 1000 });
    const transfer = movement("partial", { kind: "order", remaining: 200 });
    expect(totals([first, second, other, monthly, free, transfer])).toEqual({
      received: 1000, paid: 0, pending: 15200, failed: 0,
    });
  });
  it("no revive el saldo al filtrar un pago y conserva ambos recibos reales si los hay", () => {
    const pending = movement("open", { fixedSaleId: "sale-a" });
    const paid = movement("paid", { fixedSaleId: "sale-a", id: "receipt-a" });
    const secondPaid = movement("paid", { fixedSaleId: "sale-a", id: "receipt-b" });
    const ledger = [pending, paid, secondPaid];
    expect(totals([pending], ledger)).toEqual({ received: 0, paid: 0, pending: 0, failed: 0 });
    expect(totals(ledger)).toEqual({ received: 0, paid: 10000, pending: 0, failed: 0 });
    expect(totals([pending], [pending, { ...paid, legacy: true }]).pending).toBe(5000);
  });
  it("permite detallar el pago confirmado pero nunca lo regresa a pendiente", () => {
    expect(mayPersistSpeiStatus("partial", "paid")).toBe(true);
    expect(mayPersistSpeiStatus("partial", "partial")).toBe(true);
    expect(mayPersistSpeiStatus("paid", "paid")).toBe(true);
    expect(mayPersistSpeiStatus("paid", "partial")).toBe(false);
    expect(mayPersistSpeiStatus("canceled", "awaiting")).toBe(false);
  });
});
