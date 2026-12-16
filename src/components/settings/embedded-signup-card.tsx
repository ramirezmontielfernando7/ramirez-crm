"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Copy, Smartphone, SquarePlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Tech Provider, PR 2 — «Conectar con Facebook» (Embedded Signup v4).
 *
 * Abre el flujo de Meta con el SDK de JavaScript. Meta devuelve por dos vías
 * distintas lo que necesitamos: el CÓDIGO llega al callback de `FB.login` y
 * la WABA y el número por un `postMessage` (`WA_EMBEDDED_SIGNUP`). Cuando
 * están los dos se manda todo al servidor de inmediato: el código vence a
 * los 30 s.
 */

export type EmbeddedSignupConfig = { appId: string; configId: string; graphApiVersion: string };

type Flow = "business_app" | "new_number";

type SignupData = { wabaId: string; phoneNumberId: string; flow: Flow };

type FbLoginResponse = { authResponse?: { code?: string } | null };

type FbSdk = {
  init(opts: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void;
  login(cb: (res: FbLoginResponse) => void, opts: Record<string, unknown>): void;
};

declare global {
  interface Window {
    FB?: FbSdk;
    fbAsyncInit?: () => void;
  }
}

const SDK_URL = "https://connect.facebook.net/es_LA/sdk.js";

let sdkPromise: Promise<FbSdk> | null = null;

function loadSdk(config: EmbeddedSignupConfig): Promise<FbSdk> {
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise<FbSdk>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      sdkPromise = null;
      reject(new Error("sdk"));
    };
    const timer = setTimeout(fail, 15000);
    window.fbAsyncInit = () => {
      if (!window.FB) return fail();
      try {
        window.FB.init({ appId: config.appId, autoLogAppEvents: false, xfbml: false, version: config.graphApiVersion });
        clearTimeout(timer);
        resolve(window.FB);
      } catch {
        fail();
      }
    };
    script.src = SDK_URL;
    script.async = true;
    script.defer = true;
    script.crossOrigin = "anonymous";
    script.onerror = fail;
    document.body.appendChild(script);
  });
  return sdkPromise;
}

/** Lee el `postMessage` del flujo de Meta. Null si no es suyo o no trae lo que se usa. */
// `expectedSource`: la ventana del intento; null = no hay intento en curso;
// undefined = hay intento pero el SDK no abrió el popup con window.open (no se
// pudo capturar): entonces basta el origen exacto, para no romper la conexión.
export function readSignupMessage(
  event: MessageEvent,
  expectedSource: MessageEventSource | null | undefined
): { kind: "finish"; data: SignupData } | { kind: "cancel"; step: string | null; error: string | null } | { kind: "incomplete" } | null {
  if (!["https://www.facebook.com", "https://web.facebook.com"].includes(event.origin)) return null;
  if (expectedSource === null) return null;
  if (expectedSource !== undefined && event.source !== expectedSource) return null;
  let payload: unknown = event.data;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch {
      return null;
    }
  }
  const msg = payload as { type?: string; event?: string; data?: Record<string, unknown> } | null;
  if (!msg || msg.type !== "WA_EMBEDDED_SIGNUP") return null;
  const data = msg.data ?? {};
  if (msg.event === "CANCEL" || msg.event === "ERROR") {
    const error =
      msg.event === "ERROR"
        ? [data.error_id, data.error_message].filter((x): x is string | number => typeof x === "string" || typeof x === "number").join(" · ") || null
        : null;
    return { kind: "cancel", step: typeof data.current_step === "string" ? data.current_step : null, error };
  }
  // Facebook creó la cuenta pero no dejó ningún número: no hay nada que conectar.
  if (msg.event === "FINISH_ONLY_WABA") return { kind: "incomplete" };
  if (typeof msg.event === "string" && msg.event.startsWith("FINISH")) {
    const wabaId = typeof data.waba_id === "string" ? data.waba_id : "";
    const phoneNumberId = typeof data.phone_number_id === "string" ? data.phone_number_id : "";
    if (!wabaId || !phoneNumberId) return null;
    const flow: Flow = msg.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" ? "business_app" : "new_number";
    return { kind: "finish", data: { wabaId, phoneNumberId, flow } };
  }
  return null;
}

/** PIN de 6 dígitos que Dashfort inventa por la persona (Meta lo exige para registrar un número nuevo). */
export function randomPin(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + ((buf[0] ?? 0) % 900000));
}

