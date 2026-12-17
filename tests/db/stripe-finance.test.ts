import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { runWithOrganization } from "@/lib/request-context";
import { ledger, syncCash } from "@/server/payments/spei";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

vi.mock("@/lib/env", async (importOriginal) => {
  const env = await importOriginal<typeof import("@/lib/env")>();
  return { ...env, getEnv: () => ({ ...env.getEnv(), STRIPE_API_BASE_URL: "http://127.0.0.1:3458" }) };
});

const scope = { accountId: "acct_pruebas", livemode: false, organizationId: "" };
const account = () => ({ ...scope, key: "solo-prueba" });
const customer = "cus_pruebas";
const contactId = newId("contact");
const orderId = "pedido_" + contactId;
const createdAt = new Date("2026-12-31T17:00:00Z");
const paidAt = new Date("2027-01-02T05:00:00Z");
const availableAt = new Date("2027-01-03T05:00:00Z");
const seconds = (d: Date) => d.valueOf() / 1000;
const within = <T>(fn: () => Promise<T>) => runWithOrganization(scope.organizationId, fn);

describe("conciliación financiera sin llamadas de red", () => {
  beforeAll(async () => {
    scope.organizationId = (await crearOrganizacion("Pagos ficticios")).id;
    await within(async () => {
      await getDb().insert(schema.contact).values({
        id: contactId, organizationId: scope.organizationId, waIdentity: contactId, name: "Contacto ficticio",
      });
      await getDb().insert(schema.speiProfile).values({
        ...scope, id: "perfil_" + contactId, customerId: customer, contactId, creator: "local", enabled: false,
      });
      await getDb().insert(schema.speiOrder).values({
        ...scope, id: orderId, amount: 2000, createdAt, contactId, reference: "VENTA", actor: "local",
        status: "partial", intentId: "pi_local", remaining: 100,
      });
    });
  });

  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => { if (scope.organizationId) await borrarOrganizaciones([scope.organizationId]); });

  it("ordena el 31 de diciembre, cobra el 2 de enero y conserva la fecha ante reintentos simultáneos", async () => {
    const deposits = [100, 1000, 10000, 100000].map((net_amount) => ({
      customer, id: "ccsbtxn_" + net_amount, currency: "mxn", livemode: false,
      type: "funded", net_amount, created: seconds(paidAt),
    }));
    vi.stubGlobal("fetch", async (url: string) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith("/cash_balance_transactions")) return Response.json({ data: deposits, has_more: false });
      if (pathname.endsWith("/cash_balance")) return Response.json({ customer, livemode: false, available: { mxn: 109100 } });
      if (pathname.endsWith("/pi_local")) return Response.json({
        id: "pi_local", customer, currency: "mxn", amount: 2000, amount_received: 2000, status: "succeeded",
        livemode: false, metadata: { dashfort_order: orderId },
        latest_charge: { balance_transaction: {
          currency: "mxn", fee: 54, net: 1946, created: seconds(paidAt), available_on: seconds(availableAt),
        } },
      });
      throw new Error("Solo respuestas simuladas");
    });
    await within(async () => {
      await Promise.all([syncCash(account(), customer), syncCash(account(), customer)]);
      await syncCash(account(), customer, "pi_local", availableAt);
      const order = schema.speiOrder;
      const [row] = await getDb().select({
        createdAt: order.createdAt, paidAt: order.paidAt, availableAt: order.availableAt, status: order.status,
        local: sql<string>`to_char(${order.paidAt} at time zone 'America/Cancun', 'YYYY-MM-DD HH24:MI')`,
      }).from(order).where(eq(order.id, orderId));
      expect(row).toEqual({ createdAt, paidAt, availableAt, status: "paid", local: "2027-01-02 00:00" });
      const entries = await getDb().select().from(schema.speiEntry);
      expect(entries).toHaveLength(4);
      expect(entries.reduce((sum, row) => sum + row.amount, 0)).toBe(111100);
      const access = { organizationId: scope.organizationId, userId: "owner", seesAll: true };
      const january = await ledger(account(), access, contactId, { from: "2027-01-01T00:00:00Z" });
      expect(january.report).toMatchObject({ paid: 2000, received: 111100, count: 5, pending: 0 });
      const december = await ledger(account(), access, contactId, { to: "2027-01-01T00:00:00Z" });
      expect(december.report.paid).toBe(0);
      expect((await ledger(account(), { ...access, seesAll: false })).movements).toHaveLength(0);
      const changes = await getDb().select().from(schema.speiAudit).where(eq(schema.speiAudit.action, "paid"));
      expect(changes).toHaveLength(1);
      expect(await syncCash({ ...account(), accountId: "otra" }, customer)).toBe(false);
      expect(await syncCash({ ...account(), livemode: true }, customer)).toBe(false);
    });
  });

  it("pagina movimientos con fechas iguales sin duplicar el saldo", async () => {
    await within(async () => {
      const size = process.env.LARGE_LEDGER === "1" ? 100000 : 101;
      await getDb().execute(sql`
        insert into spei_entry (id, organization_id, account_id, livemode, contact_id, source_id, kind, amount, transaction_at)
        select ${contactId}::text || n, ${scope.organizationId}, ${scope.accountId}, false, ${contactId},
          'src_' || n, 'funded', 100, timestamp '2028-01-02 12:00'
        from generate_series(1, ${size}::int) n
      `);
      const access = { organizationId: scope.organizationId, userId: "owner", seesAll: true };
      const read = (page: number) => ledger(account(), access, contactId, {
        page, state: "funded", from: "2028-01-01T00:00:00Z", search: "ficticio",
      });
      const start = performance.now();
      const first = await read(0);
      const single = performance.now() - start;
      const [next, last] = await Promise.all([read(1), read(Math.ceil(size / 50) - 1)]);
      if (size > 101) process.stdout.write(JSON.stringify({ size, single, concurrent: performance.now() - start - single, rss: process.memoryUsage().rss }) + "\n");
      expect(first.report).toMatchObject({ count: size, received: size * 100, paid: 0 });
      expect(new Set([...first.movements, ...next.movements].map(m => m.id)).size).toBe(100);
      expect(last.movements.length).toBe(size % 50 || 50);
    });
  });

  it("lee el saldo y los depósitos del mismo instante mientras se confirman abonos", async () => {
    await within(async () => {
      const id = newId("contact");
      const access = { organizationId: scope.organizationId, userId: "owner", seesAll: true };
      const db = getDb();
      await db.insert(schema.contact).values({ id, organizationId: scope.organizationId, waIdentity: id, name: "Abonos de prueba" });
      await db.insert(schema.speiProfile).values({
        ...scope, id, customerId: "cus_" + id, contactId: id, creator: "local", enabled: false, balance: 0,
      });
      const read = () => ledger(account(), access, id);
      const write = async () => {
        for (let n = 1; n <= 24; n++) {
          // En esta cuenta solo hay abonos. El movimiento y el saldo se confirman juntos.
          await db.execute(sql`
            with deposit as (
              insert into spei_entry (id, organization_id, account_id, livemode, contact_id, source_id, kind, amount, transaction_at)
              values (${id + n}, ${scope.organizationId}, ${scope.accountId}, false, ${id}, ${id + n}, 'funded', 100, now())
              returning amount
            )
            update spei_profile set balance = balance + (select amount from deposit)
            where organization_id = ${scope.organizationId} and id = ${id}
          `);
        }
      };
      const observe = async () => {
        const samples = [];
        for (let i = 0; i < 12; i++) samples.push(await read());
        return samples;
      };
      const [, samples] = await Promise.all([write(), observe()]);
      const final = await read();
      expect(final.report.received).toBe(2400);
      for (const sample of [...samples, final]) {
        expect(sample.profiles).toHaveLength(1);
        expect(sample.profiles[0]?.balance).toBe(sample.report.received);
        expect(sample.movements.length * 100).toBe(sample.report.received);
      }
      expect((await ledger(account(), { ...access, seesAll: false }, id)).profiles).toEqual([]);
    });
  });
});
