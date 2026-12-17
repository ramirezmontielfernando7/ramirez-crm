import { randomUUID, randomBytes, createHash } from "node:crypto";
import { eq, inArray, isNull, or, lt, sql } from "drizzle-orm";
import { getDb, schema, withTenant } from "@/lib/db";
import { scoped, scopedContacts, type Access } from "@/lib/db/tenant";
import { getOrgCredentials, sealForStorage, openFromStorage } from "@/server/credentials";
import { contactLabel } from "@/lib/phone-search";
import { getEnv } from "@/lib/env";
import type { Bank, Ledger } from "@/lib/spei";
import { stripeCall } from "./stripe-api";
import { chargeEvidence, stripeDate, type ChargeBalance } from "./payment-evidence";
import { mayPersistSpeiStatus } from "./checkout-policy";
const { speiProfile: p, speiOrder: o, speiEntry: e, speiAudit: a } = schema;
type Scope = { organizationId: string; accountId: string; livemode: boolean };
type Account = Scope & { key: string };
type Profile = typeof p.$inferSelect;
export class SpeiError extends Error {}
function check(ok: unknown, message = "Stripe devolvió datos incompatibles. Revisa la cuenta y el modo."): asserts ok {
  if (!ok) throw new SpeiError(message);
}
function scope(x: Scope) {
  return { organizationId: x.organizationId, accountId: x.accountId, livemode: x.livemode };
}
function where(t: typeof p | typeof o | typeof e, x: Scope) {
  return scoped(t.organizationId, x.organizationId, eq(t.accountId, x.accountId), eq(t.livemode, x.livemode));
}
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export async function account(organizationId: string): Promise<Account> {
  const c = await getOrgCredentials(organizationId, "stripe", { requireUsable: true });
  check(c.ok && c.value.accountId, "El administrador debe conectar Stripe para el negocio.");
  const { accountId, livemode, secretKey: key } = c.value;
  check(
    (accountId && key.startsWith(livemode ? "sk_live_" : "sk_test_")) ||
      (accountId && key.startsWith(livemode ? "rk_live_" : "rk_test_")),
  );
  return { organizationId, accountId, livemode, key };
}
function audit(x: Scope, contactId: string, actor: string, action: string, resource: string) {
  return getDb()
    .insert(a)
    .values({ ...scope(x), contactId, id: randomUUID(), actor, action, resource });
}
export async function customer(x: Account, contactId: string, name: string, creator: string) {
  const db = getDb();
  const filter = scoped(p.organizationId, x.organizationId, where(p, x), eq(p.contactId, contactId));
  await db
    .insert(p)
    .values({ ...scope(x), contactId, id: randomUUID(), creator, enabled: false })
    .onConflictDoNothing();
  const [row] = await db.select().from(p).where(filter);
  check(row);
  if (row.customerId) return row;
  check(
    Date.now() - row.createdAt.getTime() < 23 * 3600000,
    "Alta pendiente de verificación en Stripe. Revisa el cliente antes de repetirla.",
  );
  const c = await stripeCall<{ id: string; livemode: boolean }>(
    x.key,
    "POST",
    "/v1/customers",
    { name, metadata: { organization_id: x.organizationId, contact_id: contactId, dashfort_profile: row.id } },
    "customer-" + row.id,
  );
  check(/^cus_[a-zA-Z0-9_]+$/.test(c.id) && c.livemode === x.livemode);
  const [result] = await db
    .update(p)
    .set({ customerId: c.id })
    .where(scoped(p.organizationId, x.organizationId, filter, or(isNull(p.customerId), eq(p.customerId, c.id))))
    .returning();
  check(result);
  return result;
}
type Funding = {
  currency: string;
  livemode: boolean;
  bank_transfer: {
    type: string;
    financial_addresses: { type: string; spei?: { clabe: string; bank_name?: string; account_holder_name?: string } }[];
  };
};
export async function funding(x: Account, row: Profile): Promise<Bank> {
  check(row.customerId);
  const f = await stripeCall<Funding>(
    x.key,
    "POST",
    "/v1/customers/" + row.customerId + "/funding_instructions",
    { funding_type: "bank_transfer", currency: "mxn", bank_transfer: { type: "mx_bank_transfer" } },
    "fund-" + row.id,
  );
  const s = f.bank_transfer?.financial_addresses?.find((v) => v.type === "spei")?.spei;
  check(
    f.livemode === x.livemode &&
      f.currency === "mxn" &&
      f.bank_transfer.type === "mx_bank_transfer" &&
      s &&
      /^\d{18}$/.test(s.clabe),
    "Stripe no entregó una CLABE SPEI válida para México.",
  );
  return {
    live: x.livemode,
    clabe: s.clabe,
    bank: s.bank_name || "Sin dato de Stripe",
    beneficiary: s.account_holder_name || undefined,
  };
}
export async function instructions(
  x: Account,
  ct: { id: string; name: string | null; phone: string | null },
  actor: string,
) {
  const name = contactLabel(ct);
  const row = await customer(x, ct.id, name, actor);
  const bank = await funding(x, row);
  const token = x.organizationId + "~" + randomBytes(20).toString("hex");
  const sealed = sealForStorage(token);
  const stored = await withTenant(x.organizationId, async (db) => {
    const [made] = await db
      .update(p)
      .set({
        tokenHash: digest(token),
        tokenCipher: sealed.cipher,
        tokenIv: sealed.iv,
        tokenTag: sealed.tag,
        keyVersion: sealed.keyVersion,
        enabled: true,
      })
      .where(scoped(p.organizationId, x.organizationId, where(p, x), eq(p.id, row.id), eq(p.enabled, false)))
      .returning();
    if (made) await audit(x, ct.id, actor, "issued", row.id);
    return (
      made ??
      (
        await db
          .select()
          .from(p)
          .where(scoped(p.organizationId, x.organizationId, where(p, x), eq(p.id, row.id)))
      )[0]
    );
  });
  check(stored?.tokenCipher);
  check(stored.tokenIv && stored.tokenTag);
  const opened = openFromStorage(stored.tokenCipher, stored.tokenIv, stored.tokenTag, stored.keyVersion);
  check(opened.ok && digest(opened.value) === stored.tokenHash);
  return {
    ...bank,
    name,
    contactId: ct.id,
    phone: ct.phone,
    url: getEnv().APP_BASE_URL.replace(/\/$/, "") + "/spei/" + opened.value,
  };
}
export async function publicBank(x: Account, token: string) {
  const [row] = await getDb()
    .select()
    .from(p)
    .where(
      scoped(p.organizationId, x.organizationId, where(p, x), eq(p.tokenHash, digest(token)), eq(p.enabled, true)),
    );
  return row ? funding(x, row) : null;
}
export async function revoke(x: Account, contactId: string, actor: string) {
  await withTenant(x.organizationId, async (db) => {
    const [row] = await db
      .update(p)
      .set({ enabled: false, tokenCipher: null, tokenIv: null, tokenTag: null, tokenHash: null })
      .where(scoped(p.organizationId, x.organizationId, where(p, x), eq(p.contactId, contactId), eq(p.enabled, true)))
      .returning();
    if (row) await audit(x, contactId, actor, "revoked", row.id);
  });
}
export type Intent = {
  id: string;
  customer: string;
  currency: string;
  livemode: boolean;
  amount: number;
  amount_received: number;
  status: string;
  metadata?: Record<string, string>;
  next_action?: { display_bank_transfer_instructions?: { amount_remaining?: number } };
  latest_charge?: {
    balance_transaction?: ChargeBalance;
    payment_method_details?: { type?: string };
  };
};
export async function intent(x: Account, id: string) {
  check(/^pi_[a-zA-Z0-9_]+$/.test(id));
  const pi = await stripeCall<Intent>(x.key, "GET", "/v1/payment_intents/" + id, {
    expand: ["latest_charge.balance_transaction"],
  });
  check(pi.id === id && pi.livemode === x.livemode);
  return pi;
}
export function verifiedStatus(pi: Intent, expected: { amount: number; customer: string; order: string }) {
  check(
    pi.customer === expected.customer &&
      pi.currency === "mxn" &&
      pi.amount === expected.amount &&
      pi.metadata?.dashfort_order === expected.order,
  );
  if (pi.status === "succeeded") {
    check(pi.amount_received === expected.amount);
    return "paid";
  }
  if (pi.status === "canceled") return "canceled";
  if (pi.status === "requires_payment_method") return "failed";
  const remaining = pi.next_action?.display_bank_transfer_instructions?.amount_remaining;
  if (remaining != null) check(Number.isSafeInteger(remaining) && remaining >= 0 && remaining <= pi.amount);
  return remaining != null && remaining > 0 && remaining < pi.amount ? "partial" : "awaiting";
}
async function updateOrder(x: Account, profile: Profile, original: typeof o.$inferSelect, id: string, confirmedAt?: Date) {
  const filter = scoped(o.organizationId, x.organizationId, where(o, x), eq(o.id, original.id));
  check(profile.customerId);
  const customerId = profile.customerId;
  for (let n = 0; n < 4; n++) {
    const [order] = await getDb().select().from(o).where(filter).limit(1);
    check(order && (!order.intentId || order.intentId === id), "La orden ya tiene un intento distinto.");
    // Primero snapshot local, luego Stripe. Ante conflicto se repite AMBAS lecturas.
    const pi = await intent(x, id);
    const status = verifiedStatus(pi, { amount: order.amount, customer: customerId, order: order.id });
    if (!mayPersistSpeiStatus(order.status, status)) return;
    const evidence = status === "paid" ? chargeEvidence(order.amount, pi.latest_charge?.balance_transaction, confirmedAt) : null;
    const remaining = status === "paid" ? 0 : status === "partial"
      ? (pi.next_action?.display_bank_transfer_instructions?.amount_remaining ?? order.amount) : order.amount;
    const changed = await withTenant(x.organizationId, async (db) => {
      const [result] = await db.update(o).set({
        intentId: id, remaining, status, updatedAt: new Date(),
        paidAt: order.paidAt ?? evidence?.paidAt ?? null,
        fee: evidence?.fee ?? order.fee,
        net: evidence?.net ?? order.net,
        availableAt: evidence?.availableAt ?? order.availableAt,
        revision: sql`${o.revision} + 1`,
      }).where(scoped(o.organizationId, x.organizationId, filter, eq(o.revision, order.revision),
        or(isNull(o.intentId), eq(o.intentId, id))))
        .returning({ id: o.id });
      if (result && status !== order.status) await audit(x, profile.contactId, "stripe", status, id);
      return !!result;
    });
    if (changed) return;
  }
  throw new SpeiError("La orden sigue pendiente de verificación. Reintenta la conciliación.");
}
type Cash = {
  id: string;
  customer: string;
  currency: string;
  livemode: boolean;
  type: string;
  created: number;
  net_amount: number;
  applied_to_payment?: { payment_intent: string };
  unapplied_from_payment?: { payment_intent: string };
};
export async function syncCash(x: Account, customerId: string, eventIntent?: string, confirmedAt?: Date) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(p)
    .where(scoped(p.organizationId, x.organizationId, where(p, x), eq(p.customerId, customerId)));
  if (!row) return false;
  const started = new Date();
  const path = "/v1/customers/" + customerId;
  let cursor: string | undefined;
  do {
    const page: { data: Cash[]; has_more: boolean } = await stripeCall(
      x.key,
      "GET",
      path + "/cash_balance_transactions",
      { limit: 100, starting_after: cursor },
    );
    for (const t of page.data) {
      check(t.customer === customerId && t.livemode === x.livemode && Number.isSafeInteger(t.net_amount) && t.id);
      if (t.currency !== "mxn") continue;
      const transactionAt = stripeDate(t.created);
      check(transactionAt && (t.type !== "funded" || t.net_amount > 0));
      await db
        .insert(e)
        .values({
          ...scope(x),
          id: randomUUID(),
          contactId: row.contactId,
          sourceId: t.id,
          kind: t.type,
          amount: t.net_amount,
          transactionAt,
          intentId: t.applied_to_payment?.payment_intent ?? t.unapplied_from_payment?.payment_intent ?? null,
        })
        .onConflictDoNothing();
    }
    const next = page.data.at(-1)?.id;
    check(!page.has_more || (next && next !== cursor));
    cursor = page.has_more ? next : undefined;
  } while (cursor);
  const balance = await stripeCall<{ customer: string; livemode: boolean; available: Record<string, number> | null }>(
    x.key,
    "GET",
    path + "/cash_balance",
  );
  check(
    balance.customer === customerId &&
      balance.livemode === x.livemode &&
      Number.isSafeInteger(balance.available?.mxn ?? 0),
  );
  await db
    .update(p)
    .set({ balance: balance.available?.mxn ?? 0, syncedAt: started })
    .where(
      scoped(
        p.organizationId,
        x.organizationId,
        where(p, x),
        eq(p.id, row.id),
        or(isNull(p.syncedAt), lt(p.syncedAt, started)),
      ),
    );
  const orders = await db
    .select()
    .from(o)
    .where(scoped(o.organizationId, x.organizationId, where(o, x), eq(o.contactId, row.contactId)));
  for (const order of orders) {
    if (eventIntent && !order.intentId && order.status === "creating") {
      const candidate = await intent(x, eventIntent);
      if (candidate.metadata?.dashfort_order === order.id) await updateOrder(x, row, order, eventIntent, confirmedAt);
    }
    if (
      order.intentId &&
      (!eventIntent || eventIntent === order.intentId) &&
      order.status !== "canceled" &&
      (order.status !== "paid" || order.net === null || !order.paidAt)
    )
      await updateOrder(x, row, order, order.intentId, confirmedAt);
  }
  return true;
}
// La referencia identifica una venta autorizada por el negocio. Crear el PI antes
// del depósito permite que Stripe concilie también los abonos posteriores.
export async function authorize(x: Account, contactId: string, actor: string, reference: string, amount: number) {
  check(
    Number.isSafeInteger(amount) && amount >= 1000 && amount <= 99999999,
    "El cargo debe estar entre $10 y $999,999.99 MXN.",
  );
  const db = getDb();
  const [profile] = await db
    .select()
    .from(p)
    .where(scoped(p.organizationId, x.organizationId, where(p, x), eq(p.contactId, contactId)));
  check(profile?.customerId, "Genera primero la CLABE.");
  const customerId = profile.customerId;
  const order = await withTenant(x.organizationId, async (tx) => {
    const [created] = await tx
      .insert(o)
      .values({ ...scope(x), id: randomUUID(), contactId, actor, reference, amount, status: "creating" })
      .onConflictDoNothing()
      .returning();
    if (created) {
      await audit(x, contactId, actor, "authorized", created.id);
      return created;
    }
    const [prior] = await tx
      .select()
      .from(o)
      .where(scoped(o.organizationId, x.organizationId, where(o, x), eq(o.reference, reference)));
    check(
      prior && prior.contactId === contactId && prior.amount === amount,
      "Referencia ya usada para otra operación.",
    );
    return prior;
  });
  let id = order.intentId;
  if (!id) {
    check(
      Date.now() - order.createdAt.getTime() < 23 * 3600000,
      "Revisa la referencia en Stripe antes de volver a intentar.",
    );
    const created = await stripeCall<{ id: string }>(
      x.key,
      "POST",
      "/v1/payment_intents",
      {
        customer: customerId,
        amount,
        currency: "mxn",
        payment_method_types: ["customer_balance"],
        payment_method_data: { type: "customer_balance" },
        payment_method_options: {
          customer_balance: { funding_type: "bank_transfer", bank_transfer: { type: "mx_bank_transfer" } },
        },
        confirm: true,
        metadata: { dashfort_order: order.id, organization_id: x.organizationId },
      },
      "order-" + order.id,
    );
    id = created.id;
  }
  await updateOrder(x, profile, order, id);
  await syncCash(x, customerId, id);
}
export async function ledger(x: Account, access: Access, contactId?: string,
  filters: { page?: number; contact?: string; search?: string; from?: string; to?: string; method?: string; state?: string } = {},
): Promise<Ledger> {
  const db = getDb();
  const c = schema.paymentCheckout, l = schema.paymentLink, ct = schema.contact;
  const sub = schema.paymentSubscription;
  const scopeProfile = scopedContacts(p.organizationId, access, p.contactId, where(p, x),
    contactId ? eq(p.contactId, contactId) : undefined);
  const scopeSub = scopedContacts(sub.organizationId, access, l.contactId,
    eq(sub.stripeAccount, x.accountId), eq(sub.stripeLive, x.livemode),
    inArray(sub.status, ["active", "trialing", "past_due"]),
    contactId ? eq(l.contactId, contactId) : undefined);
  const target = contactId || filters.contact;
  const scopeCheckout = scopedContacts(c.organizationId, access, l.contactId,
    target ? eq(l.contactId, target) : undefined,
    or(
      scoped(c.organizationId, x.organizationId, eq(c.stripeAccount, x.accountId), eq(c.stripeLive, x.livemode),
        eq(l.organizationId, x.organizationId), eq(l.stripeAccount, x.accountId), eq(l.stripeLive, x.livemode)),
      scoped(c.organizationId, x.organizationId, isNull(c.stripeAccount), isNull(c.stripeLive),
        eq(l.organizationId, x.organizationId), isNull(l.stripeAccount), isNull(l.stripeLive)),
    ));
  const scopeEntry = scopedContacts(e.organizationId, access, e.contactId, where(e, x),
    target ? eq(e.contactId, target) : undefined);
  const scopeOrder = scopedContacts(o.organizationId, access, o.contactId, where(o, x),
    target ? eq(o.contactId, target) : undefined);
  const label = sql`coalesce(nullif(trim(${ct.name}), ''), ${ct.phone}, 'Sin contacto')`;
  const size = 50;
  const offset = (filters.page ?? 0) * size;
  // Una única sentencia: si se confirma un abono durante la lectura, tanto el
  // saldo como los movimientos deben reflejar el mismo instante.
  // Las ventas fijas ya pagadas
  // dejan de estar pendientes incluso cuando el filtro oculta su confirmación.
  type ProfileRow = Ledger["profiles"][number] & { phone: string | null };
  const [result] = await db.execute<Omit<Ledger, "profiles"> & { profiles: ProfileRow[] }>(sql`
    with movements(id,kind,amount,at,intent,"contactId",name,reference,status,method,
                   fee,net,remaining,"availableAt","fixedSaleId",legacy,dated) as (
      select ${c.stripeSessionId}, 'checkout', ${c.amountCents},
        coalesce(${c.paidAt}, ${c.createdAt}) at time zone 'UTC', ${c.intentId},
        coalesce(${l.contactId}, ''), ${label}, ${l.concept}, ${c.status}, coalesce(${c.method},'unknown'),
        ${c.fee}, ${c.net}, null::integer, null::timestamptz,
        case when ${l.kind}='one_time' then ${l.id} end, ${c.stripeAccount} is null, ${c.paidAt} is not null
      from ${c} join ${l} on ${l.id}=${c.linkId}
      left join ${ct} on ${ct.id}=${l.contactId} and ${ct.organizationId}=${x.organizationId}
      where ${scopeCheckout}
      union all
      select ${e.sourceId}, ${e.kind}, ${e.amount}, ${e.transactionAt} at time zone 'UTC',
        ${e.intentId}, ${e.contactId}, ${label}, null,null,null,null,null,null,null,null,false,true
      from ${e} join ${ct} on ${ct.id}=${e.contactId} and ${ct.organizationId}=${x.organizationId}
      where ${scopeEntry}
      union all
      select ${o.id}, 'order', ${o.amount}, coalesce(${o.paidAt},${o.createdAt} at time zone 'UTC'),
        ${o.intentId}, ${o.contactId}, ${label}, ${o.reference}, ${o.status}, null, ${o.fee}, ${o.net},
        ${o.remaining}, ${o.availableAt} at time zone 'UTC', null,false,${o.paidAt} is not null
      from ${o} join ${ct} on ${ct.id}=${o.contactId} and ${ct.organizationId}=${x.organizationId}
      where ${scopeOrder}
    ), cleared as (
      select "fixedSaleId", count(*) n from movements
      where not legacy and status='paid' and "fixedSaleId" is not null group by 1
    ), filtered as (
      select * from movements where true
      ${filters.state ? sql`and coalesce(status,kind)=${filters.state}` : sql``}
      ${filters.method ? sql`and coalesce(method,'customer_balance')=${filters.method}` : sql``}
      ${filters.search ? sql`and strpos(lower(name),lower(${filters.search}))>0` : sql``}
      ${filters.from ? sql`and at >= ${filters.from}::timestamptz` : sql``}
      ${filters.to ? sql`and at < ${filters.to}::timestamptz` : sql``}
      ${filters.from || filters.to ? sql`and (status is distinct from 'paid' or dated)` : sql``}
    ), pending as (
      select max(coalesce(remaining,amount)) amount from filtered f
      where not legacy and status in ('awaiting','open','partial')
        and not exists(select 1 from cleared s where s."fixedSaleId"=f."fixedSaleId")
      group by "fixedSaleId", case when "fixedSaleId" is null then kind end,
        case when "fixedSaleId" is null then id end
    ), page as (
      select * from filtered order by at desc, kind, id limit ${size} offset ${offset}
    )
    select json_build_object(
      'count', count(*), 'size', ${size}::int,
      'paid', coalesce(sum(amount) filter(where not legacy and status='paid' and dated),0),
      'undated', count(*) filter(where not legacy and status='paid' and not dated),
      'received', coalesce(sum(amount) filter(where kind='funded'),0),
      'pending', coalesce((select sum(amount) from pending),0),
      'failed', count(*) filter(where not legacy and status='failed'),
      'duplicates', (select count(*) from cleared where n>1),
      'deposits', (select coalesce(sum(amount),0) from movements where kind='funded'),
      'last', (select json_build_object('at',at,'amount',amount) from movements where kind='funded' order by at desc,id limit 1)
    ) report, coalesce((select json_agg(page order by at desc, kind, id) from page),'[]') movements,
    (select count(*)::int from ${sub} left join ${l} on ${l.id} = ${sub.linkId}
      where ${scopeSub}) as "activeSubs",
    (select coalesce(json_agg(json_build_object(
      'contactId', ${p.contactId}, 'name', ${ct.name}, 'phone', ${ct.phone},
      'customer', ${p.customerId}, 'enabled', ${p.enabled}, 'balance', ${p.balance},
      'syncedAt', ${p.syncedAt} at time zone 'UTC'
    )), '[]') from ${p} join ${ct} on ${ct.id} = ${p.contactId} and ${ct.organizationId} = ${p.organizationId}
      where ${scopeProfile} and nullif(${p.customerId}, '') is not null) profiles
    from filtered
  `);
  if (!result) throw new Error("No se pudo calcular el resumen de pagos");
  return {
    ...result,
    profiles: result.profiles.map(({ name, phone, ...row }) => ({
      ...row,
      name: contactLabel({ name, phone }),
      syncedAt: row.syncedAt ? new Date(row.syncedAt).toISOString() : null,
    })),
  };
}

