"use client";

import { PaymentZone, usePaymentDate } from "./payment-zone";
import { PAYMENT_PAGE_SIZE } from "@/lib/payments-page";
import { navigateTabs } from "@/components/ui/tab-navigation";

import { PaymentPermissions } from "./payment-permissions";
import { useViewer } from "@/components/viewer-context";
import { Transfers, PaymentContactPicker, type Payer } from "./spei";
import { Landmark, Repeat2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, CreditCard, Link2, Loader2, Plus, RefreshCw, Unplug } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { PageShell } from "@/components/ui/page-shell";
import { fetchJson, jsonInit } from "@/lib/fetch-json";
import { formatMoneyCents, parseMoneyToCents } from "@/lib/money";
import {
  CHECKOUT_STATUS_LABEL,
  KIND_LABEL,
  METHOD_LABEL,
  SUBSCRIPTION_STATUS_LABEL,
  isActiveSubscription,
  type CheckoutSync,
  methodsLabel,
  type PaymentCheckoutDto,
  type PaymentKind,
  type PaymentsOverviewDto,
} from "@/lib/payments";
import { DEFAULT_PLAN_CATALOG, isSellable } from "@/lib/plan-catalog";
import { cn } from "@/lib/utils";

type Tab = "ledger" | "links" | "pending" | "paid" | "subs";
const TABS: { key: Tab; label: string }[] = [
  { key: "ledger", label: "Movimientos" },
  { key: "links", label: "Enlaces creados" },
  { key: "pending", label: "Pendientes" },
  { key: "paid", label: "Pagados" },
  { key: "subs", label: "Suscripciones" },
];

function Pager({ page, total, onChange, label }: {
  page: number; total: number; onChange: (n: number) => void; label: string;
}) {
  if (total <= PAYMENT_PAGE_SIZE) return null;
  const last = Math.ceil(total / PAYMENT_PAGE_SIZE) - 1;
  const index = Math.min(last, page);
  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-2 text-sm lg:pr-14">
      <Button size="sm" variant="outline" disabled={!index} onClick={() => onChange(index - 1)}>Anterior</Button>
      <span>Página {index + 1} de {last + 1} · {total} registros</span>
      <Button size="sm" variant="outline" disabled={index >= last} onClick={() => onChange(index + 1)}>Siguiente</Button>
    </nav>
  );
}

const money = (cents: number) => formatMoneyCents(cents, "MXN") ?? "";

