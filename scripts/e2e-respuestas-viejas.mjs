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
 *  - V-INB-06 / V-CON-02: «+52», «+52 1» y 10 dígitos encuentran el mismo
 *    chat y el mismo contacto.
 *  - V-NOTE-03 / V-TASK-04: reintentar un alta cuya respuesta se perdió no
 *    crea una segunda fila; un alta nueva sí.
 *  - V-INB-05: si el historial no carga, el chat NO se marca como leído.
 *
 * Uso: node --env-file=.env scripts/e2e-respuestas-viejas.mjs
 * Requiere: app corriendo con WA_MOCK_ENABLED=true y Playwright.
 */
import { chromium } from "playwright";
import postgres from "postgres";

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

  const RUN = Date.now().toString().slice(-7);
  const api = async (method, path, data) => {
    const res = await ctx.request.fetch(`${BASE}${path}`, { method, data, headers: { origin: BASE }, failOnStatusCode: false });
    let json = null;
    try { json = await res.json(); } catch { /* no es JSON */ }
    return { status: res.status(), json };
  };

  console.log("\n== V-INB-06 / V-CON-02 · Buscar un teléfono ==");
  const nacional = `998${RUN}`;
  const entra = await api("POST", "/api/dev/wa-mock/inbound", {
    phoneNumberId: "PN-E2E",
    from: `521${nacional}`,
    name: `Tel Viejo ${RUN}`,
    text: "Hola",
    waMessageId: `wamid.viejas.${RUN}`,
  });
  ok("llega un chat de un número con el «1» histórico", entra.status < 300, JSON.stringify(entra.json));
  await page.waitForTimeout(1500);
  for (const q of [`+52 ${nacional}`, `+52 1 ${nacional}`, nacional]) {
    const bandeja = await api("GET", `/api/conversations?q=${encodeURIComponent(q)}`);
    ok(`Bandeja encuentra el chat con «${q}»`, (bandeja.json?.conversations ?? []).some((c) => c.contact?.name === `Tel Viejo ${RUN}`), String(bandeja.status));
    const contactos = await api("GET", `/api/contacts?q=${encodeURIComponent(q)}`);
    ok(`Contactos encuentra la ficha con «${q}»`, JSON.stringify(contactos.json ?? {}).includes(`Tel Viejo ${RUN}`), String(contactos.status));
  }

  console.log("\n== V-INB-05 · Historial que no carga ==");
  const conv = ((await api("GET", `/api/conversations?q=${nacional}`)).json?.conversations ?? [])[0];
  const marcas = [];
  page.on("request", (q) => {
    if (q.method() === "PATCH" && conv && q.url().endsWith(`/api/conversations/${conv.id}`) && (q.postData() ?? "").includes("markRead"))
      marcas.push(q.url());
  });
  await page.route(`**/api/conversations/${conv?.id}/messages*`, (route) => route.fulfill({ status: 500, body: "{}" }));
  await page.goto(`${BASE}/inbox?contact=${conv?.contact?.id}`, { timeout: 180000, waitUntil: "domcontentloaded" });
  ok("avisa que no pudo cargar los mensajes", await visible(page.getByText("No pudimos cargar los mensajes de este chat")));
  await page.waitForTimeout(1500);
  ok("…y NO lo marca como leído", marcas.length === 0, String(marcas.length));
  await page.unroute(`**/api/conversations/${conv?.id}/messages*`);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByText("Hola", { exact: true }).first().waitFor({ timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(1500);
  ok("con el historial a la vista, sí se marca leído", marcas.length >= 1, String(marcas.length));

  console.log("\n== V-NOTE-03 / V-TASK-04 · Reintentar un alta ==");
  // El módulo «Tareas y notas» se prende solo para esta prueba y se regresa.
  const sql = postgres(process.env.DATABASE_URL_SYSTEM || process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
  const [{ organization_id: org, trabajo: antes } = {}] = await sql`
    select om.organization_id, om.trabajo from organization_module om
    join member m on m.organization_id = om.organization_id join "user" u on u.id = m.user_id
    where u.email = ${ADMIN.email} limit 1`;
  await sql`update organization_module set trabajo = true where organization_id = ${org}`;
  await page.waitForTimeout(5500); // el servidor guarda los módulos 5 s en memoria (src/server/modules/store.ts)
  try {
    const id = `tsk_${RUN.padStart(20, "0")}`;
    const t1 = await api("POST", "/api/work/tasks", { title: `Reintento ${RUN}`, id });
    const t2 = await api("POST", "/api/work/tasks", { title: `Reintento ${RUN}`, id });
    ok("la tarea se guarda con el id del navegador", t1.status === 201 && t1.json?.task?.id === id, JSON.stringify(t1.json));
    ok("el reintento devuelve la MISMA tarea", t2.status < 300 && t2.json?.task?.id === id, JSON.stringify(t2.json));
    const n1 = await api("POST", "/api/work/notes", { body: `Nota ${RUN}`, id: `nte_${RUN.padStart(20, "0")}` });
    const n2 = await api("POST", "/api/work/notes", { body: `Nota ${RUN}`, id: `nte_${RUN.padStart(20, "0")}` });
    ok("el reintento de una nota devuelve la MISMA nota", n1.status === 201 && n2.json?.note?.id === n1.json?.note?.id, `${n1.status} ${n2.status}`);
    ok("un id con otro formato se rechaza (422)", (await api("POST", "/api/work/tasks", { title: "x", id: "tsk_malo" })).status === 422);

    // En la pantalla: el servidor guarda pero la respuesta se pierde; Enter otra vez.
    let perdidas = 0;
    await page.route("**/api/work/tasks", async (route) => {
      if (route.request().method() === "POST" && perdidas === 0) {
        perdidas++;
        await route.fetch(); // llega al servidor y se guarda…
        return route.abort("connectionreset"); // …pero el navegador no se entera
      }
      return route.continue();
    });
    await page.goto(`${BASE}/trabajo/tareas`, { timeout: 180000 });
    const rapida = page.getByLabel("Agregar tarea");
    await rapida.waitFor({ timeout: 60000 });
    const titulo = `Rápida ${RUN}`;
    await rapida.fill(titulo);
    await rapida.press("Enter");
    ok("si se pierde la respuesta, el título regresa para reintentar", await rapida.evaluate((el, t) => new Promise((res) => {
      const t0 = Date.now();
      const tick = () => (el.value === t ? res(true) : Date.now() - t0 > 15000 ? res(false) : setTimeout(tick, 200));
      tick();
    }), titulo));
    await rapida.press("Enter");
    await page.waitForTimeout(2000);
    await page.unroute("**/api/work/tasks");
    const [{ n }] = await sql`select count(*)::int as n from work_task where organization_id = ${org} and title = ${titulo}`;
    ok("reintentar NO duplica: una sola tarea", n === 1, String(n));
    await rapida.fill(titulo);
    await rapida.press("Enter");
    await page.waitForTimeout(2000);
    const [{ n: n2b }] = await sql`select count(*)::int as n from work_task where organization_id = ${org} and title = ${titulo}`;
    ok("un alta nueva intencional sí crea otra", n2b === 2, String(n2b));

    console.log("\n== Un error no es un cero (bloque 3) ==");
    // Cada pantalla con SU lectura fallando: se ve el aviso con Reintentar y
    // NO el texto que haría pensar que no hay datos.
    const casos = [
      { ruta: "/settings/team", falla: "**/api/settings/team", nunca: /personas? en tu equipo/, nombre: "Equipo (V-EQ-01)" },
      { ruta: "/lab", falla: "**/api/lab/agents/stats", nunca: null, nombre: "Agentes: estadísticas (V-LAB-02)" },
      { ruta: "/lab", falla: "**/api/lab/assignments", nunca: /Sin asignar/, nombre: "Agentes: etapas (V-LAB-01)" },
      { ruta: "/lab/evaluaciones", falla: "**/api/lab/runs", nunca: /Todavía no pruebas/, nombre: "Pruebas del agente (V-LAB-04)" },
      { ruta: "/trabajo/tareas", falla: "**/api/work/notes", nunca: /Aún no tienes notas/, nombre: "Notas recientes en Tareas (V-TAR-01)" },
      { ruta: "/settings/opt-out", falla: "**/api/settings/messaging", nunca: null, nombre: "Bajas automáticas (V-BAJA-01)" },
      { ruta: "/settings/auto-mensajes", falla: "**/api/settings/auto-replies", nunca: null, nombre: "Mensajes automáticos (V-AUTO-02)" },
      { ruta: "/settings/calendar", falla: "**/api/calendar/availability", nunca: /Sin huecos/, nombre: "Próximos huecos (V-ACAL-01)" },
      { ruta: "/settings/calendar", falla: "**/api/calendar/settings", nunca: null, nombre: "Ajustes de agenda (V-ACAL-02)" },
      { ruta: "/campaigns/metrics", falla: "**/api/campaigns/metrics?*", nunca: null, nombre: "Métricas de campañas (V-CAMP-M01)" },
    ];
    for (const c of casos) {
      await page.route(c.falla, (route) =>
        route.request().method() === "GET" ? route.fulfill({ status: 503, contentType: "application/json", body: '{"error":{"message":"falla simulada"}}' }) : route.continue()
      );
      await page.goto(`${BASE}${c.ruta}`, { timeout: 180000, waitUntil: "domcontentloaded" });
      const aviso = page.getByTestId("load-error").first();
      const hay = await visible(aviso, 60000);
      ok(`${c.nombre}: dice que falló, con Reintentar`, hay && (await aviso.getByRole("button", { name: "Reintentar" }).isVisible()));
      if (c.nunca) ok(`${c.nombre}: no aparenta «vacío»`, !c.nunca.test(await page.locator("main").innerText().catch(() => "")));
      await page.unroute(c.falla);
      if (hay) {
        await aviso.getByRole("button", { name: "Reintentar" }).click();
        ok(`${c.nombre}: Reintentar quita el aviso`, await aviso.waitFor({ state: "detached", timeout: 30000 }).then(() => true, () => false));
      }
    }

    // Notas: la lista de «Notas» no queda bajo «Archivadas» si esa lectura falla (V-NOT-01).
    await page.goto(`${BASE}/trabajo/notas`, { timeout: 180000 });
    await page.getByText(`Nota ${RUN}`).first().waitFor({ timeout: 45000 }).catch(() => {});
    await page.route("**/api/work/notes?archived=1", (route) => route.fulfill({ status: 503, body: "{}" }));
    await page.getByRole("button", { name: "Archivadas" }).click();
    ok("Archivadas con fallo: lo dice con Reintentar", await visible(page.getByTestId("load-error")));
    ok("…y no muestra notas activas como archivadas", (await page.getByText(`Nota ${RUN}`).count()) === 0);
    await page.unroute("**/api/work/notes?archived=1");
  } finally {
    await sql`update organization_module set trabajo = ${antes ?? false} where organization_id = ${org}`;
    await sql.end();
  }

  console.log("\n== Bloque 4: Ventas y recorrido ==");
  const busca = await api("GET", `/api/pipeline/board?take=1&q=${encodeURIComponent(`Tel Viejo ${RUN}`)}`);
  ok("Ventas: la búsqueda va al servidor y encuentra fuera de lo cargado (V-VENT-01)",
    (busca.json?.leads ?? []).some((l) => l.contact?.name === `Tel Viejo ${RUN}`), String(busca.status));
  const chica = await browser.newContext({ viewport: { width: 320, height: 420 }, isMobile: true, hasTouch: true });
  await chica.route("**/api/events*", (r) => r.abort());
  await chica.addCookies((await ctx.cookies()).filter((c) => c.name.includes("session")));
  const tp = await chica.newPage();
  await tp.goto(`${BASE}/pipeline`, { timeout: 180000, waitUntil: "domcontentloaded" });
  await tp.getByTestId("mobile-more-tab").click();
  await tp.getByRole("button", { name: "Recorrido guiado" }).click();
  const tour = tp.getByTestId("tour-dialog");
  await tour.waitFor({ timeout: 30000 });
  await tour.evaluate((el) => (el.scrollTop = el.scrollHeight));
  const xb = await tp.getByRole("button", { name: "Cerrar recorrido" }).boundingBox();
  ok("Recorrido a 320×420: la X sigue a la vista al desplazar (V-AYUDA-02)", !!xb && xb.y >= 0 && xb.y + xb.height <= 420, JSON.stringify(xb));
  let fuera = 0;
  for (let i = 0; i < 10; i++) {
    await tp.keyboard.press(i < 5 ? "Tab" : "Shift+Tab");
    if (!(await tour.evaluate((el) => el.contains(document.activeElement)))) fuera++;
  }
  ok("Recorrido: Tab y Mayús+Tab no se salen de la ventana (V-AYUDA-01)", fuera === 0, String(fuera));
  await tp.keyboard.press("Escape");
  ok("Recorrido: Escape lo cierra", await tour.waitFor({ state: "detached", timeout: 10000 }).then(() => true, () => false));
  await chica.close();

  console.log("\n== Iniciar sesión con el servidor caído (V-LOGIN-01) ==");
  const anon = await browser.newContext();
  const lp = await anon.newPage();
  await lp.route("**/api/auth/sign-in/email", (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await lp.goto(`${BASE}/login`, { timeout: 180000 });
  await lp.getByLabel("Correo").fill(ADMIN.email);
  await lp.getByLabel("Contraseña").fill("lo-que-sea");
  await lp.getByRole("button", { name: "Entrar" }).click();
  const msg = lp.getByRole("alert").filter({ hasText: /servidor|incorrectos/ });
  await msg.first().waitFor({ timeout: 30000 }).catch(() => {});
  const texto = await msg.first().innerText().catch(() => "");
  ok("un 503 NO dice «Correo o contraseña incorrectos»", /No pudimos conectar/.test(texto) && !/incorrectos/.test(texto), texto);
  ok("…y el correo sigue escrito", (await lp.getByLabel("Correo").inputValue()) === ADMIN.email);
  await anon.close();
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} fallas` : "\nTodo bien ✓");
process.exit(failures ? 1 : 0);
