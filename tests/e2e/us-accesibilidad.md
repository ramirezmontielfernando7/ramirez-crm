# Accesibilidad (WCAG 2.1 AA) — guion E2E

Automatizado en `scripts/e2e-accesibilidad.mjs` (`pnpm test:e2e:accesibilidad`).

1. Inicia sesión como el operador de pruebas.
2. Recorre Login, Bandeja, Ventas, Contactos, Resultados, Agentes IA,
   Laboratorio, Agenda, Campañas y Ajustes (equipo, plantillas,
   personalización, uso y plan).
3. En escritorio (1440×900) y teléfono (390×844), con tema claro y oscuro.
4. En cada pantalla corre axe-core con las reglas WCAG 2.0/2.1 A y AA.
5. **Esperado**: cero violaciones WCAG y cero de las buenas prácticas
   vigiladas (orden de títulos, encabezados de tabla con texto, un h1 por
   pantalla, zonas deslizables alcanzables con teclado). Las demás buenas
   prácticas salen como aviso, sin fallar.

Notas de la auditoría 2026-12-01:
- `dark:` de Tailwind seguía al tema del sistema operativo, no al de la app:
  con la app en oscuro y el teléfono en claro las etiquetas verdes/ámbar
  salían a 2.15:1. Ahora `darkMode` usa `[data-theme="dark"]`.
- La tinta del acento en oscuro pasa 4.5:1 también sobre `--accent-soft`
  (menú activo de Ajustes, pastillas).
- La tarjeta del pipeline es `role="group"` (lleva botones dentro).