export function PaymentsClient({ canManage, canCreate, requireContact = false }: { requireContact?: boolean; canManage: boolean; canCreate: boolean }) {
  const viewer = useViewer();
  const [result, setData] = useState<PaymentsOverviewDto | null>(null);
  const [loaded, setLoaded] = useState("");
  const [page, setPage] = useState(0);
  const [history, setHistory] = useState(0);
  const [zone, setZone] = useState("UTC");
  const [sync, setSync] = useState<CheckoutSync>();
  const [syncError, setSyncError] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("links");
  const query = `?tab=${tab}&page=${page}&history=${history}`;
  const data = loaded === query ? result : null;
  const [creating, setCreating] = useState(false);

  const reading = useRef<AbortController | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshedAt, setRefreshedAt] = useState<Date | null>(null);

  const load = useCallback(async () => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    const r = await fetchJson<PaymentsOverviewDto>("/api/payments" + query, { signal: controller.signal });
    if (controller.signal.aborted) return;
    reading.current = null;
    if (r.ok) {
      setLoaded(query);
      setData(r.data);
      setError(null);
    } else {
      if ([401, 403, 404].includes(r.status)) {
        setData(null);
        setCreating(false);
      }
      setError(r.error);
    }
  }, [query]);
  useEffect(() => {
    void load();
    return () => reading.current?.abort();
  }, [load]);
  useEffect(() => {
    if (refreshing) return;
    const t = setInterval(() => {
      if (!document.hidden && !reading.current) void load();
    }, 10_000);
    return () => clearInterval(t);
  }, [load, refreshing]);

  async function refresh() {
    if (refreshing) return;
    reading.current?.abort();
    reading.current = null;
    setRefreshing(true);
    setRefreshedAt(null);
    setSyncError("");
    const cursor = sync?.next ? "&before=" + encodeURIComponent(sync.next) : "";
    const r = await fetchJson<PaymentsOverviewDto>("/api/payments/refresh" + query + cursor, jsonInit("POST", {}));
    if (r.ok) {
      setSync(r.data.sync);
      setRefreshedAt(new Date());
      setData(r.data);
    } else {
      if ([401, 403, 404].includes(r.status)) {
        setSync(undefined);
        setData(null);
        await load();
      }
      setSyncError(r.error);
    }
    setRefreshing(false);
  }

  const counts = result?.totals;
  const connected = data?.connection.connected && data.connection.status === "connected";
  const ready = connected && data.connection.connected && data.connection.webhook;

  return (
    <PaymentZone.Provider value={zone}>
    <PageShell
      pillar="pipeline"
      variant="fluid"
      actions={
        connected ? (
          <div className="flex items-center gap-2">
            {refreshedAt && sync && !sync.unavailable && (
              <span className="hidden text-xs text-text-3 sm:inline" data-testid="pagos-actualizado">
                Consulta{" "}
                {refreshedAt.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: zone })}
              </span>
            )}
            {canManage && <Button
              size="sm"
              variant="outline"
              onClick={() => void refresh()}
              disabled={refreshing}
              data-testid="pagos-actualizar"
              title="Consultar a Stripe ahora"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} strokeWidth={1.8} aria-hidden />{" "}
              {sync?.next ? "Consultar siguiente lote" : "Actualizar"}
            </Button>}
            {canCreate && ready && (
              <Button size="sm" onClick={() => setCreating(true)} data-testid="pagos-nuevo">
                <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden /> Crear cobro
              </Button>
            )}
          </div>
        ) : null
      }
    >
      {/* Pestañas de estado (Links, Pendientes…): dentro del contenido; el encabezado muestra Embudo · Pagos. */}
      <div className="px-4 pt-3 sm:px-6">
        <div role="tablist" aria-label="Secciones de Pagos" className="flex flex-wrap items-center gap-0.5">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={`payments-tab-${t.key}`}
              aria-controls="payments-panel"
              tabIndex={tab === t.key ? 0 : -1}
              onKeyDown={navigateTabs}
              aria-selected={tab === t.key}
              disabled={refreshing}
              onClick={() => { setTab(t.key); setPage(0); setHistory(0); }}
              data-testid={`pagos-tab-${t.key}`}
              className={cn(
                "shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                tab === t.key ? "bg-brand-tint text-brand-text" : "text-text-2 hover:bg-accent hover:text-foreground",
              )}
            >
              {t.label}
              {counts && t.key !== "ledger" && <span className="ml-1.5 text-text-3">{counts[t.key]}</span>}
            </button>
          ))}
        </div>
      </div>
      {/* La barra móvil flota sobre los últimos 78 px. Mantener los controles
          de paginación dentro del área útil incluso con el indicador de inicio. */}
      <div role="tabpanel" id="payments-panel" aria-labelledby={`payments-tab-${tab}`} tabIndex={0} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 max-lg:mb-[calc(78px+env(safe-area-inset-bottom))] sm:p-6">
        {error && (
          <p role="alert" className="rounded-md border border-danger-soft bg-danger-tint p-3 text-sm text-danger-text">
            {error}
          </p>
        )}
        {!data && !error && <p className="text-sm text-text-3">Cargando…</p>}
        {data && <ConnectionCard connection={data.connection} canManage={canManage} onChanged={load} />}
        <label className="flex flex-wrap items-center gap-2 text-xs text-text-2">
          Zona horaria de pagos
          <select className="rounded-md border bg-card p-2" value={zone} onChange={(e) => setZone(e.target.value)}>
            {["UTC", "America/Cancun", "America/Mexico_City", "America/Tijuana", "America/Hermosillo"].map((z) =>
              <option key={z} value={z}>{z}</option>)}
          </select>
        </label>
        {syncError && <p role="alert" className="text-sm text-danger-text">{syncError}</p>}
        {canManage && connected && sync && !syncError && (
          <p role="status" className="text-sm">
            {sync.unavailable ? "Stripe no está disponible para la consulta." :
              `Último lote · Consultas correctas: ${sync.checked}. Fallidas: ${sync.failed}. ` +
              (sync.next ? "Quedan más cobros por consultar. " : "") +
              "La consulta no confirma la conciliación completa."}
          </p>
        )}
        {data && viewer.can("users.manage") && <PaymentPermissions />}
        {data &&
          tab === "ledger" &&
          (connected ? (
            <Transfers refreshAt={refreshedAt?.getTime()} canManage={canManage} />
          ) : (
            <p>Conecta Stripe para consultar movimientos.</p>
          ))}
        {data && tab === "links" && (
          <>
            <LinksTab data={data} onChanged={load} connected={canCreate && !!ready} onNew={() => setCreating(true)} />
            {(data.legacyLinks?.length ?? 0) > 0 && (
              <details open={history > 0 || undefined} className="rounded-lg border p-4 text-sm">
                <summary className="cursor-pointer font-medium">Enlaces históricos · Solo consulta</summary>
                <p className="my-2 text-xs text-text-3">
                  No se pudo verificar la cuenta de Stripe o el modo de estos enlaces. No se pueden reactivar ni usar para cobrar.
                  Si necesitas cobrar una venta anterior, verifica que siga pendiente antes de generar un enlace nuevo.
                </p>
                <ul className="divide-y">
                  {data.legacyLinks.map((row) => (
                    <li key={row.id} className="flex flex-wrap justify-between gap-2 py-2">
                      <span>{row.concept}</span>
                      <span>{formatMoneyCents(row.amountCents, row.currency)}</span>
                    </li>
                  ))}
                </ul>
                <Pager page={history} total={data.totals.history} label="Páginas de enlaces históricos" onChange={setHistory} />
              </details>
            )}
          </>
        )}
        {data && tab === "pending" && (
          <CheckoutsTable
            rows={data.checkouts}
            empty="No hay cobros pendientes. Aquí aparecen los que abrió el cliente y aún no paga, o los que esperan un OXXO o una transferencia."
          />
        )}
        {data && tab === "paid" && <CheckoutsTable rows={data.checkouts} paid empty="Todavía no hay pagos recibidos." />}
        {data && tab === "subs" && <SubscriptionsTab data={data} />}
        {data && tab !== "ledger" && !refreshing && (
          <Pager page={page} total={data.totals[tab]} label="Páginas de pagos" onChange={setPage} />
        )}
      </div>
      {creating && (
        <NewLinkDialog
          requireContact={requireContact}
          onCancel={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            setTab("links");
            setPage(0);
            setHistory(0);
            if (tab === "links" && page === 0 && history === 0) void load();
          }}
        />
      )}
    </PageShell>
    </PaymentZone.Provider>
  );
}

