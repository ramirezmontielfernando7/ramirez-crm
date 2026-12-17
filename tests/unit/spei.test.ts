import { afterEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import * as db from "@/lib/db";
import { bankText, totals } from "@/lib/spei";
import {
  instructions,
  authorize,
  publicBank,
  revoke,
  syncCash,
  applyBalance,
  settlement,
  verifiedStatus,
} from "@/server/payments/spei";
import { applyStripeEvent } from "@/server/payments/store";
import * as credentials from "@/server/credentials";
vi.mock("@/lib/env", () => ({
  getEnv: () => ({
    APP_BASE_URL: "http://localhost",
    STRIPE_API_BASE_URL: "http://localhost",
    ENCRYPTION_KEY: Buffer.alloc(32, 2).toString("base64"),
    ENCRYPTION_KEY_VERSION: 1,
  }),
}));
const x = { organizationId: "org_1234567890", livemode: false, key: "sk_test_local", accountId: "acct_local" };
const pi = {
  id: "pi_local",
  customer: "cus_local",
  livemode: false,
  amount: 2000,
  currency: "mxn",
  amount_received: 2000,
  status: "succeeded",
  metadata: { dashfort_order: "a" },
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("valida pedido, importe, moneda y cliente antes de marcar pagado", () => {
  const sale = { customer: "cus_local", amount: 2000, order: "a" };
  expect(verifiedStatus(pi, sale)).toBe("paid");
  for (const diff of [
    { amount_received: 1 },
    { customer: "cus_other" },
    { currency: "usd" },
    { metadata: {} },
    { amount: 1 },
  ])
    expect(() => verifiedStatus({ ...pi, ...diff }, sale)).toThrow();
  expect(verifiedStatus({ ...pi, status: "processing" }, sale)).toBe("awaiting");
});
it("excluye históricos inciertos y separa ingresos de cargos y saldo pendiente", () => {
  const m = { at: "", id: "", intent: null, contactId: "", name: "", amount: 2000 };
  expect(
    totals([
      { ...m, kind: "funded" },
      { ...m, kind: "order", status: "paid" },
      { ...m, kind: "applied_to_payment", amount: -2000 },
      { ...m, kind: "checkout", legacy: true, status: "paid" },
      { ...m, kind: "order", status: "partial", remaining: 500 },
    ]),
  ).toEqual({ received: 2000, paid: 2000, pending: 500, failed: 0 });
  expect(bankText({ clabe: "0".repeat(18), live: false, bank: "Local" })).not.toContain("Beneficiario");
});
it.skipIf(!process.env.SPEI_PGLITE)(
  "migración, alta, revocación, eventos, conciliación y RLS en PostgreSQL embebido",
  async () => {
    const { drizzle } = await import("drizzle-orm/pglite");
    const { PGlite } = await import(/* @vite-ignore */ process.env.SPEI_PGLITE!);
    const pg = new PGlite();
    try {
      await pg.exec(`create table organization(id text primary key);create table contact(id text primary key,organization_id text,unique(organization_id,id));
 create table stripe_credentials(id text primary key);
 create table payment_link(id text primary key,organization_id text,token text,kind text,concept text,amount_cents integer,currency text,contact_id text,conversation_id text,created_by text,active boolean,opens integer,created_at timestamp,updated_at timestamp);
 create table payment_checkout(id text,organization_id text,link_id text,stripe_session_id text,stripe_url text,status text,method text,amount_cents integer,currency text,customer_email text,expires_at timestamp,paid_at timestamp,created_at timestamp,updated_at timestamp);
 create table payment_subscription(id text,organization_id text,link_id text,stripe_subscription_id text,status text,amount_cents integer,currency text,customer_email text,current_period_end timestamp,canceled_at timestamp,created_at timestamp,updated_at timestamp);
 insert into organization values('org_1234567890'),('b');insert into contact values('ct','org_1234567890'),('ct2','b');`);
      await pg.exec(readFileSync("drizzle/0090_spei.sql", "utf8"));
      await pg.exec(readFileSync("drizzle/0091_pagos_stripe_verificados.sql", "utf8"));
      await pg.query(
        "insert into payment_link(id,organization_id,kind,stripe_account,stripe_live,amount_cents) values ('l',$1,'one_time',$2,false,2000),('m',$1,'monthly',$2,false,2000)",
        [x.organizationId, x.accountId],
      );
      const orm = drizzle(pg);
      vi.spyOn(db, "getDb").mockReturnValue(orm as never);
      vi.spyOn(db, "withTenant").mockImplementation(async (_org, fn) => fn(orm as never));
      vi.spyOn(credentials, "getOrgCredentials").mockResolvedValue({
        ok: true,
        value: { ...x, secretKey: x.key },
      } as never);
      const ct = { id: "ct", name: "Prueba", phone: null };
      let balance = 100,
        order = "",
        paid = false,
        offline = false,
        customers = 0,
        created = 0,
        autoOrder = "",
        autoPaid = false,
        applications = 0;
      let deferFirstAutoRead: (() => Promise<void>) | undefined;
      const deposit = (amount: number) => ({
        id: "ccsbtxn_" + amount,
        customer: pi.customer,
        currency: "mxn",
        created: 1770000000,
        net_amount: amount,
        livemode: false,
        type: "funded",
      });
      const deposits = [deposit(100)];
      vi.stubGlobal("fetch", async (url: string, opts: RequestInit) => {
        if (offline) throw Error("sin red");
        const path = new URL(url).pathname;
        const body = new URLSearchParams(String(opts.body));
        const reply = Response.json.bind(Response);
        if (opts.method === "POST") expect(new Headers(opts.headers).get("idempotency-key")).toBeTruthy();
        if (path.startsWith("/v1/checkout/sessions/")) {
          const id = path.split("/").at(-1)!;
          return reply({
            id,
            status: "complete",
            currency: "mxn",
            livemode: false,
            amount_total: 2000,
            mode: id === "cs_sub" ? "subscription" : "payment",
            payment_status: "paid",
            payment_intent: id === "cs_sub" ? null : id.replace("cs_", "pi_"),
            subscription: id === "cs_sub" ? "sub_test" : null,
            metadata: { organization_id: x.organizationId, link_id: id === "cs_sub" ? "m" : "l" },
          });
        }
        if (path === "/v1/subscriptions/sub_test")
          return reply({
            id: "sub_test",
            livemode: false,
            metadata: { link_id: "m", organization_id: x.organizationId },
            status: "active",
            items: { data: [{ price: { unit_amount: 2000 } }] },
          });
        for (const method of ["card", "oxxo", "customer_balance"]) {
          if (path === "/v1/payment_intents/pi_" + method)
            return reply({ ...pi, id: "pi_" + method, latest_charge: { payment_method_details: { type: method } } });
        }
        if (path === "/v1/customers") {
          customers++;
          return reply({ id: "cus_local", livemode: false });
        }
        if (path.endsWith("/funding_instructions")) {
          expect(body.has("amount")).toBe(false);
          expect(body.get("bank_transfer[type]")).toBe("mx_bank_transfer");
          return reply({
            livemode: false,
            currency: "mxn",
            bank_transfer: {
              type: "mx_bank_transfer",
              financial_addresses: [{ type: "spei", spei: { clabe: "0".repeat(18) } }],
            },
          });
        }
        if (path.endsWith("/cash_balance_transactions")) return reply({ data: deposits, has_more: false });
        if (path.endsWith("/cash_balance"))
          return reply({
            customer: pi.customer,
            livemode: false,
            available: { mxn: balance },
            settings: { reconciliation_mode: "manual" },
          });
        if (path === "/v1/balance_transactions")
          return reply({
            has_more: false,
            data: new URL(url).searchParams.get("payout") === "po_ok" ? [{ id: "txn_ok" }] : [],
          });
        if (path === "/v1/payouts/po_ok")
          return reply({
            id: "po_ok",
            currency: "mxn",
            livemode: false,
            automatic: true,
            status: "paid",
            arrival_date: 1770000100,
          });
        if (path === "/v1/payment_intents/pi_auto") {
          const snapshot = autoPaid;
          const pause = deferFirstAutoRead;
          deferFirstAutoRead = undefined;
          if (pause) await pause();
          return reply({
            ...pi,
            id: "pi_auto",
            metadata: { dashfort_order: autoOrder },
            status: snapshot ? "succeeded" : "requires_action",
            amount_received: snapshot ? 2000 : 0,
            next_action: !snapshot && pause ? { display_bank_transfer_instructions: { amount_remaining: 500 } } : undefined,
          });
        }
        if (path === "/v1/payment_intents") {
          if (created) {
            autoOrder = body.get("metadata[dashfort_order]")!;
            return reply({ id: "pi_auto" });
          }
          created++;
          order = body.get("metadata[dashfort_order]")!;
          return reply({ id: pi.id });
        }
        if (path.endsWith("/apply_customer_balance")) {
          applications++;
          expect(body.get("amount")).toBe("1900");
          balance -= 1900;
          paid = true;
          return reply({});
        }
        if (path.endsWith("/pi_local"))
          return reply({
            ...pi,
            metadata: { dashfort_order: order },
            status: paid ? "succeeded" : "requires_action",
            amount_received: paid ? 2000 : 0,
            next_action: { display_bank_transfer_instructions: { amount_remaining: paid ? 0 : 1900 } },
            latest_charge: paid
              ? {
                  balance_transaction: {
                    id: "txn_ok",
                    status: "available",
                    currency: "mxn",
                    fee: 40,
                    net: 1960,
                    available_on: 1770000100,
                  },
                }
              : null,
          });
        throw Error(path);
      });
      const bank = await instructions(x, ct, "user");
      expect(await instructions(x, ct, "user")).toEqual(bank);
      expect([customers, created]).toEqual([1, 0]);
      const token = bank.url.split("/").at(-1)!;
      expect(JSON.stringify((await pg.query("select * from spei_profile")).rows)).not.toContain(token);
      for (const scope of [
        { ...x, livemode: true },
        { ...x, accountId: "other" },
        { ...x, organizationId: "b" },
      ])
        expect(await publicBank(scope, token)).toBeNull();
      expect((await publicBank(x, token))?.clabe).toEqual(bank.clabe);
      await revoke(x, "ct", "user");
      expect(await publicBank(x, token)).toBeNull();
      expect((await instructions(x, ct, "user")).url).not.toBe(bank.url);
      offline = true;
      await expect(syncCash(x, pi.customer)).rejects.toThrow();
      offline = false;
      await expect(authorize(x, "ct", "user", "ABC", 100)).rejects.toThrow();
      await authorize(x, "ct", "user", "ABC", 2000);
      await authorize(x, "ct", "user", "ABC", 2000);
      expect(created).toBe(1);
      await expect(authorize(x, "ct", "user", "ABC", 3000)).rejects.toThrow();
      const event = { id: "evt_1", type: "payment_intent.succeeded", data: { object: pi } };
      await applyStripeEvent(x.organizationId, event);
      expect((await pg.query("select status,remaining from spei_order")).rows).toEqual([
        { status: "partial", remaining: 1900 },
      ]);
      balance = 2400;
      deposits.unshift(deposit(2400));
      await applyBalance(x, "ct", "user", "ABC");
      await applyBalance(x, "ct", "user", "ABC");
      expect(applications).toBe(1);
      const old = { ...event, type: "customer_cash_balance_transaction.created", data: { object: deposits[1]! } };
      await applyStripeEvent(x.organizationId, old);
      await applyStripeEvent(x.organizationId, old);
      expect((await pg.query("select status,net,fee from spei_order")).rows).toEqual([
        { status: "paid", net: 1960, fee: 40 },
      ]);
      expect((await pg.query("select balance::int from spei_profile")).rows).toEqual([{ balance: 500 }]);
      expect((await pg.query("select sum(amount)::int as n from spei_entry")).rows).toEqual([{ n: 2500 }]);
      await expect(settlement(x, "ct", "ABC", "po_other")).rejects.toThrow();
      expect(await settlement(x, "ct", "ABC", "po_ok")).toMatchObject({ available: true, paid: true });
      await authorize(x, "ct", "user", "AUTO", 2000);
      expect((await pg.query("select status from spei_order where reference='AUTO'")).rows).toEqual([
        { status: "awaiting" },
      ]);
      // Una lectura de saldo parcial queda en tránsito mientras llega un pago completo.
      const triggered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      deferFirstAutoRead = () => { triggered.resolve(); return release.promise; };
      const stale = syncCash(x, pi.customer, "pi_auto");
      await triggered.promise;
      try {
        autoPaid = true;
        await applyStripeEvent(x.organizationId, { ...event, data: { object: { ...pi, id: "pi_auto" } } });
      } finally {
        release.resolve();
        await stale;
      }
      expect((await pg.query("select status,remaining from spei_order where reference='AUTO'")).rows).toEqual([
        { status: "paid", remaining: 0 },
      ]);
      expect((await pg.query("select action from spei_audit where resource='pi_auto' and action='paid'")).rows).toHaveLength(1);
      expect(applications).toBe(1);
      for (const method of ["card", "oxxo", "customer_balance", "sub"]) {
        const id = "cs_" + method;
        await pg.query(
          "insert into payment_checkout(id,organization_id,link_id,stripe_session_id,status,amount_cents,stripe_live,stripe_account) values($1,$2,$4,$1,'open',2000,false,$3)",
          [id, x.organizationId, x.accountId, method === "sub" ? "m" : "l"],
        );
        const notice = {
          id: "evt_" + method,
          type: "checkout.session.completed",
          data: { object: { id, payment_status: "unpaid" } },
        };
        await applyStripeEvent(x.organizationId, notice);
        await applyStripeEvent(x.organizationId, { ...notice, type: "checkout.session.expired" });
        expect((await pg.query("select method,status from payment_checkout where id=$1", [id])).rows).toEqual([
          { method: method === "sub" ? "card" : method, status: "paid" },
        ]);
      }
      expect((await pg.query("select status from payment_subscription")).rows).toEqual([{ status: "active" }]);
      await pg.exec(
        "create role test_reader;grant select on spei_profile,spei_entry,spei_audit,spei_order to test_reader;set role test_reader;set app.org_id='b'",
      );
      for (const table of ["spei_profile", "spei_entry", "spei_order", "spei_audit"])
        expect((await pg.query("select * from " + table)).rows).toHaveLength(0);
      await pg.exec("set app.org_id='org_1234567890'");
      expect((await pg.query("select * from spei_entry")).rows).toHaveLength(2);
    } finally {
      await pg.close();
    }
  },
  30000,
);
