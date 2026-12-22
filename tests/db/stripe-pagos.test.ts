import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb, getSystemDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { runWithOrganization } from "@/lib/request-context";
import { createLink, publicLinkOf, startCheckout, connectStripe, overview, setLinkActive, syncPendingCheckouts } from "@/server/payments/store";
import { refreshStripeWebhook } from "@/server/payments/stripe-readiness";
import { STRIPE_API_VERSION, WEBHOOK_EVENTS } from "@/server/payments/stripe-api";
import { enqueueWebhookEvent, processWebhookEvent } from "@/server/webhooks/inbox";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

// CI no configura Stripe para las pruebas de base de datos. El adaptador
// apunta siempre a localhost en este archivo y fetch queda reemplazado abajo.
vi.mock("@/lib/env", async (importOriginal) => {
  const env = await importOriginal<typeof import("@/lib/env")>();
  return { ...env, getEnv: () => ({ ...env.getEnv(), STRIPE_API_BASE_URL: "http://127.0.0.1:3458" }) };
});

// La llave ficticia vive solo en memoria. El proveedor simulado nunca sale de localhost.
const key = "sk_test_" + randomBytes(16).toString("hex");
const acct = "acct_stripe_local";
const { paymentLink, paymentCheckout, webhookInbox } = schema;
type MockSession = {
  id: string; url: string | null; status: "open" | "complete" | "expired"; payment_status: "paid" | "unpaid";
  payment_intent: string | null; mode: string; amount_total: number; currency: string; livemode: boolean;
  metadata: { link_id: string; organization_id: string };
};

