import { describe, expect, it } from "vitest";
import {
  looksLikeStripeSecretKey,
  methodsFor,
  paymentMessageText,
  splitLinkToken,
  validAmountCents,
} from "@/lib/payments";
import { encodeForm, signStripePayload, verifyStripeSignature } from "@/server/payments/stripe-api";

/**
 * 051 — Pagos con Stripe: reglas puras y firma del webhook.
 */
describe("formas de pago según el tipo y el monto", () => {
  it("un pago único ofrece tarjeta, OXXO y transferencia", () => {
    expect(methodsFor("one_time", 150_000)).toEqual(["card", "oxxo", "customer_balance"]);
  });
  it("OXXO no se ofrece arriba de 10,000 pesos", () => {
    expect(methodsFor("one_time", 1_000_000)).toContain("oxxo");
    expect(methodsFor("one_time", 1_000_001)).toEqual(["card", "customer_balance"]);
  });
  it("la suscripción mensual es solo con tarjeta", () => {
    expect(methodsFor("monthly", 99_900)).toEqual(["card"]);
  });
});

describe("validaciones", () => {
  it("el monto va de $10 a $1,000,000", () => {
    expect(validAmountCents(999)).toBe(false);
    expect(validAmountCents(1000)).toBe(true);
    expect(validAmountCents(100_000_000)).toBe(true);
    expect(validAmountCents(100_000_001)).toBe(false);
    expect(validAmountCents(10.5)).toBe(false);
  });
  it("reconoce una llave secreta de Stripe, no una pública", () => {
    expect(looksLikeStripeSecretKey("sk_test_51Abcdefghijklmnop1234")).toBe(true);
    expect(looksLikeStripeSecretKey("sk_live_51Abcdefghijklmnop1234")).toBe(true);
    expect(looksLikeStripeSecretKey("pk_test_51Abcdefghijklmnop1234")).toBe(false);
    expect(looksLikeStripeSecretKey("hola")).toBe(false);
  });
  it("el token del link lleva la organización y azar suficiente", () => {
    expect(splitLinkToken("org_abcdefghij1234567890~0123456789abcdef0123456789abcd")).toEqual({
      organizationId: "org_abcdefghij1234567890",
      random: "0123456789abcdef0123456789abcd",
    });
    expect(splitLinkToken("org_abcdefghij1234567890~corto")).toBeNull();
    expect(splitLinkToken("sin-virgulilla")).toBeNull();
    expect(splitLinkToken("usr_abcdefghij1234567890~0123456789abcdef0123456789abcd")).toBeNull();
  });
  it("el mensaje del chat lleva concepto, monto y link", () => {
    const t = paymentMessageText({ concept: "Plan Esencial", amountLabel: "$999.00", kind: "monthly", url: "https://x/pagar/t" });
    expect(t).toContain("Plan Esencial: $999.00 al mes");
    expect(t).toContain("https://x/pagar/t");
    expect(t).not.toContain("OXXO");
  });
});

describe("Stripe: formulario y firma", () => {
  it("anida objetos y arreglos como espera Stripe", () => {
    expect(
      decodeURIComponent(
        encodeForm({ mode: "payment", line_items: [{ quantity: 1, price_data: { currency: "mxn" } }], payment_method_types: ["card", "oxxo"], vacio: null })
      )
    ).toBe("mode=payment&line_items[0][quantity]=1&line_items[0][price_data][currency]=mxn&payment_method_types[0]=card&payment_method_types[1]=oxxo");
  });
  it("acepta un aviso bien firmado y rechaza uno alterado, viejo o con otro secreto", () => {
    const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
    const now = Date.now();
    const header = signStripePayload(body, "whsec_abc", now);
    expect(verifyStripeSignature(body, header, "whsec_abc", now)).toBe(true);
    expect(verifyStripeSignature(body + " ", header, "whsec_abc", now)).toBe(false);
    expect(verifyStripeSignature(body, header, "whsec_otro", now)).toBe(false);
    expect(verifyStripeSignature(body, header, "whsec_abc", now + 10 * 60 * 1000)).toBe(false);
    expect(verifyStripeSignature(body, null, "whsec_abc", now)).toBe(false);
    expect(verifyStripeSignature(body, "t=1,v1=zz", "whsec_abc", now)).toBe(false);
  });
});
