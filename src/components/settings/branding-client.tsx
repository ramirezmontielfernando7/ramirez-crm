"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Inbox } from "lucide-react";
import {
  ACCENT_PRESETS,
  DEFAULT_BRANDING,
  isValidHex,
  resolveAccentSet,
  resolveNavAccentSet,
  SIDEBAR_THEME_INFO,
  SIDEBAR_THEMES,
  sidebarTokens,
  type AccentSet,
  type Branding,
  type SidebarTheme,
} from "@/lib/branding";
import { CURRENCIES, DEFAULT_CURRENCY, type Currency } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useResolvedTheme } from "@/components/use-theme";
import { BrandLogo } from "@/components/brand-mark";
import { isHouseName } from "@/lib/brand";
import { navItemClass } from "@/components/app-nav";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Los tokens del acento, para sobreescribirlos SOLO dentro de una caja. */
function accentVars(s: AccentSet): React.CSSProperties {
  return {
    "--accent": s.accent,
    "--accent-hover": s.hover,
    "--accent-soft": s.soft,
    "--accent-tint": s.tint,
    "--accent-text": s.text,
    "--accent-fg": s.fg,
  } as React.CSSProperties;
}

export function BrandingClient({
  favicon = null,
}: {
  /**
   * Logo subido, solo para la vista previa: se sube y se quita en su propia
   * tarjeta. Llega del servidor y no del fetch de abajo a propósito: esa
   * tarjeta hace `router.refresh()` al subir o quitar, la página vuelve a
   * pasar la prop y la vista previa cambia sin recargar. Leído una sola vez
   * al montar, se quedaría con el logo de antes.
   */
  favicon?: Branding["favicon"];
}) {
  const router = useRouter();
  const mode = useResolvedTheme();
  const [name, setName] = useState("");
  const [accent, setAccent] = useState<string>(DEFAULT_BRANDING.accent);
  const [currency, setCurrency] = useState<Currency>(DEFAULT_CURRENCY);
  const [sidebar, setSidebar] = useState<SidebarTheme>(DEFAULT_BRANDING.sidebar);
  // V-MARCA-01: sin la lectura inicial no se guarda nada; si no, un cambio de
  // nombre mandaría la moneda y el color POR DEFECTO como si se hubieran
  // elegido. `savedCurrency` es la moneda guardada, para confirmar aparte un
  // cambio deliberado (decide qué ventas suman los totales).
  const [load, setLoad] = useState<"loading" | "error" | "ok">("loading");
  const [loadTry, setLoadTry] = useState(0);
  const [savedCurrency, setSavedCurrency] = useState<Currency>(DEFAULT_CURRENCY);
  const [confirmCurrency, setConfirmCurrency] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let vigente = true;
    setLoad("loading");
    fetch("/api/settings/branding")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { branding: Branding } | null) => {
        if (!vigente) return;
        if (!d) {
          setLoad("error");
          return;
        }
        setName(d.branding.name);
        setAccent(d.branding.accent);
        const cur = d.branding.currency ?? DEFAULT_CURRENCY;
        setCurrency(cur);
        setSavedCurrency(cur);
        if (d.branding.sidebar) setSidebar(d.branding.sidebar);
        setLoad("ok");
      })
      .catch(() => {
        if (vigente) setLoad("error");
      });
    return () => {
      vigente = false;
    };
  }, [loadTry]);

  const isPreset = accent.toLowerCase() in ACCENT_PRESETS;
  // La vista previa muestra el acento tal como se verá en el tema activo: los
  // presets están pensados para fondo claro y en oscuro se aclaran. La barra
  // lateral es azul marino en los dos temas y lleva su propio cálculo.
  const previewSet = resolveAccentSet(accent, mode);
  const navSet = resolveNavAccentSet(accent);

  async function save() {
    if (load !== "ok") return;
    if (currency !== savedCurrency && !confirmCurrency) {
      setConfirmCurrency(true);
      return;
    }
    setConfirmCurrency(false);
    setSaving(true);
    setError(null);
    setSaved(false);
    const res = await fetch("/api/settings/branding", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: name.trim(), accent, currency, sidebar }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setError(data?.error?.message ?? "No se pudo guardar");
      return;
    }
    setSaved(true);
    setSavedCurrency(currency);
    // Re-renderiza el árbol server (layout raíz inyecta el acento y el título)
    router.refresh();
  }

  if (load === "loading") return <p className="text-sm text-text-3">Cargando…</p>;
  if (load === "error")
    return (
      <div role="alert" className="space-y-3 rounded-md border border-border bg-card p-4 text-sm" data-testid="branding-load-error">
        <p className="text-danger-text">
          No pudimos leer la marca guardada. Para no cambiar nada por error, el formulario se abre cuando la lectura funcione.
        </p>
        <Button variant="outline" size="sm" onClick={() => setLoadTry((n) => n + 1)}>
          Reintentar
        </Button>
      </div>
    );

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Marca del CRM</CardTitle>
          <CardDescription>
            Este CRM es tuyo: ponle el nombre de tu negocio y tu color. Se
            reflejan en toda la interfaz y en la pantalla de inicio de sesión.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="brand-name">Nombre</Label>
            <Input
              id="brand-name"
              maxLength={30}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Dashfort"
              className="max-w-xs"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="brand-currency">Moneda del negocio</Label>
            <select
              id="brand-currency"
              value={currency}
              onChange={(e) => {
                setCurrency(e.target.value as Currency);
                setConfirmCurrency(false);
              }}
              className="h-9 max-w-xs rounded-md border border-input bg-card px-2 text-sm"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <p className="text-xs text-text-3">
              Es la única que el Pipeline suma. Los montos capturados en otra
              moneda se muestran, pero quedan fuera del total de su columna.
            </p>
          </div>

          <div className="space-y-2">
            <Label>Color de acento</Label>
            <div className="flex flex-wrap items-center gap-2">
              {Object.entries(ACCENT_PRESETS).map(([hex, preset]) => (
                <button
                  key={hex}
                  onClick={() => setAccent(hex)}
                  title={preset.label}
                  aria-label={preset.label}
                  className={cn(
                    "flex items-center gap-2 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors",
                    accent.toLowerCase() === hex
                      ? "border-text-2 bg-secondary"
                      : "border-border-strong hover:bg-accent"
                  )}
                >
                  <span
                    className="h-4 w-4 rounded-full"
                    style={{ background: resolveAccentSet(hex, mode).accent }}
                  />
                  {preset.label}
                </button>
              ))}
              <label
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors",
                  !isPreset ? "border-text-2 bg-secondary" : "border-border-strong hover:bg-accent"
                )}
              >
                <input
                  type="color"
                  value={isValidHex(accent) ? accent : DEFAULT_BRANDING.accent}
                  onChange={(e) => setAccent(e.target.value)}
                  className="h-4 w-4 cursor-pointer appearance-none border-0 bg-transparent p-0"
                />
                Personalizado
              </label>
            </div>
            <p className="text-xs text-text-3">
              Con un color personalizado, los tonos derivados (hover, fondos
              suaves) se calculan solos y se ajusta el contraste.
            </p>
          </div>

          <div className="space-y-2">
            <Label>Color del menú lateral</Label>
            <div role="radiogroup" aria-label="Color del menú lateral" className="flex flex-wrap items-center gap-2">
              {SIDEBAR_THEMES.map((t) => {
                const info = SIDEBAR_THEME_INFO[t];
                const on = sidebar === t;
                return (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setSidebar(t)}
                    className={cn(
                      "flex items-center gap-2 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors",
                      on ? "border-text-2 bg-secondary" : "border-border-strong hover:bg-accent"
                    )}
                  >
                    <span
                      className="h-4 w-4 rounded-full ring-1 ring-inset ring-black/10"
                      style={{ background: info.bg }}
                    />
                    {info.label}
                    {t === DEFAULT_BRANDING.sidebar && (
                      <span className="text-[11px] font-normal text-text-3">(recomendado)</span>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-text-3">
              {SIDEBAR_THEME_INFO[sidebar].note ??
                "El fondo de la barra lateral, en los dos temas. Sobre teal, el ítem activo y los íconos van en blanco."}
            </p>
          </div>

          {/* Vista previa: el bicolor real en miniatura, con el color que se
              está eligiendo (aún sin guardar). A la izquierda la barra, con la
              misma clase (`nav-dark`) y el mismo renglón activo que la de
              verdad; a la derecha la página en el tema activo, con su botón. */}
          <div
            aria-label="Vista previa de la marca"
            className="flex flex-col overflow-hidden rounded-md border border-border-strong sm:flex-row"
            // El acento elegido (aún sin guardar) para la página; con "Panel
            // claro" la barra lo hereda de aquí.
            style={accentVars(previewSet)}
          >
            <div
              className="nav-dark shrink-0 bg-subtle p-3 text-foreground sm:w-60"
              // El acento de la barra y, si es de color, sus tokens encima.
              style={{ ...accentVars(navSet), ...sidebarTokens(sidebar) } as React.CSSProperties}
            >
              <div className="px-2 pt-0.5">
                <BrandLogo
                  branding={{ name: name.trim() || DEFAULT_BRANDING.name, accent, favicon }}
                />
                {/* Igual que el menú: la firma de la casa reemplaza este renglón. */}
                {!isHouseName(name.trim() || DEFAULT_BRANDING.name) && (
                  <span className="kicker mt-2 block">CRM · WhatsApp</span>
                )}
              </div>
              <span className={cn(navItemClass(true), "mt-3")}>
                <Inbox className="h-[17px] w-[17px] text-brand" strokeWidth={1.8} />
                <span className="flex-1">Bandeja</span>
              </span>
            </div>
            <div
              className="flex flex-1 items-center justify-center border-t border-border-strong bg-background p-4 sm:border-l sm:border-t-0"
              style={accentVars(previewSet)}
            >
              <span className="rounded-full bg-brand px-3.5 py-1.5 text-xs font-semibold text-brand-fg shadow-sm">
                Botón de ejemplo
              </span>
            </div>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}
          {saved && <p className="text-sm" style={{ color: previewSet.text }}>Marca guardada ✓</p>}
          {confirmCurrency && (
            <p role="alert" className="text-sm text-warning-text" data-testid="branding-currency-confirm">
              Vas a cambiar la moneda de {savedCurrency} a {currency}. Los totales de Ventas y Resultados solo suman
              las operaciones en la moneda del negocio. Pulsa «Sí, cambiar moneda» para guardar.
            </p>
          )}
          <Button disabled={saving || !name.trim()} onClick={() => void save()}>
            {saving ? "Guardando…" : confirmCurrency ? "Sí, cambiar moneda" : "Guardar marca"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
