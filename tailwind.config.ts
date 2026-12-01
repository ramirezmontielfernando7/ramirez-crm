import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";

/**
 * Los nombres semánticos existentes (background, primary, muted…) se remapean
 * a los tokens del sistema de diseño de Vocero (la marca de vocerocrm.com) para
 * que toda la app comparta el tema activo (claro u oscuro, ver globals.css);
 * la escala `brand-*` expone el acento white-label y las escalas de estado
 * exponen la tríada tint/soft/text.
 *
 * Dos reglas para no romper el tema oscuro:
 * 1. Nada de colores literales en la UI (`text-white`, `bg-black`, hex suelto).
 *    Excepción deliberada: la palomita azul de WhatsApp es un tono medio
 *    legible en ambos temas (los avatares ya no tienen paleta: usan el neutro
 *    `secondary`). Los puntos de etapa
 *    ya no lo son: salen de los tokens del tema y siguen al acento.
 * 2. Nada de modificador de opacidad (`bg-brand/20`) sobre estos nombres:
 *    Tailwind 3 no sabe aplicarlo a un color `var(--x)` y descarta la regla en
 *    silencio. Usa un token propio (p. ej. `--accent-veil`) o `opacity-*`.
 */
const config: Config = {
  // `dark:` sigue al tema de la APP (`data-theme` en <html>), no al del
  // sistema operativo: con el tema oscuro elegido y el teléfono en claro, las
  // etiquetas de color salían ilegibles (auditoría de accesibilidad 2026-12).
  darkMode: ["selector", '[data-theme="dark"]'],
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // 022 — La curva de lo que se mueve por CSS (pomo del switch, textos
      // del menú): arranque rápido y un asentado que sobrepasa ~1% — se siente
      // firme, no rebota. (La anterior, 0.34/1.56, sobrepasaba ~10%: se veía.)
      // Los resortes de verdad van con `motion` (src/components/motion.tsx).
      transitionTimingFunction: {
        spring: "cubic-bezier(0.3, 1.2, 0.5, 1)",
        // Los paneles que entran y salen (menú lateral y Detalles): arranque
        // decidido y frenado largo y suave, sin rebote. La MISMA curva que
        // `NAV` en src/components/motion.tsx.
        panel: "cubic-bezier(0.32, 0.72, 0, 1)",
      },
      // Los paneles (menú lateral y Detalles) al abrir/cerrar: la misma
      // duración que `NAV` de src/components/motion.tsx, para que texto,
      // columna y panel lleguen juntos.
      transitionDuration: {
        nav: "360ms",
      },
      colors: {
        border: "var(--border)",
        "border-strong": "var(--border-strong)",
        input: "var(--border-strong)",
        // En claro es el acento; en oscuro, su variante aclarada: el acento
        // sólido queda bajo 3:1 sobre la fila seleccionada y los diálogos.
        ring: "var(--ring)",
        // Tokens por función (globals.css): fondo base de la página, la
        // superficie de tarjetas y paneles, y el panel de la barra lateral.
        // `canvas` y no `base`: un color «base» genera también `text-base`,
        // que choca con el tamaño de letra y pinta el texto del color del
        // fondo (número de destinatarios en Campañas, editor del chat en móvil).
        canvas: "var(--surface-base)",
        surface: "var(--surface)",
        nav: "var(--nav-surface)",
        background: "var(--bg)",
        foreground: "var(--text)",
        subtle: "var(--bg-subtle)",
        primary: {
          DEFAULT: "var(--accent)",
          foreground: "var(--accent-fg)",
        },
        secondary: {
          DEFAULT: "var(--bg-panel)",
          foreground: "var(--text-2)",
        },
        destructive: {
          DEFAULT: "var(--danger)",
          foreground: "var(--danger-fg)",
        },
        muted: {
          DEFAULT: "var(--bg-panel)",
          foreground: "var(--text-3)",
        },
        accent: {
          DEFAULT: "var(--bg-hover)",
          foreground: "var(--text)",
        },
        card: {
          DEFAULT: "var(--surface)",
          foreground: "var(--text)",
        },
        // Lo que flota (diálogos, cajones, menús): en oscuro, un escalón
        // arriba de la página para que se despegue; en claro, el mismo blanco.
        popover: {
          DEFAULT: "var(--bg-raised)",
          foreground: "var(--text)",
        },
        brand: {
          DEFAULT: "var(--accent)",
          hover: "var(--accent-hover)",
          soft: "var(--accent-soft)",
          tint: "var(--accent-tint)",
          text: "var(--accent-text)",
          fg: "var(--accent-fg)",
          // El acento como texto (una hora, un enlace): legible en los dos temas.
          ink: "var(--accent-ink)",
          veil: "var(--accent-veil)",
        },
        "text-2": "var(--text-2)",
        "text-3": "var(--text-3)",
        "text-4": "var(--text-4)",
        chat: "var(--chat-bg)",
        "bubble-in": "var(--bubble-in)",
        "bubble-in-border": "var(--bubble-in-border)",
        "bubble-out": "var(--bubble-out)",
        "bubble-out-border": "var(--bubble-out-border)",
        "bubble-out-text": "var(--bubble-out-text)",
        success: {
          DEFAULT: "var(--success)",
          tint: "var(--success-tint)",
          soft: "var(--success-soft)",
          text: "var(--success-text)",
        },
        warning: {
          DEFAULT: "var(--warning)",
          tint: "var(--warning-tint)",
          soft: "var(--warning-soft)",
          text: "var(--warning-text)",
        },
        danger: {
          DEFAULT: "var(--danger)",
          tint: "var(--danger-tint)",
          soft: "var(--danger-soft)",
          text: "var(--danger-text)",
        },
        info: {
          DEFAULT: "var(--info)",
          tint: "var(--info-tint)",
          soft: "var(--info-soft)",
          text: "var(--info-text)",
        },
        overlay: "var(--overlay)",
        knob: "var(--knob)",
        chip: "var(--chip-bg)",
        "row-hover": "var(--row-hover)",
      },
      borderRadius: {
        sm: "var(--radius-sm)",
        md: "var(--radius)",
        lg: "var(--radius-lg)",
        control: "var(--radius-control)",
        card: "var(--radius-card)",
        panel: "var(--radius-panel)",
      },
      boxShadow: {
        sm: "var(--shadow-sm)",
        md: "var(--shadow-md)",
        pop: "var(--shadow-pop)",
        card: "var(--shadow-card)",
        panel: "var(--shadow-panel)",
      },
      // Las voces de la marca (ver src/app/layout.tsx, donde next/font las
      // descarga en build y las sirve self-hosted, sin CDN en runtime).
      fontFamily: {
        // Inter, vía el token --font-ui (globals.css): cambiar de letra es
        // cambiar ese token, no los componentes.
        sans: ["var(--font-ui)"],
        mono: ["var(--font-mono)", "IBM Plex Mono", "ui-monospace", "Cascadia Code", "monospace"],
      },
      // Inter se sirve en 400/500/600: lo "bold" de la interfaz es el 600 de
      // los títulos (sin negritas sintéticas del navegador).
      fontWeight: {
        bold: "600",
        extrabold: "600",
      },
    },
  },
  plugins: [animate],
};

export default config;
