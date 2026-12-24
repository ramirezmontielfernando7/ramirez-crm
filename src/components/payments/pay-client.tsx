"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fetchJson, jsonInit } from "@/lib/fetch-json";

type State = "ready" | "inactive" | "paid" | "returned" | "confirmed" | "awaiting";

/**
 * 051 — El botón «Pagar» de la página pública del link. Pide a Dashfort que
 * abra el cobro en Stripe y manda a la persona allí.
 */
export function PayClient({
  token,
  state,
  methods,
  monthly,
}: {
  token: string;
  state: State;
  methods: string;
  monthly: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef<string | null>(null);
  const router = useRouter();

  // Volvió de Stripe y aún no hay confirmación: se vuelve a preguntar unos segundos.
  useEffect(() => {
    if (state !== "returned") return;
    let n = 0;
    const t = setInterval(() => {
      n += 1;
      router.refresh();
      if (n >= 6) clearInterval(t);
    }, 4000);
    return () => clearInterval(t);
  }, [state, router]);

  if (state === "confirmed") {
    return (
      <div
        role="status"
        className="mt-5 rounded-md border border-success-soft bg-success-tint p-3"
        data-testid="pay-confirmed"
      >
        <p className="flex items-center gap-2 text-sm font-semibold text-success-text">
          <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} aria-hidden /> Pago confirmado
        </p>
        <p className="mt-1 text-sm text-text-2">Ya quedó registrado. ¡Gracias! Puedes cerrar esta página.</p>
      </div>
    );
  }
  if (state === "awaiting") {
    return (
      <p role="status" className="mt-5 rounded-md border bg-subtle p-3 text-sm text-text-2" data-testid="pay-awaiting">
        Tu ficha o transferencia ya está generada. El pago se confirma cuando lo hagas, y el negocio recibe el aviso.
      </p>
    );
  }
  if (state === "inactive") {
    return (
      <p className="mt-5 text-sm text-text-3">Este enlace de pago ya no está disponible. Solicita uno nuevo a la empresa que te lo envió.</p>
    );
  }
  if (state === "paid") {
    return (
      <p className="mt-5 flex items-center gap-2 text-sm text-text-2">
        <CheckCircle2 className="h-4 w-4 text-success-text" strokeWidth={1.75} aria-hidden /> Este cobro ya fue pagado.
        ¡Gracias!
      </p>
    );
  }

  async function pay() {
    setBusy(true);
    setError(null);
    attempt.current ??= crypto.randomUUID();
    const r = await fetchJson<{ url: string }>(`/api/pay/${encodeURIComponent(token)}`, {
      ...jsonInit("POST", {}),
      headers: { "content-type": "application/json", "x-payment-attempt": attempt.current },
    });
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
        <p
          role="status"
          className="mb-3 rounded-md border bg-subtle p-3 text-sm text-text-2"
          data-testid="pay-returned"
        >
          Estamos confirmando tu pago con Stripe… si ya terminaste, esto se actualiza solo en unos segundos.
        </p>
      )}
      <Button className="w-full" size="lg" onClick={() => void pay()} disabled={busy} data-testid="pay-button">
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        ) : (
          <Lock className="h-4 w-4" strokeWidth={1.75} aria-hidden />
        )}
        {state === "returned" ? "Volver a abrir el pago" : monthly ? "Suscribirme con tarjeta" : "Pagar"}
      </Button>
      {state === "returned" && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2 w-full"
          onClick={() => router.refresh()}
          data-testid="pay-recheck"
        >
          Revisar de nuevo
        </Button>
      )}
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
