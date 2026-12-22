"use client";
import { useViewer } from "@/components/viewer-context";
import { paymentRange } from "@/lib/payments-page";
import { PaymentZone, usePaymentDate } from "./payment-zone";
import { useCallback, useContext, useEffect, useState } from "react";
import { Landmark, Copy, ArrowDownLeft, CheckCircle2, RefreshCw, MessageCircle, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchJson, jsonInit } from "@/lib/fetch-json";
import { formatMoneyCents, parseMoneyToCents } from "@/lib/money";
import { METHOD_LABEL } from "@/lib/payments";
import { bankText, greeting, type Bank, type Instructions, type Movement, type Ledger } from "@/lib/spei";
const money = (n: number) => formatMoneyCents(n, "MXN");
const states: Record<string, string> = {
  funded: "Depósito recibido",
  applied_to_payment: "Saldo aplicado",
  unapplied_from_payment: "Aplicación revertida",
  refunded_from_payment: "Reembolso",
  return_initiated: "Devolución iniciada",
  return_canceled: "Devolución cancelada",
  paid: "Cobrado",
  awaiting: "Por conciliar",
  open: "Abierto",
  failed: "Fallido",
  partial: "Pago parcial",
  creating: "Por verificar",
  canceled: "Cancelado",
  expired: "Vencido",
};
const methods = { ...METHOD_LABEL, unknown: "Por determinar" } as Record<string, string>;
const api = "/api/payments/spei";
export function BankCard({
  bank,
  details,
  received,
  last,
}: {
  bank: Bank;
  details?: Instructions;
  received?: number;
  last?: string;
}) {
  const date = usePaymentDate();
  const [notice, setNotice] = useState(""),
    [edit, setEdit] = useState(false),
    [message, setMessage] = useState(() => details ? `${greeting(bank)}\n\nEnlace SPEI de importe libre\n${details.url}` : greeting(bank));
  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(label + " ✓");
    } catch {
      setNotice("Permite el acceso al portapapeles o selecciona los datos para copiarlos.");
    }
  }
  const number = details?.phone?.replace(/\D/g, "").replace(/^521(\d{10})$/, "52$1") ?? "";
  return (
    <div className="space-y-3">
      <div className="relative isolate overflow-hidden rounded-2xl bg-gradient-to-br from-[#083d43] via-[#07575b] to-[#0b7776] p-5 text-white shadow-sm">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-20 -top-20 -z-10 h-64 w-64 rounded-full border-[34px] border-white/5"
        />
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="flex items-center gap-2 font-semibold">
            <Landmark size={19} />
            {bank.bank}
          </span>
          <span className="rounded-full bg-white/10 px-3 py-1 text-xs">SPEI · MXN</span>
        </div>
        {!bank.live && <p className="mt-3 text-xs font-bold text-amber-100">MODO DE PRUEBA · NO DEPOSITAR</p>}
        <div className="mt-5 text-xs text-white/80">CLABE interbancaria</div>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <span className="select-all font-mono text-lg font-medium tracking-wide sm:text-xl">
            {bank.clabe.match(/.{1,3}/g)?.join(" ")}
          </span>
          <button
            className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-3 py-2 text-xs font-medium hover:bg-white/25"
            onClick={() => void copy(bank.clabe, "CLABE copiada")}
          >
            <Copy size={14} />
            Copiar CLABE
          </button>
        </div>
        {bank.beneficiary && <p className="mt-3 text-sm">Beneficiario · {bank.beneficiary}</p>}
        {details && (
          <>
            <p className="mt-3 flex items-center gap-1.5 text-sm">
              <CheckCircle2 size={15} /> Activa · {details.name}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/20 pt-3 text-xs text-white/80">
              <div>
                Total recibido<div className="mt-1 text-base font-semibold text-white">{money(received ?? 0)}</div>
              </div>
              <div>
                Última transferencia<div className="mt-1 text-sm text-white">{last ? date(last) : "Sin depósitos"}</div>
              </div>
            </div>
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => void copy(bankText(bank), "Datos copiados")}>
          <Copy size={14} />
          Copiar datos bancarios
        </Button>
        {details && (
          <>
            <Button variant="outline" size="sm" onClick={() => void copy(details.url, "Enlace copiado")}>
              <Link2 size={14} />
              Copiar enlace
            </Button>
            <Button size="sm" onClick={() => setEdit(!edit)} aria-expanded={edit}>
              <MessageCircle size={14} />
              Enviar por WhatsApp
            </Button>
          </>
        )}
      </div>
      {details && (
        <a className="block break-all text-sm underline" href={details.url} target="_blank" rel="noreferrer">
          Abrir enlace SPEI de importe libre
        </a>
      )}
      {notice && (
        <p role="status" className="text-xs text-text-2">
          {notice}
        </p>
      )}
      {edit && (
        <div className="space-y-2">
          <label className="block text-sm font-medium">
            Revisa el mensaje
            <textarea
              className="mt-2 w-full rounded-lg border bg-card p-3 text-sm"
              rows={7}
              maxLength={1500}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </label>
          <p className="text-xs text-text-3">Confirma el destinatario y el envío en WhatsApp.</p>
          {message.trim() && (
            <a
              href={"https://wa.me/" + number + "?text=" + encodeURIComponent(message)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
            >
              Abrir WhatsApp {number && "· +" + number}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
function Settlement({ m }: { m: Movement }) {
  const date = usePaymentDate();
  const [payout, setPayout] = useState("");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  async function verify() {
    setBusy(true);
    const r = await fetchJson<{
      transaction: string;
      available: boolean;
      availableAt: string;
      paid?: boolean;
      status?: string;
      arrival?: string;
    }>(
      api,
      jsonInit("POST", {
        action: "settlement",
        contactId: m.contactId,
        reference: m.reference,
        payout: payout.trim() || undefined,
      }),
    );
    setBusy(false);
    if (!r.ok) return setResult(r.error);
    const v = r.data;
    setResult(
      v.transaction +
        " · " +
        (v.available ? "Disponible en Stripe" : "Disponibilidad prevista el " + date(v.availableAt)) +
        " · " +
        (v.paid
          ? "Transferencia al banco pagada según Stripe"
          : v.status
            ? "Transferencia bancaria · " + v.status
            : "Transferencia bancaria sin comprobar"),
    );
  }
  return (
    <div className="space-y-2 pt-2 break-normal">
      <label>
        Transferencia automática al banco (opcional)
        <Input
          placeholder="ID po_… de Stripe"
          value={payout}
          disabled={busy}
          onChange={(e) => {
            setPayout(e.target.value);
            setResult("");
          }}
        />
      </label>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void verify()}>
        {busy ? "Consultando…" : "Verificar disponibilidad y envío"}
      </Button>
      <p role="status" className="break-words">
        {result}
      </p>
    </div>
  );
}
function Movements({ rows, canManage }: { rows: Movement[]; canManage: boolean }) {
  const date = usePaymentDate();
  return (
    <div className="divide-y">
      {!rows.length && <p className="py-4 text-sm text-text-3">No hay movimientos que coincidan con los filtros seleccionados.</p>}
      {rows.map((m) => (
        <details key={m.id} className="py-3 text-sm">
          <summary className="flex cursor-pointer flex-wrap items-center gap-3">
            <span className="rounded-full bg-subtle p-2 text-brand-ink">
              <ArrowDownLeft size={16} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{m.name}</span>
              <span className="text-xs text-text-3">
                {m.status === "paid" && !m.dated ? "Fecha sin verificar" : date(m.at)} · {methods[m.method ?? "customer_balance"]}
              </span>
            </span>
            <span className="text-right font-medium tabular-nums">
              {money(m.amount)}
              <span className="block text-xs text-brand-ink">{states[m.status ?? m.kind] ?? m.kind} ▾</span>
            </span>
          </summary>
          <div className="mt-2 space-y-1 break-all rounded-lg bg-subtle p-3 text-xs">
            {m.reference && <p>{m.reference}</p>}
            <p>ID · {m.id}</p>
            {m.intent && <p>PaymentIntent · {m.intent}</p>}
            <p>Importe · {money(m.amount)}</p>
            <p>
              Comisión · {m.fee == null ? "Sin dato" : money(m.fee)} · Neto ·{" "}
              {m.net == null ? "Sin dato" : money(m.net)}
            </p>
            {m.status === "partial" && m.remaining != null && <p>Faltan {money(m.remaining)}</p>}
            {canManage && m.status === "paid" && m.kind === "order" && <Settlement m={m} />}
            {m.availableAt && <p>Disponibilidad prevista en Stripe · {date(m.availableAt)}</p>}
            {m.legacy && <p>Histórico sin modo verificado</p>}
          </div>
        </details>
      ))}
    </div>
  );
}
export function Transfers({
  refreshAt,
  conversation,
  onNotice,
  canManage = false,
  create = false,
}: {
  refreshAt?: number;
  conversation?: string;
  onNotice?: (line: string) => void;
  canManage?: boolean;
  create?: boolean;
}) {
  const date = usePaymentDate();
  const { can } = useViewer();
  const [data, setData] = useState<Ledger & { contactId?: string }>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState(""),
    [bank, setBank] = useState<Instructions>(),
    [ref, setRef] = useState(""),
    [amount, setAmount] = useState(""),
    [notice, setNotice] = useState(""),
    [state, setState] = useState(""),
    [method, setMethod] = useState(""),
    [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [page, setPage] = useState(0),
    [search, setSearch] = useState("");
  const zone = useContext(PaymentZone);
  const [readError, setReadError] = useState("");
  const [loaded, setLoaded] = useState("");
  const query = JSON.stringify([conversation, selected, page, search, state, method, from, to, zone]);
  const invalidRange = !paymentRange(from, to, zone);
  const current = loaded === query && !invalidRange && !readError;
  const load = useCallback(
    async (signal: AbortSignal) => {
      const params = new URLSearchParams({ page: String(page), search, state, method });
      if (conversation) params.set("conversation", conversation);
      else if (selected) params.set("contact", selected);
      const range = paymentRange(from, to, zone);
      if (!range) return;
      if (range.from) params.set("from", range.from);
      if (range.to) params.set("to", range.to);
      const r = await fetchJson<Ledger & { contactId?: string }>(
        api + "?" + params,
        { signal },
      );
      if (signal.aborted) return;
      if (!r.ok) {
        setReadError(r.error);
        if ([401, 403, 404].includes(r.status)) setData(undefined);
        return;
      }
      setLoaded(query);
      setReadError("");
      setData(r.data);
      if (onNotice) {
        const last = r.data.movements
          .filter((m) => !m.legacy && (m.kind === "funded" || m.status === "paid"))
          .sort((a, b) => b.at.localeCompare(a.at))[0];
        onNotice(
          last
            ? (last.kind === "funded" ? "Depósito recibido" : "Cobro confirmado") +
                " · " +
                money(last.amount) +
                " · " +
                date(last.at)
            : "",
        );
      }
    },
    [conversation, onNotice, selected, page, search, state, method, from, to, query, date, zone],
  );
  const [version, refresh] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!document.hidden) await load(c.signal);
      if (!c.signal.aborted) timer = setTimeout(poll, 20000);
    }
    timer = setTimeout(poll, 150);
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, [load, version, refreshAt]);

  const contactId = data?.contactId || selected;
  const profile = data?.profiles.find((p) => p.contactId === contactId);
  const rows = data?.movements ?? [];
  const duplicateReceipts = data?.report.duplicates ?? 0;
  const lastDeposit = data?.report.last;
  const cents = /^\d+(?:[.,]\d{1,2})?$/.test(amount) ? parseMoneyToCents(amount) : null;
  function select(id: string) {
    setPage(0);
    setSelected(id);
    setBank(undefined);
    setError("");
    setNotice("");
    setRef("");
    setAmount("");
  }
  async function run(action: string, id = contactId, sale?: string) {
    if (
      action === "apply" &&
      !confirm("¿Aplicar el saldo disponible de " + profile?.name + " hasta cubrir la venta " + sale + "?")
    )
      return;
    if (!id || busy) return;
    if (action === "revoke" && !confirm("¿Revocar el enlace público? La CLABE seguirá recibiendo transferencias."))
      return;
    if (
      action === "authorize" &&
      !confirm(
        "¿Autorizas cobrar " +
          money(cents ?? 0) +
          " por " +
          ref +
          " a " +
          profile?.name +
          " con su saldo actual o futuros depósitos? Verifica que esta venta no tenga otro cobro.",
      )
    )
      return;
    setBusy(true);
    setError("");
    setNotice("");
    const r = await fetchJson<Instructions>(
      api,
      jsonInit("POST", {
        action,
        contactId: id,
        ...(action === "apply" ? { confirmed: true, reference: sale } : {}),
        ...(action === "authorize" ? { confirmed: true, reference: ref, amount: cents } : {}),
      }),
    );
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    if (action === "instructions") {
      select(id);
      setBank(r.data);
    }
    if (action === "revoke") {
      setBank(undefined);
      setNotice("Enlace revocado. La CLABE sigue activa.");
    }
    if (action === "authorize") {
      setNotice("Operación registrada. Consulta su estado en movimientos.");
      setAmount("");
      setRef("");
    }
    if (action === "apply") setNotice("Saldo consultado. Verifica el estado de la venta.");
    if (action === "sync") setNotice("Saldo actualizado desde Stripe.");
    refresh((n) => n + 1);
  }
  if (!data)
    return (
      <p role={readError ? "alert" : "status"} className="text-sm">
        {readError || error || "Consultando movimientos…"}
        {readError && <Button variant="outline" onClick={() => refresh((n) => n + 1)}>Reintentar</Button>}
      </p>
    );
  const totalsNow = data.report;
  const balance = data.profiles
    .filter((p) => !contactId || p.contactId === contactId)
    .reduce((n, p) => n + (p.balance ?? 0), 0);
  const compact = !!conversation || create;
  return (
    <section className="min-w-0 space-y-4 text-sm">
      {invalidRange ? <p role="alert">La fecha de inicio debe ser anterior o igual a la fecha final.</p> :
        readError ? <p role="alert" className="text-danger-text">{readError} <Button variant="outline" onClick={() => refresh((n) => n + 1)}>Reintentar</Button></p> :
        !current && <p role="status">Consultando movimientos…</p>}
      {!compact && (
        <>
          {current && <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            {[
              ["Total cobrado", money(totalsNow.paid)],
              ["Cobros pendientes", money(totalsNow.pending)],
              ["Transferencias recibidas", money(totalsNow.received)],
              [
                "Saldo por conciliar",
                data.profiles.some((p) => p.balance !== null && (!contactId || p.contactId === contactId))
                  ? money(balance)
                  : "Sin consulta",
              ],
              ["Suscripciones activas", data.activeSubs],
              ["Pagos fallidos", totalsNow.failed],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border bg-card p-4">
                <p className="text-xs text-text-3">{label}</p>
                <p className="mt-1 break-words text-lg font-semibold tabular-nums">{value}</p>
              </div>
            ))}
          </div>
          {totalsNow.undated > 0 && <p role="status">{totalsNow.undated} cobro(s) sin fecha verificada, excluidos del total cobrado.</p>}
          {duplicateReceipts > 0 && (
            <p role="status" className="text-sm text-warning-text">
              {duplicateReceipts} liga(s) de pago único registran más de un cobro confirmado. Revisa esos movimientos en Stripe.
            </p>
          )}
          </>}
          <p className="text-xs text-text-3">
            Revisa los saldos sin venta antes de autorizar un cobro. Los depósitos y cargos se muestran por separado.
            Los totales excluyen históricos sin cuenta o modo verificados. Saldo y suscripciones son cifras
            actuales. {canManage && <>La disponibilidad en Stripe y los depósitos a tu banco se consultan en{" "}
            <a className="underline" href="https://dashboard.stripe.com/balances" target="_blank" rel="noreferrer">
              Saldos de Stripe
            </a>
            .</>}
          </p>
          <label className="block font-medium">
            Consultar CLABE de un contacto
            <select
              className="mt-1 block w-full rounded-lg border bg-card p-2"
              value={selected}
              disabled={busy}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">Todos los contactos</option>
              {data.profiles.map((p) => (
                <option key={p.contactId} value={p.contactId}>
                  {p.name} · {p.enabled ? "Enlace activo" : "Sin enlace"}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {create && !contactId && (
        <PaymentContactPicker busy={busy} onSelect={(c) => void run("instructions", c.id)} />
      )}
      {busy && <p role="status">Consultando Stripe…</p>}
      {error && (
        <p role="alert" className="text-danger-text">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {current && conversation && lastDeposit && (
        <p role="status" className="rounded-xl bg-brand-tint p-3 text-brand-ink">
          Último depósito · {money(lastDeposit.amount)} · {date(lastDeposit.at)}
        </p>
      )}
      {current && contactId && (
        <div className="space-y-3">
          {create && (
            <button className="text-xs underline" disabled={busy} onClick={() => select("")}>
              Cambiar contacto
            </button>
          )}
          {bank && bank.contactId === contactId ? (
            <BankCard
              key={bank.url}
              bank={bank}
              details={bank}
              received={data.report.deposits}
              last={lastDeposit?.at}
            />
          ) : can("payments.create") && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void run("instructions")}>
              <Landmark size={15} />
              {profile?.enabled ? "Ver CLABE" : "Generar enlace SPEI"}
            </Button>
          )}
          {profile && (
            <>
              <div className="flex flex-wrap items-center gap-3">
                {can("payments.reconcile") && <Button variant="outline" size="sm" disabled={busy} onClick={() => void run("sync")}>
                  <RefreshCw size={14} />
                  Actualizar saldo
                </Button>}
                {canManage && profile.enabled && (
                  <button
                    className="text-xs text-danger-text underline"
                    disabled={busy}
                    onClick={() => void run("revoke")}
                  >
                    Revocar enlace
                  </button>
                )}
              </div>
              <p className="text-xs text-text-3">
                Saldo por conciliar · {profile.balance == null ? "Sin consultar" : money(profile.balance)}{" "}
                {profile.syncedAt && " · " + date(profile.syncedAt)}
              </p>
              {can("payments.reconcile") && (
                <details className="rounded-lg border p-3">
                  <summary className="cursor-pointer font-medium">Conciliar o autorizar una venta</summary>
                  <p className="my-2 text-xs text-text-2">
                    Usa una referencia única por venta. La aplicación del saldo depende del modo de conciliación de Stripe.
                    Verifica el importe pendiente y reutiliza la misma referencia al reintentar.
                  </p>
                  {!!profile.balance &&
                    rows
                      .filter((m) => m.kind === "order" && ["awaiting", "partial"].includes(m.status ?? ""))
                      .map((m) => (
                        <Button
                          key={m.id}
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => void run("apply", contactId, m.reference)}
                        >
                          Aplicar saldo manual · {m.reference}
                        </Button>
                      ))}
                  {can("payments.create") && <div className="flex flex-wrap gap-2">
                    <Input
                      aria-label="Referencia de venta"
                      placeholder="Referencia, ej. PED-123"
                      value={ref}
                      onChange={(ev) => setRef(ev.target.value)}
                    />
                    <Input
                      aria-label="Importe autorizado"
                      inputMode="decimal"
                      placeholder="Monto en MXN"
                      value={amount}
                      onChange={(ev) => setAmount(ev.target.value)}
                    />
                    <Button
                      disabled={
                        busy || !cents || cents < 1000 || cents > 99999999 || !/^[-_a-zA-Z0-9]{3,64}$/.test(ref)
                      }
                      onClick={() => void run("authorize")}
                    >
                      Autorizar cobro
                    </Button>
                  </div>}
                </details>
              )}
            </>
          )}
        </div>
      )}
      {(!create || contactId) && (
        <details open={!compact} className="rounded-xl border bg-card p-4">
          <summary className="cursor-pointer font-semibold">Consultar movimientos{current && ` · ${data.report.count}`}</summary>
          {!compact && (
            <div className="my-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              <Input
                aria-label="Filtrar contacto"
                placeholder="Contacto"
                value={search}
                onChange={(ev) => { setPage(0); setSearch(ev.target.value); }}
              />
              <select
                aria-label="Método"
                className="min-w-0 rounded-lg border bg-card px-2"
                value={method}
                onChange={(ev) => { setPage(0); setMethod(ev.target.value); }}
              >
                <option value="">Todo método</option>
                {["card", "oxxo", "customer_balance", "unknown"].map((k) => (
                  <option value={k} key={k}>
                    {methods[k]}
                  </option>
                ))}
              </select>
              <select
                aria-label="Estado"
                className="min-w-0 rounded-lg border bg-card px-2"
                value={state}
                onChange={(ev) => { setPage(0); setState(ev.target.value); }}
              >
                <option value="">Todo estado</option>
                {Object.entries(states).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
              <Input aria-label="Desde" type="date" value={from} onChange={(ev) => { setPage(0); setFrom(ev.target.value); }} />
              <Input aria-label="Hasta" type="date" value={to} onChange={(ev) => { setPage(0); setTo(ev.target.value); }} />
            </div>
          )}
          {current && <Movements canManage={can("payments.reports")} rows={rows} />}
          {current && (page > 0 || data.report.count > data.report.size) && (
            <nav aria-label="Páginas de movimientos" className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</Button>
              <span>Página {page + 1}</span>
              <Button size="sm" variant="outline" disabled={(page + 1) * data.report.size >= data.report.count}
                onClick={() => setPage(page + 1)}>Siguiente</Button>
            </nav>
          )}
        </details>
      )}
    </section>
  );
}

export type Payer = { id: string; name: string | null; phone: string | null };
export function PaymentContactPicker({ busy, onSelect, fixed = false }: {
  busy: boolean;
  onSelect: (payer: Payer) => void;
  fixed?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [contacts, setContacts] = useState<Payer[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const c = new AbortController();
    const t = setTimeout(async () => {
      const r = await fetchJson<{ contacts: typeof contacts }>(
        "/api/contacts?payments=1&pageSize=10&q=" + encodeURIComponent(query),
        { signal: c.signal },
      );
      if (!c.signal.aborted) {
        if (r.ok) { setContacts(r.data.contacts); setError(r.data.contacts.length ? "" : "Sin contactos disponibles."); }
        else setError(r.error);
      }
    }, 250);
    return () => {
      clearTimeout(t);
      c.abort();
    };
  }, [query]);
  return (
        <div className="space-y-3">
          <label className="block font-medium">
            Contacto
            <Input
              className="mt-2"
              placeholder="Buscar nombre o teléfono"
              value={query}
              onChange={(e) => { setContacts([]); setQuery(e.target.value); }}
            />
          </label>
          <p className="text-xs text-text-3">
            {fixed ? "Selecciona un contacto asignado para crear la liga." : "Elige al pagador para generar o recuperar su CLABE. No se requiere importe."}
          </p>
          {error && <p role="status">{error}</p>}
          {contacts.map((c) => (
            <button
              key={c.id}
              disabled={busy}
              className="flex w-full items-center justify-between gap-2 rounded-lg border p-3 text-left hover:bg-subtle"
              onClick={() => onSelect(c)}
            >
              <span>
                {c.name || c.phone}
                <span className="block text-xs text-text-3">{c.phone}</span>
              </span>
              <span className="text-xs font-semibold text-brand-ink">{fixed ? "Seleccionar" : "Obtener CLABE"}</span>
            </button>
          ))}
        </div>
  );
}