function ConnectionCard({
  connection,
  canManage,
  onChanged,
}: {
  connection: PaymentsOverviewDto["connection"];
  canManage: boolean;
  onChanged: () => Promise<void>;
}) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    const r = await fetchJson("/api/payments/connection", jsonInit("PUT", { secretKey: key }));
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setKey("");
    setEditing(false);
    await onChanged();
  }
  async function disconnect() {
    if (busy || !window.confirm("¿Desconectar Stripe de este negocio? Se quitará la llave guardada y se interrumpirán los nuevos cobros desde Dashfort. Esto no cancela suscripciones en Stripe.")) return;
    setError(null);
    setBusy(true);
    const r = await fetchJson("/api/payments/connection", { method: "DELETE" });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    await onChanged();
  }

  if (connection.connected && !editing) {
    return (
      <section
        className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-lg border bg-surface p-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
        data-testid="pagos-conexion"
      >
        <span
          className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-tint text-brand-text"
          aria-hidden
        >
          <CreditCard className="h-4 w-4" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
            Stripe {connection.accountName ? `· ${connection.accountName}` : ""}
            {connection.status === "connected" ? (
              <Badge variant={connection.webhook ? "success" : "warning"}>
                {connection.webhook ? "Conectado" : "Llave vinculada · Avisos pendientes"}
              </Badge>
            ) : (
              <Badge variant="destructive">Hay que reconectar</Badge>
            )}
            <Badge variant={connection.livemode ? "secondary" : "warning"}>
              {connection.livemode ? "Cobros reales" : "Modo de prueba"}
            </Badge>
          </p>
          {error && <p role="alert" className="text-sm text-danger-text">{error}</p>}
          {canManage && <p className="text-xs text-text-3">Llave terminada en {connection.last4}.</p>}
          {!connection.webhook && (
            <p className="mt-1 flex items-start gap-1.5 text-xs text-warning-text">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden />
                {canManage
                  ? "Usa «Actualizar» para verificar los avisos de Stripe antes de cobrar. Si sigue pendiente, revisa la llave del negocio."
                  : "No se pudieron verificar los avisos de Stripe del negocio. Reintenta o avisa al administrador."}
            </p>
          )}
          {connection.webhook && (
            <p className="mt-1 text-xs text-text-3">
              {connection.webhookState === "receiving"
                ? "Avisos configurados · Se recibió una firma válida"
                : "Avisos configurados · Aún no hay una entrega firmada registrada"}
            </p>
          )}
        </div>
        {canManage && (
          <div className="col-span-2 flex flex-wrap justify-end gap-2 sm:col-span-1">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => { setError(null); setEditing(true); }}>
              Cambiar llave
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void disconnect()} disabled={busy}>
              <Unplug className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden /> Desconectar
            </Button>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="rounded-lg border bg-surface p-4" data-testid="pagos-conectar">
      <h2 className="text-sm font-semibold">Conecta tu cuenta de Stripe</h2>
      {canManage ? (
        <>
          <p className="mt-1 text-[13px] text-text-2">
            En tu panel de Stripe ve a <strong>Desarrolladores → Claves de API</strong> y copia la «Clave secreta»
            (empieza con <code>sk_</code>). Pégala aquí: se guarda cifrada y nunca se vuelve a mostrar completa. Con
            ella tus clientes podrán pagar con tarjeta, OXXO o transferencia, y las suscripciones mensuales con tarjeta.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Input
              aria-label="Clave secreta de Stripe"
              type="password"
              autoComplete="off"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="sk_live_… o sk_test_…"
              className="max-w-sm"
              data-testid="pagos-llave"
            />
            <Button
              onClick={() => void save()}
              disabled={busy || key.trim().length < 10}
              data-testid="pagos-guardar-llave"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Conectar
            </Button>
            {editing && (
              <Button variant="ghost" onClick={() => { setKey(""); setError(null); setEditing(false); }}>
                Cancelar
              </Button>
            )}
          </div>
          {error && (
            <p role="alert" className="mt-2 text-sm text-danger-text">
              {error}
            </p>
          )}
        </>
      ) : (
        <p className="mt-1 text-[13px] text-text-2">
          Pídele al Propietario que conecte la cuenta de Stripe del negocio.
        </p>
      )}
    </section>
  );
}

