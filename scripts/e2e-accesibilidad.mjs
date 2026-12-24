/**
 * Self-test E2E — accesibilidad (WCAG 2.1 AA) con axe-core.
 * Guion: tests/e2e/us-accesibilidad.md
 *
 * Recorre las pantallas principales como usuario real, en escritorio y en
 * teléfono, con el tema claro y el oscuro, y corre axe-core (el motor de
 * accesibilidad de Deque, el mismo de Lighthouse) en cada una. Falla si
 * aparece cualquier violación de WCAG 2.0/2.1 A o AA, o de las buenas
 * prácticas que ya dejamos en cero (títulos en orden, encabezados de tabla
 * con texto, un h1 por pantalla). Lo demás de axe se imprime como aviso.
 *
 * Uso: node --env-file=.env scripts/e2e-accesibilidad.mjs
 * Requiere: app corriendo con WA_MOCK_ENABLED=true y Playwright.
 */
import { chromium } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const RUTAS = [
  "/login",
  "/inbox",
  "/pipeline",
  "/contacts",
  "/results",
  "/agent",
  "/lab",
  "/bookings",
  "/campaigns",
  ...(process.env.E2E_PAGOS === "true" ? ["/pagos"] : []),
  "/settings",
  "/settings/team",
  "/settings/templates",
  "/settings/personalization",
  "/settings/uso",
];
// Buenas prácticas que ya quedaron en cero: si regresan, falla.
const PRACTICAS_VIGILADAS = new Set([
  "heading-order",
  "empty-table-header",
  "page-has-heading-one",
  "scrollable-region-focusable",
]);
const VISTAS = [
  ["escritorio", { viewport: { width: 1440, height: 900 } }],
  ["teléfono", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }],
];
const TEMAS = ["light", "dark"];

let failures = 0;
const ok = (name, cond, extra = "") => {
  if (cond) console.log(`  ✓ ${name}`);
  else {
    failures++;
    console.log(`  ✗ ${name}${extra ? `\n${extra}` : ""}`);
  }
};

const browser = await chromium.launch(
  process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {}
);

// Una sola sesión para todo el guion (el freno por IP de login es 10/10 min).
const login = await browser.newContext();
let r = await login.request.post(`${BASE}/api/auth/sign-up/email`, {
  headers: { origin: BASE },
  data: { email: "e2e@vocero.test", password: "password-e2e-123", name: "Operador E2E" },
});
if (!r.ok())
  r = await login.request.post(`${BASE}/api/auth/sign-in/email`, {
    headers: { origin: BASE },
    data: { email: "e2e@vocero.test", password: "password-e2e-123" },
  });
console.log("== Setup ==");
ok("login", r.ok());
const sesion = (await login.cookies()).filter((c) => c.name.includes("session"));
// Clarity (conector opcional): apagado no deja rastro; encendido carga su
// etiqueta y tapa TODO el texto de las grabaciones (src/lib/clarity.ts).
const html = await (await login.request.get(`${BASE}/login`)).text();
if (process.env.CLARITY_PROJECT_ID) {
  ok("Clarity encendido: carga su etiqueta", html.includes("clarity.ms/tag/"));
  ok("Clarity encendido: el texto va tapado", html.includes('data-clarity-mask="True"'));
  // Ningún elemento con id="clarity": el navegador lo publicaría como
  // window.clarity y la etiqueta oficial dejaría de funcionar.
  ok("Clarity encendido: nada pisa window.clarity", !/id="clarity"/.test(html));
} else {
  ok("Clarity apagado: nada de Clarity en la página", !html.includes("clarity.ms/tag/") && !html.includes(`data-clarity-mask="True"`));
}
await login.close();

for (const tema of TEMAS) {
  for (const [vista, opts] of VISTAS) {
    console.log(`== ${vista} · tema ${tema === "light" ? "claro" : "oscuro"} ==`);
    const ctx = await browser.newContext(opts);
    // El SSE no aporta al diseño y ocupa una ranura del servidor por página.
    await ctx.route("**/api/events*", (route) => route.abort());
    await ctx.addCookies([
      { name: "vocero-theme", value: tema, url: BASE },
      ...sesion.map(({ name, value }) => ({ name, value, url: BASE })),
    ]);
    const page = await ctx.newPage();
    for (const ruta of RUTAS) {
      if (ruta === "/login") await ctx.clearCookies({ name: /session/ });
      try {
        const res = await page.goto(BASE + ruta, { waitUntil: "domcontentloaded", timeout: 30000 });
        const final = new URL(page.url());
        const redirects = {
          "/settings/uso": "/inbox?uso=1",
          "/settings/templates": "/campaigns/templates",
          "/agent": "/lab",
        };
        const expected = final.pathname === ruta || redirects[ruta] === final.pathname + final.search;
        if (!res?.ok() || !expected || final.origin !== new URL(BASE).origin) {
          ok(ruta + " destino accesible", false, "HTTP " + res?.status() + " en " + final.pathname);
          continue;
        }
        if (final.pathname !== ruta) console.log("    Redirección", ruta, final.pathname);

      } catch {
        ok(ruta + " carga de pantalla", false, "No se pudo completar la navegación");
        continue;
      }
      await page.waitForTimeout(600);
      const viewport = await page.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        overflow: document.documentElement.scrollWidth - innerWidth,
      }));
      ok(ruta + " tema y ancho", viewport.theme === tema && viewport.overflow <= 1, JSON.stringify(viewport));
      if (process.env.A11Y_SNAPSHOTS === "true" && process.env.WA_MOCK_ENABLED === "true") {
        mkdirSync(".tmp/a11y", { recursive: true });
        await page.screenshot({
          path: `.tmp/a11y/${tema}-${opts.viewport.width}-${ruta.slice(1).replaceAll("/", "-")}.png`,
          animations: "disabled", caret: "hide",
        });
      }
      await page.addScriptTag({ content: AXE });
      const res = await page.evaluate(() =>
        window.axe.run(document, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] },
        })
      );
      console.log("    Comprobaciones por revisar manualmente", res.incomplete.map(v => v.id + "=" + v.nodes.length).join(", "));
      const graves = res.violations.filter(
        (v) => !v.tags.includes("best-practice") || PRACTICAS_VIGILADAS.has(v.id)
      );
      const avisos = res.violations.filter((v) => !graves.includes(v));
      for (const v of avisos) console.log(`    · aviso ${v.id} (${v.nodes.length}) en ${ruta}`);
      ok(
        `${ruta} sin fallas de accesibilidad`,
        graves.length === 0,
        graves
          .map(
            (v) =>
              `      ${v.impact} ${v.id}: ${v.help}\n` +
              v.nodes
                .slice(0, 3)
                .map((n) => `        ${n.target.join(" ")} — ${(n.failureSummary ?? "").split("\n")[1] ?? ""}`)
                .join("\n")
          )
          .join("\n")
      );
      if (ruta === "/login")
        await ctx.addCookies(sesion.map(({ name, value }) => ({ name, value, url: BASE })));
    }
    await ctx.close();
  }
}

await browser.close();
console.log(failures ? `\n${failures} pantallas con fallas` : "\nControles automáticos aprobados ✓");
process.exit(failures ? 1 : 0);
