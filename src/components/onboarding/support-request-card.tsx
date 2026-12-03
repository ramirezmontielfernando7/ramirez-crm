"use client";

import { useState } from "react";
import { LifeBuoy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SUPPORT_BODY_MAX, SUPPORT_TITLE_MAX } from "@/lib/platform-requests";

/** 053 — «Pedir ayuda»: cualquier persona del equipo avisa a la plataforma. */
export function SupportRequestCard() {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/support-requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, ...(body.trim() ? { body } : {}) }),
      });
      if (res.ok) {
        setSent(true);
        setTitle("");
        setBody("");
      } else {
        const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(j?.error?.message ?? "No se pudo enviar. Intenta de nuevo.");
      }
    } catch {
      setError("No se pudo enviar. Revisa tu conexión e intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border bg-card p-4" data-testid="support-request-card">
      <div className="flex items-start gap-3">
        <LifeBuoy className="mt-0.5 h-5 w-5 shrink-0 text-text-2" aria-hidden />
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h2 className="text-[15px] font-semibold">¿Algo no funciona o necesitas ayuda?</h2>
            <p className="mt-0.5 text-[13px] text-text-2">Cuéntanos y te respondemos por correo. Horario de atención: 10 am a 7 pm.</p>
          </div>
          {sent ? (
            <p className="rounded-md bg-subtle px-3 py-2 text-sm" data-testid="support-request-sent" role="status">
              Listo, recibimos tu solicitud. Te contactamos pronto.
            </p>
          ) : (
            <>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={SUPPORT_TITLE_MAX} placeholder="¿Qué necesitas? (en una frase)" aria-label="Asunto" data-testid="support-request-title" />
              <Textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={SUPPORT_BODY_MAX} rows={3} placeholder="Detalles (opcional)" aria-label="Detalles" data-testid="support-request-body" />
              {error && <p className="text-sm text-danger-text" role="alert">{error}</p>}
              <Button onClick={send} disabled={busy || title.trim().length < 3} data-testid="support-request-send">
                {busy ? "Enviando…" : "Enviar solicitud"}
              </Button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