function LinksTab({
  data,
  onChanged,
  connected,
  onNew,
}: {
  data: PaymentsOverviewDto;
  onChanged: () => Promise<void>;
  connected: boolean;
  onNew: () => void;
}) {
  const when = usePaymentDate();
  const viewer = useViewer();
  const [copied, setCopied] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  async function copy(id: string, url: string) {
    setActionError("");
    try {
      await navigator.clipboard.writeText(url);
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? null : c)), 1800);
    } catch {
      setActionError("No se pudo copiar el enlace. Revisa el permiso del portapapeles.");
    }
  }
  async function toggle(id: string, active: boolean) {
    setActionError("");
    const changed = await fetchJson(`/api/payments/links/${id}`, jsonInit("PATCH", { active }));
    if (!changed.ok) {
      setActionError(changed.error);
      return;
    }
    await onChanged();
  }
  if (data.links.length === 0) {
    return (
      <EmptyState
        icon={Link2}
        title={data.legacyLinks?.length ? "No hay enlaces de la conexión actual" : "Aún no has creado enlaces de pago"}
        description="Crea un enlace de pago aquí o desde los detalles de una conversación."
        action={
          connected ? (
            <Button size="sm" onClick={onNew}>
              Crear el primero
            </Button>
          ) : undefined
        }
        testId="pagos-links-vacio"
      />
    );
  }
  return (
    <div className="overflow-x-auto rounded-lg border bg-surface">
      {actionError && <p role="alert" className="p-2 text-danger-text">{actionError}</p>}
      <table className="payment-table w-full min-w-[720px] text-left text-[13px]" data-testid="pagos-links">
        <thead className="border-b text-xs text-text-3">
          <tr>
            <th className="px-3 py-2 font-medium">Concepto</th>
            <th className="px-3 py-2 font-medium">Monto</th>
            <th className="px-3 py-2 font-medium">Cliente</th>
            <th className="px-3 py-2 font-medium">Abierto</th>
            <th className="px-3 py-2 font-medium">Pagado</th>
            <th className="px-3 py-2 font-medium">Creado</th>
            <th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody>
          {data.links.map((l) => (
            <tr key={l.id} className={cn("border-b last:border-0", !l.active && "opacity-60")}>
              <td className="px-3 py-2"><span aria-hidden="true" className="payment-field">Concepto</span>
                <p className="font-medium">{l.concept}</p>
                <p className="text-xs text-text-3">
                  {KIND_LABEL[l.kind]} · {methodsLabel(l.kind, l.amountCents)}
                </p>
              </td>
              <td className="px-3 py-2 tabular-nums"><span aria-hidden="true" className="payment-field">Monto</span>
                {money(l.amountCents)}
                {l.kind === "monthly" ? " /mes" : ""}
              </td>
              <td className="px-3 py-2"><span aria-hidden="true" className="payment-field">Cliente</span>{l.contactName ?? <span className="text-text-3">Sin cliente</span>}</td>
              <td className="px-3 py-2 tabular-nums"><span aria-hidden="true" className="payment-field">Aperturas</span>{l.opens}</td>
              <td className="px-3 py-2 tabular-nums"><span aria-hidden="true" className="payment-field">Pagos</span>{l.paid}</td>
              <td className="px-3 py-2 text-text-3"><span aria-hidden="true" className="payment-field">Creado</span>{when(l.createdAt)}</td>
              <td className="px-3 py-2"><span aria-hidden="true" className="payment-field">Acciones</span>
                <div className="flex items-center justify-end gap-1">
                  {l.url && <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void copy(l.id, l.url)}
                    aria-label={`Copiar enlace de ${l.concept}`}
                  >
                    {copied === l.id ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-success-text" aria-hidden />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden />
                    )}
                    {copied === l.id ? "Copiado" : "Copiar"}
                  </Button>}
                  {viewer.can("payments.manage") && <Button size="sm" variant="ghost" onClick={() => void toggle(l.id, !l.active)}>
                    {l.active ? "Apagar" : "Encender"}
                  </Button>}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function statusBadge(status: PaymentCheckoutDto["status"]) {
  const variant =
    status === "paid"
      ? "success"
      : status === "failed"
        ? "destructive"
        : status === "expired"
          ? "secondary"
          : "warning";
  return <Badge variant={variant}>{CHECKOUT_STATUS_LABEL[status]}</Badge>;
}

function CheckoutsTable({ rows, empty, paid = false }: { rows: PaymentCheckoutDto[]; empty: string; paid?: boolean }) {
  const when = usePaymentDate();
  if (rows.length === 0) return <EmptyState icon={CreditCard} title={empty} compact testId="pagos-vacio" />;
  return (
    <div className="overflow-x-auto rounded-lg border bg-surface">
      <table
        className="payment-table w-full min-w-[640px] text-left text-[13px]"
        data-testid={paid ? "pagos-pagados" : "pagos-pendientes"}
      >
        <thead className="border-b text-xs text-text-3">
          <tr>
            <th className="px-3 py-2 font-medium">Concepto</th>
            <th className="px-3 py-2 font-medium">Monto</th>
            <th className="px-3 py-2 font-medium">Cliente</th>
            <th className="px-3 py-2 font-medium">Forma de pago</th>
            <th className="px-3 py-2 font-medium">Estado</th>
            <th className="px-3 py-2 font-medium">{paid ? "Pagado" : "Abierto"}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id} className="border-b last:border-0">
              <td className="px-3 py-2 font-medium"><span aria-hidden="true" className="payment-field">Concepto</span>{c.concept}</td>
              <td className="px-3 py-2 tabular-nums"><span aria-hidden="true" className="payment-field">Monto</span>{money(c.amountCents)}</td>
              <td className="px-3 py-2"><span aria-hidden="true" className="payment-field">Cliente</span>
                {c.contactName ?? <span className="text-text-3">{c.customerEmail ?? "Sin cliente"}</span>}
              </td>
              <td className="px-3 py-2"><span aria-hidden="true" className="payment-field">Método</span>
                {c.method ? (METHOD_LABEL[c.method] ?? c.method) : <span className="text-text-3">Aún no elige</span>}
              </td>
              <td className="px-3 py-2"><span aria-hidden="true" className="payment-field">Estado</span>{statusBadge(c.status)}</td>
              <td className="px-3 py-2 text-text-3"><span aria-hidden="true" className="payment-field">{paid ? "Pagado" : "Abierto"}</span>{when(paid ? c.paidAt : c.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SubscriptionsTab({ data }: { data: PaymentsOverviewDto }) {
  const when = usePaymentDate();
  if (data.subscriptions.length === 0) {
    return (
      <EmptyState
        icon={CreditCard}
        title="Aún no hay suscripciones"
        description="Crea un enlace de cobro mensual. La suscripción aparecerá aquí cuando el cliente complete el primer pago con tarjeta."
        compact
        testId="pagos-subs-vacio"
      />
    );
  }
  return (
    <div className="overflow-x-auto rounded-lg border bg-surface">
      <table className="payment-table w-full min-w-[640px] text-left text-[13px]" data-testid="pagos-suscripciones">
        <thead className="border-b text-xs text-text-3">
          <tr>
            <th className="px-3 py-2 font-medium">Concepto</th>
            <th className="px-3 py-2 font-medium">Cuota</th>
            <th className="px-3 py-2 font-medium">Cliente</th>
            <th className="px-3 py-2 font-medium">Estado</th>
            <th className="px-3 py-2 font-medium">Próximo cobro</th>
          </tr>
        </thead>
        <tbody>
          {data.subscriptions.map((s) => (
            <tr key={s.id} className="border-b last:border-0">
              <td className="px-3 py-2 font-medium"><span aria-hidden="true" className="payment-field">Concepto</span>{s.concept ?? "—"}</td>
              <td className="px-3 py-2 tabular-nums"><span aria-hidden="true" className="payment-field">Cuota</span>{money(s.amountCents)} /mes</td>
              <td className="px-3 py-2"><span aria-hidden="true" className="payment-field">Cliente</span>
                {s.contactName ?? <span className="text-text-3">{s.customerEmail ?? "—"}</span>}
              </td>
              <td className="px-3 py-2"><span aria-hidden="true" className="payment-field">Estado</span>
                <Badge
                  variant={
                    isActiveSubscription(s.status) ? (s.status === "past_due" ? "warning" : "success") : "secondary"
                  }
                >
                  {SUBSCRIPTION_STATUS_LABEL[s.status] ?? s.status}
                </Badge>
              </td>
              <td className="px-3 py-2 text-text-3"><span aria-hidden="true" className="payment-field">Próximo cobro</span>
                {isActiveSubscription(s.status) ? when(s.currentPeriodEnd) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Crear un link desde Pagos: se copia y se manda por donde sea. */
export function NewLinkDialog({ onCancel, onCreated, requireContact = false }: { requireContact?: boolean; onCancel: () => void; onCreated: () => void }) {
  const [concept, setConcept] = useState("");
  const [amount, setAmount] = useState("");
  const [payer, setPayer] = useState<Payer>();
  const [free, setFree] = useState(false);
  const [kind, setKind] = useState<PaymentKind>("one_time");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = amount.trim() ? parseMoneyToCents(amount) : null;
  async function create() {
    if (cents === null) return;
    setBusy(true);
    setError(null);
    const r = await fetchJson("/api/payments/links", jsonInit("POST", { concept, amountCents: cents, kind, contactId: payer?.id }));
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onCreated();
  }
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-3"
      role="dialog"
      aria-modal="true"
      aria-label="Crear cobro"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) onCancel();
      }}
    >
      <div className="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-2xl border bg-popover p-4 shadow-pop sm:p-6">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold">Crear cobro</h3>
          <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
            Cerrar
          </Button>
        </div>
        <div className="mb-5 grid grid-cols-3 gap-2">
          {(
            [
              { key: "one_time", label: "Pago único", icon: CreditCard },
              { key: "monthly", label: "Suscripción mensual", icon: Repeat2 },
              { key: "free", label: "Transferencia libre", icon: Landmark },
            ] as const
          ).map(({ key, label, icon: Icon }) => {
            const active = free ? key === "free" : key === kind;
            return (
              <button
                key={key}
                disabled={busy}
                aria-pressed={active}
                onClick={() => {
                  setError(null);
                  setFree(key === "free");
                  if (key !== "free") setKind(key);
                }}
                className={cn(
                  "flex min-w-0 flex-col gap-2 rounded-xl border p-2 text-left text-xs font-medium sm:p-3 sm:text-sm",
                  active ? "border-primary bg-brand-tint text-brand-ink" : "hover:bg-subtle",
                )}
              >
                <Icon size={20} />
                <span className="break-words">{label}</span>
              </button>
            );
          })}
        </div>
        {free ? (
          <Transfers create />
        ) : requireContact && !payer ? (
          <PaymentContactPicker fixed busy={busy} onSelect={setPayer} />
        ) : (
          <>
            {payer && (
              <div className="mb-3 flex items-center justify-between gap-2 text-sm">
                <span>{payer.name} · {payer.phone}</span>
                <Button variant="ghost" disabled={busy} onClick={() => setPayer(undefined)}>Cambiar contacto</Button>
              </div>
            )}
            <PaymentFields
              hideKind
              concept={concept}
              setConcept={setConcept}
              amount={amount}
              setAmount={setAmount}
              kind={kind}
              setKind={setKind}
              cents={cents}
            />
            {error && (
              <p role="alert" className="mt-3 text-sm text-danger-text">
                {error}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="ghost" onClick={onCancel}>
                Cancelar
              </Button>
              <Button
                onClick={() => void create()}
                disabled={busy || cents === null || !concept.trim()}
                data-testid="pagos-crear"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Crear enlace
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Atajos con los precios de los planes (los de demfort.com) y la implementación asistida. */
const QUICK_AMOUNTS: { label: string; concept: string; mxn: number; kind: PaymentKind }[] = [
  ...(["esencial", "pro"] as const)
    .filter((k) => isSellable(k))
    .map((k) => {
      const p = DEFAULT_PLAN_CATALOG[k];
      return {
        label: `${p.name} $${p.priceMonthlyMxn.toLocaleString("es-MX")}/mes`,
        concept: `Dashfort ${p.name}`,
        mxn: p.priceMonthlyMxn,
        kind: "monthly" as const,
      };
    }),
  { label: "Implementación $1,500", concept: "Implementación asistida de Dashfort", mxn: 1500, kind: "one_time" },
];

export function PaymentFields({
  hideKind = false,
  concept,
  setConcept,
  amount,
  setAmount,
  kind,
  setKind,
  cents,
}: {
  hideKind?: boolean;
  concept: string;
  setConcept: (v: string) => void;
  amount: string;
  setAmount: (v: string) => void;
  kind: PaymentKind;
  setKind: (v: PaymentKind) => void;
  cents: number | null;
}) {
  const invalid = amount.trim().length > 0 && cents === null;
  return (
    <>
      <p className="mt-3 text-xs font-medium">Monto rápido</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5" data-testid="pago-rapidos">
        {QUICK_AMOUNTS.map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => {
              setConcept(q.concept);
              setAmount(String(q.mxn));
              setKind(q.kind);
            }}
            className="rounded-full border px-2.5 py-1 text-xs font-medium text-text-2 transition-colors hover:border-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {q.label}
          </button>
        ))}
      </div>
      <label className="mt-3 block text-xs font-medium" htmlFor="pago-concepto">
        Concepto
      </label>
      <Input
        id="pago-concepto"
        value={concept}
        maxLength={120}
        autoFocus
        onChange={(e) => setConcept(e.target.value)}
        placeholder="Plan Esencial · diciembre"
        className="mt-1"
      />
      <label className="mt-3 block text-xs font-medium" htmlFor="pago-monto">
        Monto (MXN)
      </label>
      <Input
        id="pago-monto"
        value={amount}
        inputMode="decimal"
        onChange={(e) => setAmount(e.target.value)}
        placeholder="999.00"
        className="mt-1"
      />
      {invalid ? (
        <p className="mt-1 text-xs text-danger-text">No reconozco ese número. Escríbelo como 999 o 1,999.00</p>
      ) : cents !== null ? (
        <p className="mt-1 text-xs text-text-3">
          Se cobrará {money(cents)}
          {kind === "monthly" ? " cada mes" : ""}.
        </p>
      ) : null}
      <fieldset className="mt-3">
        {!hideKind && (
          <>
            <legend className="text-xs font-medium">Tipo de cobro</legend>
            <div className="mt-1.5 inline-flex rounded-md bg-muted p-[3px]">
              {(["one_time", "monthly"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                  className={cn(
                    "rounded-[7px] px-3 py-1 text-[13px] font-medium transition-colors",
                    kind === k ? "bg-card text-foreground shadow-sm" : "text-text-2 hover:text-foreground",
                  )}
                >
                  {KIND_LABEL[k]}
                </button>
              ))}
            </div>
          </>
        )}
        <p className="mt-1.5 text-xs text-text-3">
          {kind === "monthly"
            ? "Se cobra solo cada mes, únicamente con tarjeta."
            : "Tu cliente podrá pagar con tarjeta, OXXO (hasta $10,000) o transferencia."}
        </p>
      </fieldset>
    </>
  );
}
