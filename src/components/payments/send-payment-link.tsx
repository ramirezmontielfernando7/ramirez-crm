"use client";

import { Transfers } from "./spei";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Clock, CreditCard, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fetchJson, jsonInit } from "@/lib/fetch-json";
import { formatMoneyCents, parseMoneyToCents } from "@/lib/money";
import type { PaymentChatLinkDto, PaymentKind } from "@/lib/payments";
import { PaymentFields } from "@/components/payments/payments-client";
import { useViewer } from "@/components/viewer-context";

/**
 * 051 — «Enviar enlace de pago» en el panel de Detalles del chat: se escribe el
 * monto y el concepto, se crea el link y sale al chat como un mensaje más.
 * Solo aparece si el negocio tiene el complemento de Pagos.
 */
export function SendPaymentLink({
  conversationId,
  onSent,
  onError,
}: {
  conversationId: string;
  onSent: () => void;
  onError: (message: string) => void;
}) {
  const viewer = useViewer();
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState<boolean | null>(null);
  const [concept, setConcept] = useState("");
  const [amount, setAmount] = useState("");
  const [kind, setKind] = useState<PaymentKind>("one_time");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = amount.trim() ? parseMoneyToCents(amount) : null;

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setReady(null);
    setError(null);
    void fetchJson<{ ready: boolean; connected: boolean }>(`/api/conversations/${conversationId}/payment-link`).then((r) => {
      if (!alive) return;
      setReady(r.ok && r.data.ready);
      if (!r.ok) setError(r.error);
      else if (!r.data.ready) setError(r.data.connected
        ? "No se pudieron verificar los avisos de Stripe del negocio. Reintenta o avisa al administrador."
        : "El administrador debe conectar Stripe para el negocio.");
    });
    return () => {
      alive = false;
    };
  }, [open, conversationId]);

  const hasPagos = viewer.hasModule("pagos") && viewer.can("payments.read");
  const [links, setLinks] = useState<PaymentChatLinkDto[]>([]);
  const [syncing, setSyncing] = useState(false);
  const loadLinks = useCallback(
    async (sync: boolean) => {
      if (sync) setSyncing(true);
      const r = await fetchJson<{ links?: PaymentChatLinkDto[] }>(
        `/api/conversations/${conversationId}/payment-link${sync ? "?sync=1" : ""}`,
      );
      if (r.ok && r.data.links) setLinks(r.data.links);
      if (sync) setSyncing(false);
    },
    [conversationId],
  );
  const hasPending = links.some((l) => l.status === "pending" || l.status === "awaiting");
  useEffect(() => {
    if (!hasPagos) return;
    setLinks([]);
    void loadLinks(true);
  }, [hasPagos, loadLinks]);
  // En vivo: mientras haya un link sin pagar se relee de la base cada 6 s, y de Stripe cada 30 s.
  useEffect(() => {
    if (!hasPagos || !hasPending) return;
    let n = 0;
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      n += 1;
      void loadLinks(n % 5 === 0);
    }, 6000);
    return () => clearInterval(t);
  }, [hasPagos, hasPending, loadLinks]);

  if (!hasPagos) return null;

  async function send() {
    if (cents === null) return;
    setBusy(true);
    setError(null);
    const r = await fetchJson(
      `/api/conversations/${conversationId}/payment-link`,
      jsonInit("POST", { concept, amountCents: cents, kind }),
    );
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      if (r.status >= 500) onError(r.error);
      return;
    }
    setOpen(false);
    setConcept("");
    setAmount("");
    setKind("one_time");
    void loadLinks(false);
    onSent();
  }

  return (
    <section className="sec" data-testid="panel-cobro">
      <h3 className="sec-h">Cobro</h3>
      {viewer.can("payments.create") && <Button
        variant="outline"
        size="sm"
        className="w-full"
        onClick={() => setOpen(true)}
        data-testid="panel-enviar-pago"
      >
        <CreditCard className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden /> Enviar enlace de pago
      </Button>}
      {viewer.can("payments.read") && (
        <ChatTransfers key={conversationId} conversation={conversationId} canManage={viewer.can("payments.manage")} />
      )}
      {links.length > 0 && (
        <div className="mt-2 space-y-1.5" data-testid="panel-cobro-links">
          {links.map((l) => (
            <div
              key={l.id}
              className="flex items-center justify-between gap-2 rounded-md border bg-subtle px-2 py-1.5 text-xs"
              data-testid="panel-cobro-link"
              data-status={l.status}
            >
              <span className="min-w-0">
                <span className="block truncate font-medium text-text-1">{l.concept}</span>
                <span className="text-text-3">
                  {formatMoneyCents(l.amountCents, "MXN")}
                  {l.kind === "monthly" ? " al mes" : ""}
                </span>
              </span>
              <span
                className={
                  l.status === "paid"
                    ? "inline-flex shrink-0 items-center gap-1 font-semibold text-success-text"
                    : "inline-flex shrink-0 items-center gap-1 text-text-3"
                }
              >
                {l.status === "paid" ? (
                  <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
                ) : (
                  <Clock className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
                )}
                {l.status === "paid"
                  ? l.kind === "monthly"
                    ? "Suscrito"
                    : "Pagado"
                  : l.status === "awaiting"
                    ? "Esperando pago"
                    : l.status === "inactive"
                      ? "Desactivado"
                      : l.opened
                        ? "Abierto, sin pagar"
                        : "Pendiente"}
              </span>
            </div>
          ))}
          <button
            type="button"
            onClick={() => void loadLinks(true)}
            disabled={syncing}
            className="inline-flex items-center gap-1 text-xs text-text-3 hover:text-foreground"
            data-testid="panel-cobro-actualizar"
          >
            <RefreshCw className={syncing ? "h-3 w-3 animate-spin" : "h-3 w-3"} aria-hidden /> Actualizar
          </button>
        </div>
      )}
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Enviar enlace de pago"
        >
          <div className="w-full max-w-sm rounded-lg border bg-popover p-4 shadow-pop">
            <h3 className="font-semibold">Enviar enlace de pago</h3>
            {ready === null ? (
              <p className="mt-3 text-sm text-text-3">Verificando los cobros del negocio…</p>
            ) : !ready ? (
              <>
                <p className="mt-3 text-sm text-text-2" data-testid="pago-sin-stripe">
                  {error}
                </p>
                <div className="mt-4 flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setOpen(false)}>
                    Cerrar
                  </Button>
                  {viewer.can("payments.manage") && <Link
                    href="/pagos"
                    className="inline-flex h-9 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground"
                  >
                    Ir a Pagos
                  </Link>}
                </div>
              </>
            ) : (
              <>
                <PaymentFields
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
                  <Button variant="ghost" onClick={() => setOpen(false)}>
                    Cancelar
                  </Button>
                  <Button
                    onClick={() => void send()}
                    disabled={busy || cents === null || !concept.trim()}
                    data-testid="pago-enviar"
                  >
                    {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Enviar al chat
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function ChatTransfers({ conversation, canManage }: { conversation: string; canManage: boolean }) {
  const [line, setLine] = useState("");
  return (
    <>
      {line && (
        <p role="status" className="mt-2 text-xs text-brand-ink">
          {line}
        </p>
      )}
      <details className="mt-2">
        <summary className="cursor-pointer rounded-lg border px-3 py-2 text-xs font-medium">
          Transferencia libre y movimientos
        </summary>
        <div className="mt-3">
          <Transfers conversation={conversation} onNotice={setLine} canManage={canManage} />
        </div>
      </details>
    </>
  );
}
