import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/webhooks/stripe/[orgId]/route";
import { currentOrganizationId } from "@/lib/request-context";
import { signStripePayload } from "@/server/payments/stripe-api";
import { enqueueWebhookEvent, processWebhookEvent } from "@/server/webhooks/inbox";
import { stripeWebhookReference } from "@/server/payments/webhook-inbox";

const fake = vi.hoisted(() => ({
  after: vi.fn<(job: () => Promise<void>) => void>(),
  credentials: vi.fn(),
  apply: vi.fn(),
  system: vi.fn(),
  tenant: vi.fn(),
  seal: vi.fn(),
  open: vi.fn(),
}));

vi.mock("next/server", () => ({ after: fake.after }));
vi.mock("@/lib/api", () => ({
  apiError: (status: number, code: string, message: string) => Response.json({ code, message }, { status }),
}));
vi.mock("@/lib/db", async () => ({
  getDb: fake.tenant,
  getSystemDb: fake.system,
  schema: await import("@/lib/db/schema"),
}));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ BETTER_AUTH_SECRET: "solo-huella-de-prueba" }) }));
vi.mock("@/lib/log", () => ({ logger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }) }));
vi.mock("@/server/credentials", () => ({
  getOrgCredentials: fake.credentials,
  sealForStorage: fake.seal,
  openFromStorage: fake.open,
}));
vi.mock("@/server/modules", () => ({ orgHasPagos: async () => true }));
vi.mock("@/server/payments/store", () => ({ applyStripeEvent: fake.apply }));
vi.mock("@/server/shutdown", () => ({
  acceptsWebhooks: () => true,
  beginTask: () => ({ end: () => {} }),
  isShuttingDown: () => false,
  onShutdown: vi.fn(),
}));

const scope = { organizationId: "org_1234567890", accountId: "acct_local", livemode: false };
const endpoint = "we_local";
const secret = "solo-firma-de-prueba";
const event = {
  id: "evt_local",
  type: "checkout.session.completed",
  livemode: false,
  data: {
    object: {
      id: "cs_test_local",
      customer: "cus_local",
      customer_details: { email: "prueba@example.invalid" },
      metadata: { organization_id: scope.organizationId, link_id: "pay_local", irrelevant: "dato_privado" },
    },
  },
};
const eventReference = {
  id: event.id,
  type: event.type,
  data: {
    object: {
      id: event.data.object.id,
      customer: event.data.object.customer,
      metadata: { organization_id: scope.organizationId, link_id: event.data.object.metadata.link_id },
    },
  },
};

type FakeRow = { id: string; payloadHash: string; payloadCipher: string } & Record<string, unknown>;
const rows = new Map<string, FakeRow>();
const whereReceipt = vi.fn<(sql: Parameters<PgDialect["sqlToQuery"]>[0]) => Promise<void>>();
const setReceipt = vi.fn(() => ({ where: whereReceipt }));