describe("Stripe: venta única, configuración y eventos, con proveedor simulado", () => {
  let org: string, other: string, userId: string;
  let endpointStatus: "enabled" | "disabled";
  let sessionSeq = 0;
  let sessions: Map<string, MockSession>;
  let fetched: string[];
  let onFirstSession: ((session: MockSession) => Promise<void>) | null;
  let receipts: string[];
  const within = <T>(fn: () => Promise<T>) => runWithOrganization(org, fn);
  const getAccess = () => ({ organizationId: org, userId, seesAll: true });
  const open = (token: string, attempt?: string) => within(() => startCheckout(org, token, attempt));
  const sale = () => within(() => createLink({
    organizationId: org, userId, kind: "one_time", concept: "Venta de prueba", amountCents: 2500,
  }));
  const readCheckout = async (session: MockSession) => (await within(() => getDb().select().from(paymentCheckout)
    .where(and(eq(paymentCheckout.organizationId, org), eq(paymentCheckout.stripeSessionId, session.id)))))[0];

  beforeAll(async () => {
    org = (await crearOrganizacion("Stripe local A")).id;
    other = (await crearOrganizacion("Stripe local B")).id;
    userId = newId("user");
    await getSystemDb().insert(schema.user).values({ id: userId, name: "Prueba", email: userId + "@example.invalid" });
    await getSystemDb().insert(schema.organizationModule).values({ organizationId: org, pagos: true }).onConflictDoUpdate({
      target: schema.organizationModule.organizationId, set: { pagos: true },
    });
  });

  beforeEach(async () => {
    endpointStatus = "enabled";
    sessions = new Map();
    fetched = [];
    receipts = [];
    onFirstSession = null;
    vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
      const url = new URL(input);
      if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Solo mocks locales");
      const { pathname: path } = url;
      const method = init.method;
      fetched.push(method + " " + path);
      const json = (data: unknown) => Response.json(data);
      const form = new URLSearchParams(String(init.body));
      if (path.endsWith("/v1/account") && method === "GET") return json({ id: acct });
      if (path.includes("/v1/webhook_endpoints")) {
        return json({
          id: "we_stripe_local", status: endpointStatus, livemode: false, api_version: STRIPE_API_VERSION,
          enabled_events: [...WEBHOOK_EVENTS], url: process.env.APP_BASE_URL + "/api/webhooks/stripe/" + org,
          ...(method === "POST" ? { secret: "whsec_stripe_local" } : {}),
        });
      }
      const operation = new Headers(init.headers).get("idempotency-key");
      if (path.endsWith("/v1/customers") && method === "POST") return json({ id: "cus_stripe_local" });
      if (path.endsWith("/v1/checkout/sessions") && method === "POST") {
        if (!operation) throw new Error("Falta referencia idempotente");
        const prior = sessions.get(operation);
        if (prior) return json(prior);
        const id = "cs_test_synthetic_" + (++sessionSeq);
        const session: MockSession = {
          id, url: "http://127.0.0.1/stripe/" + id, status: "open", payment_status: "unpaid",
          payment_intent: null, mode: "payment", amount_total: Number(form.get("line_items[0][price_data][unit_amount]")),
          currency: "mxn", livemode: false,
          metadata: { link_id: form.get("metadata[link_id]")!, organization_id: form.get("metadata[organization_id]")! },
        };
        sessions.set(operation, session);
        if (onFirstSession) { const callback = onFirstSession; onFirstSession = null; await callback(session); }
        return json(session);
      }
      if (path.includes("/v1/checkout/sessions/")) {
        const item = [...sessions.values()].find((v) => path.endsWith("/" + v.id));
        if (item) return json(item);
      }
      if (path.endsWith("/v1/payment_intents/pi_confirmed_local")) return json({
        id: "pi_confirmed_local", status: "succeeded", amount: 2500, amount_received: 2500, currency: "mxn", livemode: false,
        latest_charge: { payment_method_details: { type: "card" }, balance_transaction: { currency: "mxn", fee: 50, net: 2450 } },
      });
      throw new Error("Solicitud simulada no prevista");
    });
    const conn = await within(() => connectStripe(org, key));
    expect(conn).toMatchObject({ connected: true, webhook: true });
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    for (const id of receipts) await getSystemDb().delete(webhookInbox).where(eq(webhookInbox.id, id));
  });

  afterAll(async () => {
    await borrarOrganizaciones([org, other].filter(Boolean));
    if (userId) await getSystemDb().delete(schema.user).where(eq(schema.user.id, userId));
  });

  it("reutiliza la sesión en paralelo y después de un vencimiento seguro", async () => {
    const link = await sale();
    const concurrent = await Promise.all([open(link.token), open(link.token, "intento-usuario")]);
    expect(concurrent[0]).toEqual(concurrent[1]);
    expect(sessions.size).toBe(1);
    const [first] = [...sessions.values()];
    expect((await readCheckout(first!))?.status).toBe("open");
    first!.status = "expired";
    first!.url = null;
    // Stripe confirma que no se emitió un intento liquidable.
    const again = await open(link.token);
    expect(again).not.toEqual(concurrent[0]);
    expect(await open(link.token)).toEqual(again);
    expect(sessions.size).toBe(2);
    expect((await readCheckout(first!))?.retiredAt).toBeInstanceOf(Date);
  });

  it("un aviso confirmado antes de guardar la sesión queda para conciliación", async () => {
    const link = await sale();
    let eventId = "";
    onFirstSession = async (session) => {
      session.status = "complete";
      session.payment_status = "paid";
      session.payment_intent = "pi_confirmed_local";
      const id = await enqueueWebhookEvent("stripe", {
        organizationId: org, accountId: acct, livemode: false,
        event: { id: "evt_checkout_early", type: "checkout.session.completed", data: {
          object: { id: session.id, metadata: session.metadata },
        } },
      });
      expect(id).toBeTruthy();
      eventId = id!;
      receipts.push(eventId);
      expect(await processWebhookEvent(eventId)).toBe("retry");
    };
    await open(link.token);
    expect(await processWebhookEvent(eventId, new Date(Date.now() + 60_000))).toBe("done");
    const [session] = [...sessions.values()];
    expect(await readCheckout(session!)).toMatchObject({ status: "paid", fee: 50, net: 2450, paidAt: null });

    const paidAt = new Date("2025-01-02T12:00:00Z");
    for (const [index, offset] of [0, 3600, -3600].entries()) {
      const receipt = await enqueueWebhookEvent("stripe", {
        organizationId: org, accountId: acct, livemode: false,
        event: {
          id: "evt_late_" + index, type: "checkout.session.async_payment_succeeded",
          created: paidAt.getTime() / 1000 + offset,
          data: { object: { id: session!.id, metadata: session!.metadata } },
        },
      });
      receipts.push(receipt!);
      expect(await processWebhookEvent(receipt!)).toBe("done");
      expect(await readCheckout(session!)).toMatchObject({ status: "paid", paidAt });
    }
    await expect(open(link.token)).rejects.toMatchObject({ code: "link_inactive" });
    expect(sessions.size).toBe(1);
  });

  it("una liga histórica solo se consulta internamente y no inicia Stripe", async () => {
    const id = newId("paymentLink"), token = org + "~" + "a".repeat(30);
    await within(() => getDb().insert(paymentLink).values({
      id, organizationId: org, token, concept: "Histórico de prueba", amountCents: 2500,
    }));
    const before = fetched.length;
    expect(await within(() => publicLinkOf(org, token))).toBeNull();
    await expect(open(token)).rejects.toMatchObject({ code: "link_inactive" });
    const panel = await within(() => overview(getAccess()));
    expect(panel.legacyLinks).toContainEqual(expect.objectContaining({ id }));
    expect(panel.links.some((r) => r.id === id)).toBe(false);
    expect(await within(() => setLinkActive(getAccess(), id, true))).toBe(false);
    expect(await runWithOrganization(other, () => publicLinkOf(other, token))).toBeNull();
    expect(fetched.length).toBe(before);
  });

  it("un endpoint desactivado deja consulta, no emisión", async () => {
    const existing = await sale();
    endpointStatus = "disabled";
    await within(() => refreshStripeWebhook(org));
    const panel = await within(() => overview(getAccess()));
    expect(panel.connection).toMatchObject({ connected: true, webhook: false, webhookState: "pending" });
    expect(panel.links.some((r) => r.id === existing.id)).toBe(true);
    await expect(sale()).rejects.toMatchObject({ code: "not_connected" });
    expect(sessions.size).toBe(0);
  });

  it("paga y pagina con el alcance del asesor, sin mezclar modos ni ocultar registros antiguos", async () => {
    const scope = getAccess();
    const list = (tab: "paid" | "pending", page: number) =>
      within(() => overview(scope, { tab, page, history: 0 }));
    const prior = await list("paid", 0);
    const linkId = newId("paymentLink");
    const common = { organizationId: org, stripeAccount: acct, stripeLive: false, amountCents: 2500 };
    await within(async () => {
      await getDb().insert(paymentLink).values({
        ...common, id: linkId, token: org + "~" + "b".repeat(30), kind: "monthly", concept: "Historial",
      });
      await getDb().insert(paymentCheckout).values(Array.from({ length: 500 }, (_, n) => ({
        ...common, linkId, id: "qa_" + org + n, stripeSessionId: "cs_synthetic_" + n,
        stripeLive: n === 499, status: n < 101 ? "paid" as const : "open" as const,
        createdAt: new Date(n < 101 ? "2020-01-01T00:00Z" : "2030-01-01T00:00Z"),
      })));
    });
    const first = await list("paid", 0), second = await list("paid", 1);
    expect(first.totals.paid).toBe(prior.totals.paid + 101);
    expect(first.totals.pending).toBe(prior.totals.pending + 398);
    expect(first.checkouts).toHaveLength(100);
    const ids = [...first.checkouts, ...second.checkouts].map((row) => row.id);
    expect(new Set(ids).size).toBe(first.totals.paid);
    const restricted = await within(() => overview({ ...scope, seesAll: false }, { tab: "paid", page: 0, history: 0 }));
    expect(restricted.checkouts.some((r) => r.linkId === linkId)).toBe(false);
    const batch = await within(() => syncPendingCheckouts(org, [linkId], { access: scope }));
    expect(batch).toMatchObject({ checked: 0, failed: 15, next: expect.any(String) });
    const next = await within(() => syncPendingCheckouts(org, [linkId], { access: scope, before: batch.next! }));
    expect(next.next).not.toBe(batch.next);
  });
});
