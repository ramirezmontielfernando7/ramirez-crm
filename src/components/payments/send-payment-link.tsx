"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CreditCard, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fetchJson, jsonInit } from "@/lib/fetch-json";
import { parseMoneyToCents } from "@/lib/money";
import type { PaymentKind } from "@/lib/payments";
import { PaymentFields } from "@/components/payments/payments-client";
import { useViewer } from "@/components/viewer-context";

/**
 * 051 — «Enviar link de pago» en el panel de Detalles del chat: se escribe el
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
    void fetchJson<{ ready: boolean }>(`/api/conversations/${conversationId}/payment-link`).then((r) => {
      if (alive) setReady(r.ok ? r.data.ready : false);
    });
    return () => {
      alive = false;
    };
  }, [open, conversationId]);

  if (!viewer.hasModule("pagos")) return null;

  async function send() {
    if (cents === null) return;
    setBusy(true);
    setError(null);
    const r = await fetchJson(`/api/conversations/${conversationId}/payment-link`, jsonInit("POST", { concept, amountCents: cents, kind }));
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
    onSent();
  }

  return (
    <section className="sec" data-testid="panel-cobro">
      <h3 className="sec-h">Cobro</h3>
      <Button variant="outline" size="sm" className="w-full" onClick={() => setOpen(true)} data-testid="panel-enviar-pago">
        <CreditCard className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden /> Enviar link de pago
      </Button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4" role="dialog" aria-modal="true" aria-label="Enviar link de pago">
          <div className="w-full max-w-sm rounded-lg border bg-popover p-4 shadow-pop">
            <h3 className="font-semibold">Enviar link de pago</h3>
            {ready === null ? (
              <p className="mt-3 text-sm text-text-3">Revisando tu cuenta de Stripe…</p>
            ) : !ready ? (
              <>
                <p className="mt-3 text-sm text-text-2" data-testid="pago-sin-stripe">
                  Antes de cobrar hay que conectar tu cuenta de Stripe en la sección Pagos.
                </p>
                <div className="mt-4 flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setOpen(false)}>
                    Cerrar
                  </Button>
                  <Link href="/pagos" className="inline-flex h-9 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground">
                    Ir a Pagos
                  </Link>
                </div>
              </>
            ) : (
              <>
                <PaymentFields concept={concept} setConcept={setConcept} amount={amount} setAmount={setAmount} kind={kind} setKind={setKind} cents={cents} />
                {error && (
                  <p role="alert" className="mt-3 text-sm text-danger-text">
                    {error}
                  </p>
                )}
                <div className="mt-4 flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setOpen(false)}>
                    Cancelar
                  </Button>
                  <Button onClick={() => void send()} disabled={busy || cents === null || !concept.trim()} data-testid="pago-enviar">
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