function send(body: unknown = event) {
  const raw = JSON.stringify(body);
  return POST(new Request("http://localhost", { method: "POST", body: raw, headers: {
    "stripe-signature": signStripePayload(raw, secret),
  }}), { params: Promise.resolve({ orgId: scope.organizationId }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  rows.clear();
  fake.credentials.mockResolvedValue({ ok: true, value: { ...scope, webhookEndpointId: endpoint, webhookSecret: secret } });
  fake.tenant.mockReturnValue({ update: () => ({ set: setReceipt }) });
  setReceipt.mockReturnValue({ where: whereReceipt });
  whereReceipt.mockResolvedValue(undefined);
  fake.seal.mockImplementation((plain: string) => ({
    cipher: Buffer.from(plain).toString("base64"), iv: "solo-prueba", tag: "solo-prueba", keyVersion: 1,
  }));
  fake.open.mockImplementation((cipher: string) => ({
    ok: true, value: Buffer.from(cipher, "base64").toString("utf8"),
  }));

  fake.system.mockReturnValue({
    insert: () => ({ values: (row: FakeRow) => ({ onConflictDoNothing: () => ({
      returning: async () => {
        if (rows.has(row.payloadHash)) return [];
        rows.set(row.payloadHash, { ...row, status: "pending", attempts: 0 });
        return [{ id: row.id }];
      },
    }) }) }),
    update: () => ({ set: (change: Record<string, unknown>) => ({ where: () => {
      // En los casos de reintento hay una sola fila; el SQL real prueba la selección.
      const row = rows.values().next().value;
      if (change.attempts) {
        return { returning: async () => row ? [Object.assign(row, change, { attempts: Number(row.attempts) + 1 })] : [] };
      }
      if (row) Object.assign(row, change);
      return { returning: async () => row ? [{ id: row.id }] : [] };
    } }) }),
    delete: () => ({ where: () => ({ returning: async () => {
      const row = rows.values().next().value;
      rows.clear();
      return row ? [{ id: row.id }] : [];
    } }) }),
  });
});

describe("Recepción durable de Stripe", () => {
  it("responde al guardar, no al aplicar, y entrega al worker una referencia sin datos personales", async () => {
    const res = await send({ ...event, account: null });
    expect(res.status).toBe(200);
    expect(rows.size).toBe(1);
    expect(fake.after).toHaveBeenCalledTimes(1);
    expect(fake.apply).not.toHaveBeenCalled();
    expect(JSON.parse(fake.seal.mock.calls[0]![0])).toEqual({ ...scope, event: eventReference });
    const receiptQuery = new PgDialect().sqlToQuery(whereReceipt.mock.calls[0]![0]);
    expect(receiptQuery.params).toEqual([scope.organizationId, scope.accountId, scope.livemode, endpoint]);
    expect(setReceipt).toHaveBeenCalledWith({ webhookReceivedAt: expect.any(Date) });
    fake.apply.mockImplementation(async () => expect(currentOrganizationId()).toBe(scope.organizationId));
    await fake.after.mock.calls[0]![0]();
    expect(fake.apply).toHaveBeenCalledWith(scope.organizationId, eventReference, false, {
      accountId: scope.accountId, livemode: scope.livemode,
    });
    expect(rows.size).toBe(0);
  });

  it("si al conciliar aún falta la orden, conserva el evento para el trabajador", async () => {
    await send();
    fake.apply.mockRejectedValueOnce(new Error("La orden todavía no existe"));
    const row = rows.values().next().value!;
    await fake.after.mock.calls[0]![0]();
    expect(row.status).toBe("pending");
    expect(row.lastError).toContain("Aviso de Stripe pendiente de conciliación");
    expect(row.nextAttemptAt).toBeInstanceOf(Date);
    expect(rows.size).toBe(1);
    expect(await processWebhookEvent(row.id, new Date(Date.now() + 40_000))).toBe("done");
    expect(rows.size).toBe(0);
  });

  it("si no puede guardar el aviso, devuelve 500 para que Stripe vuelva a enviarlo", async () => {
    fake.system.mockImplementationOnce(() => { throw new Error("base no disponible"); });
    expect((await send()).status).toBe(500);
    expect(fake.after).not.toHaveBeenCalled();
    expect(whereReceipt).not.toHaveBeenCalled();
  });

  it("dos entregas pendientes del mismo evento no generan dos conciliaciones", async () => {
    expect((await send()).status).toBe(200);
    expect((await send({ ...event, data: { object: { ...event.data.object, irrelevant: true } } })).status).toBe(200);
    expect(rows.size).toBe(1);
    expect(fake.after).toHaveBeenCalledTimes(1);
    const ref = stripeWebhookReference({ ...scope, accountId: "acct_distinta" }, event);
    if (!ref.ok || !ref.payload) throw new Error("falta referencia");
    expect(await enqueueWebhookEvent("stripe", ref.payload)).toBeTruthy();
    expect(rows.size).toBe(2);
  });

  it("conserva la referencia UUID de un pedido SPEI sin conservar otros campos", () => {
    const reference = stripeWebhookReference(scope, {
      id: "evt_spei",
      type: "payment_intent.succeeded",
      livemode: false,
      data: { object: {
        id: "pi_spei",
        customer: "cus_local",
        metadata: { dashfort_order: "7893b637-cec4-43c1-8b9c-29b9b09eb162" },
        description: "no se guarda",
      } },
    });
    expect(reference).toEqual({ ok: true, payload: { ...scope, event: {
      id: "evt_spei",
      type: "payment_intent.succeeded",
      data: { object: {
        id: "pi_spei",
        customer: "cus_local",
        metadata: { dashfort_order: "7893b637-cec4-43c1-8b9c-29b9b09eb162" },
      } },
    } } });
  });

  it("un aviso de otro modo no se guarda; un tipo no utilizado no crea trabajo", async () => {
    expect((await send({ ...event, livemode: true })).status).toBe(400);
    expect((await send({ ...event, type: "charge.updated" })).status).toBe(200);
    expect(rows.size).toBe(0);
    expect(fake.after).not.toHaveBeenCalled();
  });
});
