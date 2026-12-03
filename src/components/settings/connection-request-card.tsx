"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, QrCode, Smartphone, SquarePlus, HelpCircle } from "lucide-react";
import { fetchJson } from "@/lib/fetch-json";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * «Solicitar conexión»: mientras «Conectar con Facebook» no está abierto a los
 * clientes (la app de Meta todavía no es Tech Provider), la persona dice qué
 * número quiere conectar y la plataforma la contacta (le llega a «Avisos»).
 * Cuando Meta apruebe la app, la plataforma abre el botón y esta tarjeta ya no
 * se muestra.
 */

type Kind = "connect" | "add" | "reconnect";
type Use = "business_app" | "new_number" | "unsure";

const USES: { use: Use; title: string; hint: string; icon: React.ReactNode }[] = [
  { use: "business_app", title: "En la app WhatsApp Business de mi celular", hint: "Seguirás contestando también desde el celular.", icon: <Smartphone className="h-5 w-5" /> },
  { use: "new_number", title: "En ninguna app: es un número nuevo", hint: "Un chip o teléfono fijo sin WhatsApp.", icon: <SquarePlus className="h-5 w-5" /> },
  { use: "unsure", title: "No estoy seguro", hint: "Lo revisamos contigo.", icon: <HelpCircle className="h-5 w-5" /> },
];

export function ConnectionRequestCard({
  kind,
  requestedAt,
  onClose,
  qr = false,
}: {
  kind: Kind;
  /** Última solicitud de esta organización (ISO) o null. */
  requestedAt: string | null;
  onClose?: () => void;
  /** El complemento «Conexión directa» está activo para esta organización: se ofrece vincular con QR. Sin él, no hay rastro. */
  qr?: boolean;
}) {
  const [phone, setPhone] = useState("");
  const [use, setUse] = useState<Use>("business_app");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState<string | null>(null);
  const [resend, setResend] = useState(false);

  const shownAt = sentAt ?? requestedAt;
  const canSend = phone.replace(/\D/g, "").length >= 7 && !busy;

  async function send() {
    setBusy(true);
    setError(null);
    const r = await fetchJson<{ ok: true; at: string }>("/api/settings/whatsapp/connection-request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, phone: phone.trim(), use }),
    });
    setBusy(false);
    if (r.ok) {
      setSentAt(r.data.at);
      setResend(false);
      setPhone("");
    } else {
      setError("No se pudo enviar la solicitud. Inténtalo de nuevo en un momento.");
    }
  }

  const title = kind === "reconnect" ? "Reconectar tu WhatsApp" : kind === "add" ? "Conectar otro número" : "Conecta tu WhatsApp";

  if (shownAt && !resend) {
    return (
      <Card data-testid="solicitud-enviada">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Check className="h-5 w-5 text-success" strokeWidth={2} />
            Recibimos tu solicitud
          </CardTitle>
          <CardDescription>
            Enviada el {new Date(shownAt).toLocaleDateString("es-MX", { day: "numeric", month: "long" })}. Te contactamos por correo
            o WhatsApp para dejar tu número conectado. No tienes que hacer nada más.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setResend(true)}>
            Pedir otro número o corregir el dato
          </Button>
          {onClose && (
            <Button variant="ghost" size="sm" onClick={onClose}>
              Cerrar
            </Button>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card data-testid="solicitar-conexion">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>
          Nosotros lo conectamos por ti, sin que copies tokens ni IDs. Dinos qué número quieres usar y te contactamos.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {qr && (
          <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/40 p-3" data-testid="conectar-por-qr">
            <QrCode className="h-5 w-5 shrink-0 text-primary" />
            <p className="min-w-0 flex-1 text-sm">
              <span className="font-medium">¿Lo quieres conectar ahora mismo?</span>{" "}
              <span className="text-muted-foreground">Vincula tu WhatsApp escaneando un código QR, sin esperar.</span>
            </p>
            <Link href="/settings/direct-connection" className={buttonVariants({ size: "sm", variant: "outline" })}>
              Vincular con QR
            </Link>
          </div>
        )}
        <div className="max-w-xs space-y-1.5">
          <Label htmlFor="cr-phone">Número de WhatsApp de tu negocio</Label>
          <Input
            id="cr-phone"
            type="tel"
            inputMode="tel"
            maxLength={30}
            placeholder="Ej. 998 123 4567"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium">¿Dónde está hoy ese número?</p>
          <div className="grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="¿Dónde está hoy ese número?">
            {USES.map((u) => {
              const on = use === u.use;
              return (
                <button
                  key={u.use}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setUse(u.use)}
                  className={`flex gap-3 rounded-lg border p-3 text-left transition-colors ${on ? "border-primary bg-brand-soft/40 ring-1 ring-primary" : "hover:bg-muted/50"}`}
                >
                  <span className={`mt-0.5 shrink-0 ${on ? "text-primary" : "text-muted-foreground"}`}>{u.icon}</span>
                  <span className="space-y-0.5">
                    <span className="block text-sm font-medium">{u.title}</span>
                    <span className="block text-xs text-muted-foreground">{u.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button disabled={!canSend} onClick={() => void send()} data-testid="boton-solicitar-conexion">
            {busy ? "Enviando…" : "Solicitar conexión"}
          </Button>
          {(resend || onClose) && (
            <Button variant="ghost" onClick={() => (resend ? setResend(false) : onClose?.())}>
              Cancelar
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