export function EmbeddedSignupCard({
  config,
  connected,
  onConnected,
  onClose,
}: {
  config: EmbeddedSignupConfig;
  connected: boolean;
  onConnected: () => void;
  /** Cierra la tarjeta cuando la persona termina de leer el «Listo». */
  onClose?: () => void;
}) {
  const [flow, setFlow] = useState<Flow>("business_app");
  // El PIN lo genera Dashfort: la persona no tiene que inventar nada (antes pedía un «PIN»
  // que parecía el código de Meta). Se le muestra y se le pide guardarlo.
  const [pin] = useState(randomPin);
  const [copiedPin, setCopiedPin] = useState(false);
  const [doneFlow, setDoneFlow] = useState<Flow | null>(null);
  const [label, setLabel] = useState("");
  const [phase, setPhase] = useState<"idle" | "waiting" | "saving">("idle");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // DF-14: lo que falta aunque el número haya quedado guardado.
  const [warnings, setWarnings] = useState<string[]>([]);

  // Lo que va llegando de Meta en esta vuelta; se envía cuando estén los dos.
  const pending = useRef<{ code: string | null; data: SignupData | null; label: string }>({ code: null, data: null, label: "" });
  const requestedFlow = useRef<Flow>(flow);
  const sent = useRef(false);
  const signupWindow = useRef<Window | null | undefined>(null);

  // Precargar para que la ventana se abra durante el clic, incluso en Safari.
  useEffect(() => {
    void loadSdk(config).catch(() => {});
  }, [config]);

  function cancelSignup() {
    pending.current = { code: null, data: null, label: "" };
    signupWindow.current = null;
    setPhase("idle");
  }

  async function finish() {
    const { code, data, label: numberLabel } = pending.current;
    if (!code || !data || sent.current) return;
    sent.current = true;
    setPhase("saving");
    signupWindow.current = null;
    const res = await fetch("/api/settings/whatsapp/embedded-signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, ...data, ...(data.flow === "new_number" ? { pin } : {}), ...(numberLabel ? { label: numberLabel } : {}) }),
    }).catch(() => null);
    setPhase("idle");
    const json = (await res?.json().catch(() => null)) as {
      displayPhoneNumber?: string;
      webhook?: "subscribed" | "override_kept" | "failed";
      coexistence?: boolean;
      historyRequested?: boolean;
      contactsRequested?: boolean;
      error?: { code?: string; message?: string };
    } | null;
    if (!res?.ok) {
      setError(
        json?.error?.code === "pin_required"
          ? "Meta conectó un número nuevo: elige «Quiero un número nuevo» y vuelve a conectar."
          : (json?.error?.message ?? "No se pudo terminar la conexión. Intenta de nuevo.")
      );
      return;
    }
    setDone(json?.displayPhoneNumber ?? data.phoneNumberId);
    setDoneFlow(data.flow);
    setWarnings(connectionWarnings(json ?? {}));
    onConnected();
  }

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const msg = readSignupMessage(event, signupWindow.current);
      if (!msg) return;
      if (msg.kind === "incomplete") {
        signupWindow.current = null;
        setPhase("idle");
        setError("Facebook terminó sin elegir un número de WhatsApp, así que no hay nada que conectar. Vuelve a empezar y agrega tu número en la ventana de Facebook.");
        return;
      }
      if (msg.kind === "cancel") {
        signupWindow.current = null;
        setPhase("idle");
        setError(
          msg.error
            ? `Facebook no pudo terminar la conexión (${msg.error}). Revisa la ayuda de abajo o pídenos ayuda y lo vemos contigo.`
            : "Cerraste la ventana de Facebook antes de terminar. Cuando quieras, vuelve a dar clic en «Continuar con Facebook»."
        );
        return;
      }
      // Meta también permite crear un número durante el flujo de coexistencia.
      // Un FINISH genérico no autoriza a registrar el número con un PIN.
      if (requestedFlow.current === "business_app" && msg.data.flow !== "business_app") {
        cancelSignup();
        setError("Meta no confirmó la coexistencia. Dashfort detuvo el registro. Vuelve a conectar el número que ya usas en WhatsApp Business.");
        return;
      }
      pending.current.data = msg.data;
      void finish();
    }
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      signupWindow.current = null;
      pending.current = { code: null, data: null, label: "" };
    };
    // finish lee de refs y del PIN actual; se vuelve a registrar si cambia el PIN.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  async function start() {
    setError(null);
    setDone(null);
    setDoneFlow(null);
    setWarnings([]);
    setPhase("waiting");
    pending.current = { code: null, data: null, label: label.trim() };
    const attempt = pending.current;
    requestedFlow.current = flow;
    sent.current = false;
    signupWindow.current = null;
    let fb: FbSdk;
    try {
      fb = await loadSdk(config);
      if (pending.current !== attempt) return;
    } catch {
      if (pending.current !== attempt) return;
      setPhase("idle");
      setError("No se pudo abrir Facebook. Revisa que tu navegador no bloquee ventanas emergentes y vuelve a intentar.");
      return;
    }
    // FB.login abre el popup sin devolver su WindowProxy. Capturarlo durante
    // esa llamada permite ligar postMessage al intento, sin confiar en el emisor.
    // Intento en curso; si el SDK no pasa por window.open se queda en undefined.
    signupWindow.current = undefined;
    const open = window.open;
    window.open = (...args: Parameters<typeof window.open>) => {
      const popup = open.apply(window, args);
      signupWindow.current = popup;
      return popup;
    };
    try {
      fb.login(
        (res) => {
          if (pending.current !== attempt || signupWindow.current === null || sent.current) return;
          const code = res.authResponse?.code;
          if (!code) {
            signupWindow.current = null;
            setPhase("idle");
            setError((prev) => prev ?? "No se completó el permiso en Facebook. Vuelve a intentar.");
            return;
          }
          pending.current.code = code;
          void finish();
        },
        {
          config_id: config.configId,
          response_type: "code",
          override_default_response_type: true,
          extras: {
            setup: {},
            sessionInfoVersion: "3",
            ...(flow === "business_app" ? { featureType: "whatsapp_business_app_onboarding" } : {}),
          },
        }
      );
      if (signupWindow.current === null && !sent.current) {
        setPhase("idle");
        setError((prev) => prev ?? "Permite las ventanas emergentes para Dashfort y vuelve a intentarlo.");
      }
    } catch {
      signupWindow.current = null;
      setPhase("idle");
      setError("Facebook no pudo abrir el registro. Vuelve a intentarlo.");
    } finally {
      window.open = open;
    }
  }

  async function copyPin() {
    try {
      await navigator.clipboard.writeText(pin);
      setCopiedPin(true);
      setTimeout(() => setCopiedPin(false), 1500);
    } catch {
      // Sin portapapeles el PIN sigue a la vista para anotarlo.
    }
  }

  // Terminó bien: la tarjeta deja de ser formulario y dice qué quedó y qué falta.
  if (done) {
    return (
      <Card data-testid="conectar-facebook">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Check className="h-5 w-5 text-success" strokeWidth={2} />
            {warnings.length === 0 ? `Listo: ${done} quedó conectado` : `${done} quedó guardado, pero falta algo`}
          </CardTitle>
          {warnings.length === 0 && (
            <CardDescription>Ya puedes recibir y contestar chats desde Dashfort.</CardDescription>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {warnings.length > 0 && (
            <div
              className="flex items-start gap-2 rounded-md border border-warning-soft bg-warning-tint p-3 text-xs text-warning-text"
              data-testid="conexion-incompleta"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-1">
                {warnings.map((w) => (
                  <p key={w}>{w}</p>
                ))}
              </div>
            </div>
          )}
          {doneFlow === "new_number" && <PinBox pin={pin} copied={copiedPin} onCopy={() => void copyPin()} />}
          {onClose && (
            <Button variant="outline" onClick={onClose} data-testid="conectar-facebook-cerrar">
              Entendido
            </Button>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card data-testid="conectar-facebook">
      <CardHeader>
        <CardTitle>{connected ? "Conectar otro número" : "Conectar mi WhatsApp"}</CardTitle>
        <CardDescription data-testid="antes-de-empezar">
          Ten tu celular a mano e inicia sesión en Facebook como administrador del portafolio de tu negocio.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm font-medium">¿Dónde está hoy el número que quieres conectar?</p>
        <div className="grid gap-3 md:grid-cols-2" role="radiogroup" aria-label="¿Dónde está hoy tu número?">
          <FlowOption
            disabled={phase !== "idle"}
            selected={flow === "business_app"}
            onSelect={() => setFlow("business_app")}
            icon={<Smartphone className="h-5 w-5" />}
            title="En la app WhatsApp Business de mi celular"
            badge="Coexistencia"
          >
            Usa el mismo número en tu celular y en Dashfort. Si compartes el historial, podrás importar hasta 6 meses
            de chats individuales. Los grupos se quedan en el celular.
          </FlowOption>
          <FlowOption
            disabled={phase !== "idle"}
            selected={flow === "new_number"}
            onSelect={() => setFlow("new_number")}
            icon={<SquarePlus className="h-5 w-5" />}
            title="En ninguna app: es un número nuevo"
          >
            Un chip nuevo o un teléfono fijo que no esté en WhatsApp. Solo se podrá usar desde Dashfort.
          </FlowOption>
        </div>

        <div className="max-w-xs space-y-1.5">
          <Label htmlFor="es-label">Nombre del número (opcional)</Label>
          <Input
            id="es-label"
            disabled={phase !== "idle"}
            maxLength={40}
            placeholder="Ej. Ventas Mérida"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>

        {flow === "business_app" ? (
          <p className="text-sm text-muted-foreground" data-testid="pasos-celular">
            Escribe tu número actual en Facebook. Cuando reconozcas tu perfil, confirma en WhatsApp Business y elige
            compartir el historial. Si solo ves la opción de crear un número o usar uno virtual, detente.
            Al conectar, se cierran las sesiones vinculadas y se desactivan las listas de difusión del celular.
          </p>
        ) : (
          <div className="space-y-3" data-testid="pasos-numero-nuevo">
            <p className="text-sm text-muted-foreground">Verifica tu número por SMS o llamada en la ventana de Facebook.</p>
            <PinBox pin={pin} copied={copiedPin} onCopy={() => void copyPin()} compact />
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button disabled={phase !== "idle"} onClick={() => void start()} data-testid="boton-conectar-facebook">
            {phase === "waiting" ? "Esperando a Facebook…" : phase === "saving" ? "Conectando…" : "Continuar con Facebook"}
          </Button>
          {phase === "waiting" && <Button variant="outline" onClick={cancelSignup}>Cancelar</Button>}
        </div>

        <details className="rounded-md border p-3 text-xs" data-testid="ayuda-errores-facebook">
          <summary className="cursor-pointer text-sm font-medium">¿Facebook te muestra un error?</summary>
          <ul className="mt-2 list-disc space-y-1 pl-4 text-muted-foreground">
            <li>
              <span className="font-medium text-foreground">Errores 3441128 o 3441170:</span> ese número ya pertenece al
              portafolio de la misma app (el de Demfort). Pasa con números nuestros de prueba. Un negocio cliente, con su
              propio portafolio, no lo ve. Si te pasa, pídenos ayuda y lo revisamos contigo.
            </li>
            <li>
              <span className="font-medium text-foreground">«Ese número ya está en uso»:</span> está dado de alta en otra
              plataforma de WhatsApp. Desvincúlalo allá y vuelve a intentar.
            </li>
            <li>
              <span className="font-medium text-foreground">Se cerró la ventana:</span> revisa que el navegador no bloquee
              ventanas emergentes y da clic otra vez.
            </li>
          </ul>
        </details>
      </CardContent>
    </Card>
  );
}

/** El PIN de seguridad que Dashfort inventó: se muestra para guardarlo, no se pide. */
function PinBox({ pin, copied, onCopy, compact }: { pin: string; copied: boolean; onCopy: () => void; compact?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border p-3" data-testid="pin-automatico">
      <div className="min-w-0 flex-1 text-xs text-muted-foreground">
        <p className="text-sm font-medium text-foreground">
          Tu PIN de seguridad: <span className="font-mono tracking-widest" data-testid="pin-valor">{pin}</span>
        </p>
        <p>
          {compact
            ? "Lo creamos por ti: no tienes que escribirlo en ningún lado. Guárdalo, Meta te lo pide si algún día mueves el número."
            : "Guárdalo en un lugar seguro: Meta te lo pide si algún día mueves el número."}
        </p>
      </div>
      <Button size="sm" variant="outline" onClick={onCopy}>
        <Copy className="h-4 w-4" />
        {copied ? "Copiado ✓" : "Copiar"}
      </Button>
    </div>
  );
}

function FlowOption({
  disabled,
  selected,
  onSelect,
  icon,
  title,
  badge,
  children,
}: {
  disabled: boolean;
  selected: boolean;
  onSelect: () => void;
  icon: React.ReactNode;
  title: string;
  badge?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={`flex gap-3 rounded-lg border p-4 text-left transition-colors ${
        selected ? "border-primary bg-brand-soft/40 ring-1 ring-primary" : "hover:bg-muted/50"
      }`}
    >
      <span className={`mt-0.5 shrink-0 ${selected ? "text-primary" : "text-muted-foreground"}`}>{icon}</span>
      <span className="space-y-1">
        <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {title}
          {badge && <Badge variant="success">{badge}</Badge>}
        </span>
        <span className="block text-sm text-muted-foreground">{children}</span>
      </span>
    </button>
  );
}

/**
 * Auditoría DF-14 — Guardar el acceso no es lo mismo que recibir mensajes:
 * lo que Meta no confirmó se dice aparte, en vez de un «listo» sin más.
 */
export function connectionWarnings(r: {
  webhook?: "subscribed" | "override_kept" | "failed";
  coexistence?: boolean;
  historyRequested?: boolean;
  contactsRequested?: boolean;
}): string[] {
  const out: string[] = [];
  if (r.webhook === "failed") {
    out.push(
      "Meta no confirmó que nos avise de los mensajes nuevos: puede que no te lleguen a Dashfort. Vuelve a dar clic en «Continuar con Facebook» en unos minutos."
    );
  }
  if (r.coexistence && (r.historyRequested === false || r.contactsRequested === false)) {
    out.push(
      "Meta no aceptó enviar tus chats y contactos del celular. Solo se pueden pedir en las primeras 24 horas: vuelve a conectar hoy para intentarlo de nuevo."
    );
  }
  return out;
}
