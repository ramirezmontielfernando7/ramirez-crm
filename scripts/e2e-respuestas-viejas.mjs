/**
 * Self-test E2E — respuestas viejas y lecturas fallidas (auditoría Codex 2026-12).
 * Guion: tests/e2e/us-respuestas-viejas.md
 *
 * Con el navegador real y respuestas del servidor interceptadas:
 *  - V-CAMP-01: en «Nueva campaña» un conteo viejo no se queda en pantalla
 *    ni deja avanzar; una respuesta lenta que llega tarde se descarta; si el
 *    cálculo falla, se ve el error con «Reintentar» y no un cero.
 *  - V-MARCA-01: si no se pudo leer la marca guardada, no se abre el
 *    formulario (guardar mandaría moneda y color por defecto); con la
 *    lectura bien, cambiar la moneda pide una confirmación aparte.
 *
 * Uso: node --env-file=.env scripts/e2e-respuestas-viejas.mjs
 * Requiere: app corriendo con WA_MOCK_ENABLED=true y Playwright.
 */
import { chromium } from "playwright";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const ADMIN = { email: "e2e@vocero.test", password: "password-e2e-123", name: "Operador E2E" };

let failures = 0;
const ok = (name, cond, extra = "") => {
  if (cond) console.log(`  ✓ ${name}`);
  else {
    failures++;
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
  }
};
const visible = (loc, timeout = 45000) => loc.waitFor({ timeout }).then(() => true, () => false);

const browser = await chromium.launch(
  process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {}
);
try {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await ctx.route("**/api/events*", (r) => r.abort());
  console.log("== Setup ==");
  let r = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { headers: { origin: BASE }, data: ADMIN });
  if (!r.ok()) {
    await ctx.request.post(`${BASE}/api/auth/sign-up/email`, { headers: { origin: BASE }, data: ADMIN });
    r = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { headers: { origin: BASE }, data: ADMIN });
  }
  ok("login", r.ok(), String(r.status()));
  const page = await ctx.newPage();

  console.log("\n== V-CAMP-01 · Nueva campaña ==");
  // 1) El cálculo falla: error con Reintentar, no un cero, y no deja avanzar.
  await page.route("**/api/campaigns/preview", (route) =>
    route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { message: "falla simulada" } }) })
  );
  await page.goto(`${BASE}/campaigns/new`, { timeout: 180000 });
  await page.getByTestId("wizard-step-audience").waitFor({ timeout: 60000 });
  await page.getByTestId("audience-mode-tags").click();
  const retry = page.getByTestId("preview-retry");
  ok("si el cálculo falla se ve el error con «Reintentar»", await visible(retry));
  ok("…dice que no se pudo calcular (no un cero)", /No se pudo calcular/.test(await page.getByTestId("audience-preview").innerText()));
  ok("…y «Continuar» queda apagado", await page.getByTestId("wizard-next-1").isDisabled());
  await page.unroute("**/api/campaigns/preview");
  await retry.click();
  ok("«Reintentar» vuelve a calcular el público", await visible(page.getByTestId("audience-preview").getByText("Le llegará a")));

  // 2) Una respuesta lenta llega DESPUÉS de cambiar el público: se descarta.
  let lentas = 0;
  await page.route("**/api/campaigns/preview", async (route) => {
    lentas++;
    await new Promise((res) => setTimeout(res, 2500));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        preview: { eligible: 98765, excluded: {}, timezone: "America/Cancun", margin: null, limit: null, usage: 0, estimate: null, category: null },
      }),
    });
  });
  await page.getByTestId("audience-mode-base").click();
  await page.getByTestId("audience-mode-tags").click();
  await page.waitForTimeout(400); // pasa el retraso de 250 ms: la consulta lenta ya salió
  await page.getByTestId("audience-mode-base").click(); // y el público cambia antes de que responda
  await page.waitForTimeout(3500);
  const txt = await page.getByTestId("audience-preview").innerText();
  ok("hubo una consulta lenta en vuelo", lentas >= 1, String(lentas));
  ok("la respuesta vieja NO pinta su conteo", !txt.includes("98"), txt);
  ok("…se ve el público vigente (elige una base)", /Elige el público/.test(txt), txt);
  ok("…y «Continuar» sigue apagado", await page.getByTestId("wizard-next-1").isDisabled());
  await page.unroute("**/api/campaigns/preview");

  console.log("\n== V-MARCA-01 · Marca del CRM ==");
  // 3) La lectura inicial falla: no hay formulario que guarde valores por defecto.
  await page.route("**/api/settings/branding", (route) =>
    route.request().method() === "GET" ? route.fulfill({ status: 500, body: "{}" }) : route.continue()
  );
  let puts = 0;
  page.on("request", (q) => {
    if (q.url().endsWith("/api/settings/branding") && q.method() === "PUT") puts++;
  });
  await page.goto(`${BASE}/settings/personalization/marca`, { timeout: 180000 });
  const errMarca = page.getByTestId("branding-load-error");
  ok("si no se pudo leer la marca, lo dice", await visible(errMarca));
  ok("…y no abre el formulario (nada que guardar por error)", (await page.locator("#brand-name").count()) === 0);
  await page.unroute("**/api/settings/branding");
  await errMarca.getByRole("button", { name: "Reintentar" }).click();
  const nombre = page.locator("#brand-name");
  ok("«Reintentar» abre el formulario con lo guardado", await visible(nombre));
  const moneda = await page.locator("#brand-currency").inputValue();

  // 4) Cambiar la moneda pide confirmarlo aparte.
  const otra = (await page.locator("#brand-currency option").evaluateAll((os) => os.map((o) => o.value))).find((v) => v !== moneda);
  await page.locator("#brand-currency").selectOption(otra);
  await page.getByRole("button", { name: "Guardar marca" }).click();
  ok("cambiar la moneda pide confirmación aparte", await visible(page.getByTestId("branding-currency-confirm"), 10000));
  ok("…y todavía no se guardó nada", puts === 0, String(puts));
  // Se regresa la moneda original: vuelve el botón normal y no se guarda.
  await page.locator("#brand-currency").selectOption(moneda);
  ok("regresar la moneda quita la confirmación", (await page.getByTestId("branding-currency-confirm").count()) === 0);
  ok("ningún PUT de marca en toda la prueba", puts === 0, String(puts));
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} fallas` : "\nTodo bien ✓");
process.exit(failures ? 1 : 0);