// Solo aplica el saldo del mismo Customer a una venta ya autorizada.
export async function applyBalance(x: Account, contactId: string, actor: string, reference: string) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(p)
    .where(scoped(p.organizationId, x.organizationId, where(p, x), eq(p.contactId, contactId)));
  check(row?.customerId);
  const [order] = await db
    .select()
    .from(o)
    .where(
      scoped(o.organizationId, x.organizationId, where(o, x), eq(o.contactId, contactId), eq(o.reference, reference)),
    );
  check(order?.intentId, "Venta sin verificar.");
  const pi = await intent(x, order.intentId);
  const status = verifiedStatus(pi, { amount: order.amount, customer: row.customerId, order: order.id });
  if (status === "paid") return syncCash(x, row.customerId, pi.id);
  const due = pi.next_action?.display_bank_transfer_instructions?.amount_remaining;
  check(pi.status === "requires_action" && due && due > 0, "Actualiza el saldo y revisa el estado de la venta.");
  const b = await stripeCall<{
    customer: string;
    livemode: boolean;
    available?: { mxn?: number };
    settings: { reconciliation_mode: string };
  }>(x.key, "GET", "/v1/customers/" + row.customerId + "/cash_balance");
  check(b.customer === row.customerId && b.livemode === x.livemode);
  check(
    b.settings.reconciliation_mode === "manual",
    "Stripe administra automáticamente este saldo. Revisa la conciliación en Stripe.",
  );
  const amount = Math.min(due, b.available?.mxn ?? 0);
  check(Number.isSafeInteger(amount) && amount > 0, "No hay saldo aplicable.");
  await audit(x, contactId, actor, "apply_requested", pi.id);
  await stripeCall(
    x.key,
    "POST",
    "/v1/payment_intents/" + pi.id + "/apply_customer_balance",
    { amount, currency: "mxn" },
    "apply-" + order.id + "-" + due + "-" + amount,
  );
  await syncCash(x, row.customerId, pi.id);
}

