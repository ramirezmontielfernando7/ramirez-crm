import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import localFont from "next/font/local";
import "@fontsource-variable/geist";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/bricolage-grotesque";
import {
  CHAT_STYLE_COOKIE,
  FONT_COOKIE,
  UI_STYLE_COOKIE,
  readPersonalAppearance,
  resolveAppearance,
} from "@/lib/appearance";
import { getOrgAppearance } from "@/server/appearance";
import { accentCssVariables, DEFAULT_BRANDING, sidebarCssVariables } from "@/lib/branding";
import { faviconHref } from "@/lib/favicon";
import { normalizeThemePreference, THEME_BAR_COLOR, THEME_COOKIE } from "@/lib/theme";
import { getViewerBrandingContext } from "@/server/branding";
import "./globals.css";
import { RegisterServiceWorker } from "@/components/register-sw";
import { clarityProjectId, claritySnippet } from "@/lib/clarity";

// Fase D: Geist, Plus Jakarta Sans y DM Sans vienen de paquetes npm
// (@fontsource-variable, empaquetados con la app: sin Google Fonts en
// runtime) y solo se descarga la que se use. Cuál se pinta lo decide
// `data-font` (globals.css).
// Letras: archivos .woff2 dentro del repo (src/app/fonts, licencia OFL) que
// next/font/local sirve self-hosted desde la propia instancia. Antes eran
// next/font/google, que las descargaba en BUILD y tumbaba el despliegue
// cuando Google no respondía. Inter es la letra de la interfaz (400
// contenido, 500 interfaz, 600 títulos; ver --font-ui en globals.css); IBM
// Plex Mono queda para etiquetas y horas.
const inter = localFont({
  src: [
    { path: "./fonts/inter-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/inter-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/inter-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-inter",
  display: "swap",
});
const plexMono = localFont({
  src: [
    { path: "./fonts/ibm-plex-mono-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-mono-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/ibm-plex-mono-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-mono",
  display: "swap",
  // Solo etiquetas y horas: que no se precargue en cada pantalla (celular lento).
  preload: false,
});

export const dynamic = "force-dynamic";

/** Barra de estado del teléfono: blanca en claro, la superficie en oscuro
 *  (como WhatsApp), según el tema guardado de este dispositivo. */
export async function generateViewport(): Promise<Viewport> {
  const jar = await cookies();
  const theme = normalizeThemePreference(jar.get(THEME_COOKIE)?.value);
  // resizes-content: con el teclado abierto el marco se encoge y el compositor sigue a la vista.
  return { themeColor: THEME_BAR_COLOR[theme], interactiveWidget: "resizes-content" };
}

export async function generateMetadata(): Promise<Metadata> {
  // H11: con sesión, la marca de SU negocio; sin sesión, la de la plataforma.
  const { branding } = await getViewerBrandingContext();
  return {
    title: `${branding.name} — CRM de WhatsApp`,
    description: "CRM de WhatsApp con agente de IA y Laboratorio de auto-evaluación",
    // El `?v=` cambia con la marca: los navegadores guardan el favicon con una
    // insistencia notable y, sin eso, el logo nuevo tarda días en aparecer.
    icons: { icon: faviconHref(branding), apple: "/icon-192.png" },
    appleWebApp: { capable: true, title: branding.name, statusBarStyle: "default" },
  };
}

/**
 * Demfort Premium estrena el azul de la ficha como acento SOLO si la cuenta
 * conserva el teal de fábrica; quien eligió su propio color lo conserva.
 */
function premiumAccent(accent: string, uiStyle: string): string {
  return uiStyle === "premium" && accent.toLowerCase() === DEFAULT_BRANDING.accent ? "#2f6fe4" : accent;
}

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const { branding, organizationId } = await getViewerBrandingContext();
  const jar = await cookies();
  const theme = normalizeThemePreference(jar.get(THEME_COOKIE)?.value);
  const clarityId = clarityProjectId();
  // Fase D: la preferencia personal (cookie) pisa la de la organización.
  const look = resolveAppearance(
    await getOrgAppearance(organizationId),
    readPersonalAppearance({
      font: jar.get(FONT_COOKIE)?.value,
      chatStyle: jar.get(CHAT_STYLE_COOKIE)?.value,
      uiStyle: jar.get(UI_STYLE_COOKIE)?.value,
    })
  );
  return (
    <html
      lang="es"
      className={`${inter.variable} ${plexMono.variable}`}
      // La preferencia siempre es explícita: el tema viaja resuelto en el HTML
      // del servidor, así que no hay divergencia con el cliente ni parpadeo.
      data-theme={theme}
      data-font={look.font}
      data-chat={look.chatStyle}
      data-ui={look.uiStyle}
    >
      <head>
        {/* Acento white-label y color de la barra lateral, inyectados en
            SSR: sin flash de tema. La barra va después: pisa el acento de
            `.nav-dark` cuando es de color. */}
        <style
          dangerouslySetInnerHTML={{
            __html: accentCssVariables(premiumAccent(branding.accent, look.uiStyle)) + sidebarCssVariables(branding.sidebar),
          }}
        />
      </head>
      {/* Clarity (opcional): con él encendido TODO el texto va tapado en las
          grabaciones (src/lib/clarity.ts). El id del script NO puede ser
          «clarity»: el navegador expone ese id como window.clarity y la
          etiqueta de Clarity se rompe («a[c] is not a function»). */}
      <body className="font-sans" data-clarity-mask={clarityId ? "True" : undefined}>
        {children}
        <RegisterServiceWorker />
        {clarityId && (
          <script id="ms-clarity-tag" dangerouslySetInnerHTML={{ __html: claritySnippet(clarityId) }} />
        )}
      </body>
    </html>
  );
}
