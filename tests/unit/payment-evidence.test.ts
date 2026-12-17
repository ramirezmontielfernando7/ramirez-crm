import { describe, expect, it } from "vitest";
import { chargeEvidence, stripeDate } from "@/server/payments/payment-evidence";
import { stripeWebhookReference } from "@/server/payments/webhook-inbox";

describe("ingresos de Stripe", () => {
  const created = Date.parse("2027-01-02T05:00:00Z") / 1000;
  const tx = { created, currency: "mxn", amount: 2000, fee: 54, net: 1946, available_on: created + 86400, status: "pending" };

  it("separa el pago de la disponibilidad, rechaza datos incoherentes y no convierte divisas", () => {
    expect(chargeEvidence(2000, tx)).toEqual({
      paidAt: new Date("2027-01-02T05:00:00Z"), availableAt: new Date("2027-01-03T05:00:00Z"),
      fee: 54, net: 1946,
    });
    expect(chargeEvidence(2000, { ...tx, currency: "usd" })).toEqual({
      paidAt: null, availableAt: null, fee: null, net: null,
    });
    for (const invalid of [{ fee: 1.5 }, { fee: -10 }, { net: 0 }, { amount: 1 }]) {
      expect(() => chargeEvidence(2000, { ...tx, ...invalid })).toThrow();
    }
    expect(chargeEvidence(2000, null).paidAt).toBeNull();
    for (const seconds of [null, -1, 0, 2.5, Number.MAX_SAFE_INTEGER, NaN]) expect(stripeDate(seconds)).toBeNull();
  });

  it("una sesión completada y pendiente de abono no acredita la fecha de pago", () => {
    const scope = { organizationId: "org_synthetic", accountId: "acct_local", livemode: false };
    const reference = (type: string, payment_status: string) => stripeWebhookReference(scope, {
      id: "evt_test", type, created, livemode: false,
      data: { object: { id: "cs_local", payment_status } },
    });
    expect(reference("checkout.session.completed", "paid")).toMatchObject({ payload: { event: { created } } });
    expect(reference("checkout.session.completed", "unpaid")).not.toHaveProperty("payload.event.created");
    expect(reference("checkout.session.expired", "paid")).not.toHaveProperty("payload.event.created");
  });
});