// Un payout automático puede agrupar cobros de varios contactos. No devolvemos
// su importe ni datos de terceros. Solo confirmamos la pertenencia del cargo.
export async function settlement(x: Account, contactId: string, reference: string, payout?: string) {
  const db = getDb();
  const [order] = await db
    .select()
    .from(o)
    .where(
      scoped(
        o.organizationId,
        x.organizationId,
        where(o, x),
        eq(o.contactId, contactId),
        eq(o.reference, reference),
        eq(o.status, "paid"),
      ),
    );
  const [profile] = await db
    .select()
    .from(p)
    .where(scoped(p.organizationId, x.organizationId, where(p, x), eq(p.contactId, contactId)));
  check(order?.intentId && profile?.customerId, "Venta no disponible.");
  const pi = await intent(x, order.intentId);
  check(verifiedStatus(pi, { amount: order.amount, customer: profile.customerId, order: order.id }) === "paid");
  const bt = pi.latest_charge?.balance_transaction;
  check(bt?.currency === "mxn" && bt.id, "Stripe aún no publicó el movimiento de saldo.");
  const info = {
    transaction: bt.id,
    available: bt.status === "available",
    availableAt: new Date(bt.available_on * 1000).toISOString(),
  };
  if (!payout) return info;
  check(/^po_[a-zA-Z0-9_]+$/.test(payout));
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const list: { data: { id: string }[]; has_more: boolean } = await stripeCall(
      x.key,
      "GET",
      "/v1/balance_transactions",
      { payout, limit: 100, starting_after: cursor },
    );
    if (list.data.some((t) => t.id === bt.id)) {
      const result = await stripeCall<{
        id: string;
        livemode: boolean;
        automatic: boolean;
        status: string;
        currency: string;
        arrival_date: number;
      }>(x.key, "GET", "/v1/payouts/" + payout);
      check(result.id === payout && result.livemode === x.livemode && result.automatic && result.currency === "mxn");
      return {
        ...info,
        payout,
        paid: result.status === "paid",
        status: result.status,
        arrival: new Date(result.arrival_date * 1000).toISOString(),
      };
    }
    if (!list.has_more) break;
    cursor = list.data.at(-1)?.id;
    check(cursor);
  }
  throw new SpeiError(
    "No se pudo confirmar este cargo en la transferencia automática. Consulta el desglose en Stripe.",
  );
}
