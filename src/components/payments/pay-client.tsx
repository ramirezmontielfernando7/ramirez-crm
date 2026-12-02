"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fetchJson, jsonInit } from "@/lib/fetch-json";

type State = "ready" | "inactive" | "paid" | "returned";

/**
 * 051 — El botón «Pagar» de la página pública del link. Pide a Dashfort que
 * abra el cobro en Stripe y manda a la persona allí.
 */
export function PayClient({ token, state, methods, monthly }: { token: string; state: State; methods: string; monthly: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (state === "inactive") {
    return <p className="mt-5 text-sm text-text-3">Este link ya no está disponible. Pídele a quien te lo mandó uno nuevo.</p>;
  }
  if (state === "paid") {
    return (
      <p className="mt-5 flex items-center gap-2 text-sm text-text-2">
        <CheckCircle2 className="h-4 w-4 text-success-text" strokeWidth={1.75} aria-hidden /> Este cobro ya fue pagado. ¡Gracias!
      </p>
    );
  }

  async function pay() {
    setBusy(true);
    setError(null);
    const r = await fetchJson<{ url: string }>(`/api/pay/${encodeURIComponent(token)}`, jsonInit("POST", {}));
    if (r.ok && r.data.url) {
      window.location.assign(r.data.url);
      return;
    }
    setError(r.ok ? "No pude abrir el pago." : r.error);
    setBusy(false);
  }

  return (
    <div className="mt-5">
      {state === "returned" && (
        <p role="status" className="mb-3 rounded-md border bg-subtle p-3 text-sm text-text-2" data-testid="pay-returned">
          Si ya terminaste de pagar, no hace falta hacer nada más: el negocio recibirá el aviso. Si pediste una ficha
          de OXXO o una transferencia, el pago se confirma cuando lo hagas.
        </p>
      )}
      <Button className="w-full" size="lg" onClick={() => void pay()} disabled={busy} data-testid="pay-button">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Lock className="h-4 w-4" strokeWidth={1.75} aria-hidden />}
        {state === "returned" ? "Volver a abrir el pago" : monthly ? "Suscribirme con tarjeta" : "Pagar"}
      </Button>
      <p className="mt-3 text-center text-xs text-text-3">Formas de pago: {methods}</p>
      <p className="mt-1 text-center text-xs text-text-3">El pago se hace en Stripe, un sitio seguro.</p>
      {error && (
        <p role="alert" className="mt-3 text-center text-sm text-danger-text">
          {error}
        </p>
      )}
    </div>
  );
}
