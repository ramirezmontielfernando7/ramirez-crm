/**
 * Self-test E2E de 050 — «Aprender de mis chats» (tests/e2e/us-aprendizaje.md).
 * Contra la app real con mocks (wa-mock + ai-mock).
 *
 *  1. Chats reales (wa-mock) donde una PERSONA del equipo contestó: una
 *     pregunta de envíos, una de precio y una objeción.
 *  2. Encender «Aprender de mis chats» → la pasada termina sola y «Lo que
 *     aprendí» trae la pregunta de envíos (activa), la objeción y el estilo;
 *     la de precio queda «Por confirmar».
 *  3. El agente (vista previa del Laboratorio) USA lo aprendido activo y NO
 *     lo pendiente; al confirmarlo, ya lo usa y sale de la lista.
 *  4. Una segunda pasada no duplica (solo lee lo nuevo).
 *  5. Camino infeliz: un lote que el proveedor devuelve sin JSON deja aviso
 *     y la app sigue; apagado, «Aprender ahora» responde 409.
 *  6. Pantalla (navegador real): /lab/aprendizaje muestra lo aprendido, sin
 *     scroll horizontal en 390 px.
 *
 * Uso: app viva con WA_MOCK_ENABLED=true y los mocks:
 *   node --env-file=.env scripts/e2e-aprendizaje.mjs
 * Re-ejecutable. Sale con 1 si algo falla.
 */
import postgres from "postgres";
import { chromium } from "playwright";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const RUN = Date.now().toString().slice(-6);
const ADMIN = { email: "e2e@vocero.test", password: "password-e2e-123", name: "Operador E2E" };
const SHOTS = process.env.E2E_SHOTS_DIR ?? null;

let failures = 0;
let checks = 0;
function ok(name, cond, extra = "") {
  checks++;
  if (cond) console.log(`  OK  ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ""}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, ms = 60000) {
  const fin = Date.now() + ms;
  for (;;) {
    if (await cond()) return true;
    if (Date.now() > fin) return false;
    await sleep(500);
  }
}

const sql = postgres(process.env.DATABASE_URL_SYSTEM || process.env.DATABASE_URL, { max: 2, onnotice: () => {} });

let cookie = "";
const ip = `10.50.${Number(RUN.slice(-3)) % 256}.9`;
async function api(path, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(typeof init.body === "string" ? { "content-type": "application/json" } : {}),
      origin: BASE,
      "x-forwarded-for": ip,
      ...(cookie ? { cookie } : {}),
      ...(init.headers ?? {}),
    },
    redirect: "manual",
  });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // no es JSON
  }
  return { status: res.status, json, text };
}
const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body ?? {}) });
const put = (path, body) => api(path, { method: "PUT", body: JSON.stringify(body) });

async function entrar() {
  let r;
  for (let i = 0; i < 10; i++) {
    r = await post("/api/auth/sign-in/email", { email: ADMIN.email, password: ADMIN.password });
    if (r.status !== 429) break;
    await sleep(3000);
  }
  if (r.status >= 400) {
    await post("/api/auth/sign-up/email", ADMIN);
    r = await post("/api/auth/sign-in/email", { email: ADMIN.email, password: ADMIN.password });
  }
  return r.status < 400;
}

const canonico = (tel) => tel.replace(/^521/, "52");
async function conversacionDe(tel) {
  return ((await api("/api/conversations")).json?.conversations ?? []).find((c) => c.contact.phone === canonico(tel)) ?? null;
}

/** Un chat real: el cliente pregunta (wa-mock) y una persona del equipo contesta (Bandeja). */
async function chat(pn, n, pregunta, respuesta) {
  const tel = `521462${RUN}${n}`;
  await post("/api/dev/wa-mock/inbound", { phoneNumberId: pn, from: tel, name: `Cliente Aprende ${RUN}-${n}`, text: pregunta, waMessageId: `wamid.apr.${RUN}.${n}` });
  let conv = null;
  await hasta(async () => (conv = await conversacionDe(tel)) !== null, 20000);
  const r = await post(`/api/conversations/${conv?.id}/messages`, { text: respuesta });
  return r.status < 400;
}

const estado = async () => (await api("/api/lab/learning")).json;
async function esperarPasada(antes) {
  await hasta(async () => {
    const e = (await estado())?.learning;
    return e && e.status !== "running" && e.lastRunAt && e.lastRunAt !== antes;
  });
  return estado();
}

async function main() {
  console.log("== Setup ==");
  ok("el Propietario entra", await entrar());
  const [{ organization_id: org } = {}] = await sql`
    select m.organization_id from member m join "user" u on u.id = m.user_id where u.email = ${ADMIN.email}`;
  ok("su organización existe", Boolean(org));
  // Re-ejecutable: lo que dejó una corrida anterior (SQL de sistema: limpieza de la prueba).
  await sql`delete from kb_entry where organization_id = ${org} and (origin = 'learned' or question like '%Mérida%' or question like '%plan Pro%' or question like '%chocolate%')`;
  await sql`delete from ai_learning where organization_id = ${org}`;
  // Solo los chats de esta corrida: los anteriores ya quedan «viejos» para la marca.
  await sql`insert into ai_learning (organization_id, enabled, watermark_at) values (${org}, false, now())`;
  const [cred] = await sql`select phone_number_id from meta_credentials where organization_id = ${org} limit 1`;
  let pn = cred?.phone_number_id;
  if (!pn) {
    pn = `PN-E2E-APR-${RUN}`;
    const conn = await put("/api/settings/whatsapp", { wabaId: `WABA-E2E-APR-${RUN}`, phoneNumberId: pn, token: "tok-e2e-apr" });
    ok("conectar WhatsApp de prueba", conn.status < 400, conn.text.slice(0, 200));
  }
  const agenteAntes = (await api("/api/agent/profile")).json?.profile?.enabled;
  await put("/api/agent/profile", { enabled: false }); // que la IA no conteste estos chats

  try {
    console.log("\n== 1. Chats reales atendidos por una persona ==");
    ok("chat de envíos", await chat(pn, 1, "Hola, ¿hacen envíos a Mérida?", "Sí, enviamos a Mérida por paquetería y llega en 2 días."));
    ok("chat de precio", await chat(pn, 2, "¿Cuánto cuesta el plan Pro?", "El plan Pro cuesta $1,999 al mes con IVA."));
    ok("chat con objeción", await chat(pn, 3, "Está caro para mí", "Te entiendo: con el plan Pro dejas de perder clientes por contestar tarde."));

    console.log("\n== 2. Encender y aprender ==");
    const on = await put("/api/lab/learning", { enabled: true });
    ok("encender → 200", on.status === 200 && on.json?.enabled === true, on.text.slice(0, 200));
    const tras = await esperarPasada(null);
    const entries = tras?.entries ?? [];
    const envios = entries.find((e) => /Mérida/.test(e.question ?? ""));
    const precio = entries.find((e) => /plan Pro/.test(e.question ?? "") && e.kind === "qa" && !/caro/.test(e.question ?? ""));
    const objecion = entries.find((e) => /caro/.test(e.question ?? ""));
    const estilo = entries.find((e) => e.kind === "block");
    ok("aprendió la pregunta de envíos con la respuesta del equipo", envios?.status === "active" && /paquetería/.test(envios?.answer ?? ""), JSON.stringify(entries).slice(0, 400));
    ok("la de precio queda «Por confirmar»", precio?.status === "pending", JSON.stringify(precio ?? null));
    ok("aprendió la objeción", Boolean(objecion) && /Si el cliente dice/.test(objecion?.question ?? ""), JSON.stringify(objecion ?? null));
    ok("aprendió el estilo (un bloque)", Boolean(estilo) && /Tratamos a los clientes de tú/.test(estilo?.content ?? ""), JSON.stringify(estilo ?? null));
    ok("el estado dice cuántos chats leyó", tras?.learning?.progress?.total >= 3 && tras?.learning?.lastError === null, JSON.stringify(tras?.learning));

    console.log("\n== 3. El agente usa lo activo y no lo pendiente ==");
    const general = ((await api("/api/lab/agents")).json?.agents ?? []).find((a) => a.isGeneral);
    const preguntar = () => post("/api/lab/preview", { agentId: general?.id, config: { displayName: "", useSharedKb: true }, history: [], message: "¿hacen envíos?" });
    const p1 = (await preguntar()).json?.debug?.kbEntryIds ?? [];
    ok("el agente lee lo aprendido sobre envíos", p1.includes(envios?.id), JSON.stringify(p1));
    ok("…y NO el precio sin confirmar", !p1.includes(precio?.id));
    const conf = await api(`/api/kb/${precio?.id}`, { method: "PATCH", body: JSON.stringify({}) });
    ok("confirmar el precio → 200", conf.status === 200, conf.text.slice(0, 200));
    const p2 = (await preguntar()).json?.debug?.kbEntryIds ?? [];
    ok("confirmado, el agente ya lo usa", p2.includes(precio?.id), JSON.stringify(p2));
    ok("…y pasa a ser del dueño (sale de «Lo que aprendí»)", !((await estado())?.entries ?? []).some((e) => e.id === precio?.id));

    console.log("\n== 4. Otra pasada no duplica ==");
    const antes = (await estado())?.learning?.lastRunAt;
    const otra = await post("/api/lab/learning/run");
    ok("«Aprender ahora» → 202", otra.status === 202, otra.text.slice(0, 200));
    const tras2 = await esperarPasada(antes);
    ok("sin chats nuevos, nada se duplica", (tras2?.entries ?? []).filter((e) => /Mérida/.test(e.question ?? "")).length === 1, JSON.stringify(tras2?.entries?.map((e) => e.question)));

    console.log("\n== 4b. Un chat que tomó el equipo se aprende sin esperar al día ==");
    const quieto = await post("/api/dev/learning-tick");
    const tras4 = await estado();
    ok("sin traspasos nuevos, la revisión de cada hora no relee nada", quieto.status === 200 && tras4?.learning?.lastRunAt === tras2?.learning?.lastRunAt, JSON.stringify(quieto.json));
    ok("chat tomado por una persona", await chat(pn, 5, "¿Dan factura?", "Sí, damos factura electrónica al momento."));
    const conv5 = await conversacionDe(`521462${RUN}5`);
    // Simula el paso del tiempo: el traspaso fue hace 90 min y el chat lleva 1 h quieto.
    await sql`update conversation set handoff_at = now() at time zone 'utc' - interval '90 minutes', last_message_at = now() at time zone 'utc' - interval '1 hour' where organization_id = ${org} and id = ${conv5?.id}`;
    await sql`update ai_learning set last_run_at = now() at time zone 'utc' - interval '2 hours', watermark_at = now() at time zone 'utc' - interval '3 hours' where organization_id = ${org}`;
    const antes4 = (await estado())?.learning?.lastRunAt;
    const tick = await post("/api/dev/learning-tick");
    ok("la revisión de cada hora lanza la pasada por el traspaso", tick.status === 200 && tick.json?.started >= 1, JSON.stringify(tick.json));
    const tras5 = await esperarPasada(antes4);
    ok("…y aprende lo que contestó el equipo", (tras5?.entries ?? []).some((e) => /factura/i.test(e.question ?? "") && /electrónica/.test(e.answer ?? "")), JSON.stringify(tras5?.entries?.map((e) => e.question)));
    ok("…sin duplicar lo que ya sabía", (tras5?.entries ?? []).filter((e) => /Mérida/.test(e.question ?? "")).length === 1);

    console.log("\n== 4c. Aprender de mi sitio web ==");
    const sitio = await post("/api/lab/learning/website", { url: `${BASE}/api/dev/sitio-mock` });
    ok("leer el sitio → 200", sitio.status === 200, sitio.text.slice(0, 300));
    ok("leyó la portada y la página del MISMO sitio (no el otro dominio)", sitio.json?.pages === 2, JSON.stringify(sitio.json));
    const tras6 = (await estado())?.entries ?? [];
    const ubic = tras6.find((e) => /ubicados/.test(e.question ?? ""));
    const choco = tras6.find((e) => /chocolate/.test(e.question ?? ""));
    ok("aprendió dónde están", ubic?.status === "active" && /Tulum/.test(ubic?.answer ?? ""), JSON.stringify(ubic ?? null));
    ok("el precio del sitio queda «Por confirmar»", choco?.status === "pending", JSON.stringify(choco ?? null));
    ok("no leyó el texto de los scripts", !tras6.some((e) => /no debe leerse/.test(e.question ?? "")));
    const otraVez = await post("/api/lab/learning/website", { url: `${BASE}/api/dev/sitio-mock` });
    ok("leerlo otra vez no duplica", otraVez.json?.created === 0, JSON.stringify(otraVez.json));
    const malo = await post("/api/lab/learning/website", { url: "ftp://algo" });
    ok("una dirección inválida → 400", malo.status === 400, String(malo.status));
    const noHay = await post("/api/lab/learning/website", { url: `${BASE}/api/dev/sitio-mock/no-existe` });
    ok("una página que no existe → 422 con mensaje claro", noHay.status === 422 && /No pude abrir/.test(noHay.text), noHay.text.slice(0, 200));

    console.log("\n== 5. Caminos infelices ==");
    ok("chat que hace fallar al proveedor", await chat(pn, 4, "FALLA-APRENDER ¿y los domingos?", "Los domingos cerramos."));
    const antes3 = (await estado())?.learning?.lastRunAt;
    await post("/api/lab/learning/run");
    const tras3 = await esperarPasada(antes3);
    ok("el lote fallido deja aviso y la app sigue", Boolean(tras3?.learning?.lastError) && tras3?.learning?.status !== "running", JSON.stringify(tras3?.learning));
    ok("…y lo aprendido antes sigue ahí", (tras3?.entries ?? []).some((e) => e.id === envios?.id));
    await put("/api/lab/learning", { enabled: false });
    const apagado = await post("/api/lab/learning/run");
    ok("apagado, «Aprender ahora» → 409", apagado.status === 409, String(apagado.status));

    console.log("\n== 6. Pantalla ==");
    await put("/api/lab/learning", { enabled: true });
    await hasta(async () => (await estado())?.learning?.status !== "running", 30000);
    const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
    try {
      for (const [w, h, nombre] of [[1440, 900, "escritorio"], [390, 844, "celular"]]) {
        const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: SHOTS ? 2 : 1 });
        const page = await ctx.newPage();
        await page.goto(`${BASE}/login`);
        await page.fill("input[type=email]", ADMIN.email);
        await page.fill("input[type=password]", ADMIN.password);
        await page.press("input[type=password]", "Enter");
        await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
        await page.goto(`${BASE}/lab/aprendizaje`);
        await page.getByRole("heading", { name: "Aprender de mis chats" }).waitFor({ timeout: 20000 });
        ok(`(${nombre}) vive dentro del agente general, en su pestaña «Aprendizaje»`, /\/lab\/agents\//.test(page.url()) && (await page.getByRole("button", { name: "Aprendizaje", pressed: true }).count()) === 1, page.url());
        const texto = await page.textContent("body");
        ok(`(${nombre}) la pantalla muestra lo aprendido`, /Lo que aprendí/.test(texto ?? "") && /Mérida/.test(texto ?? ""));
        const scroll = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
        ok(`(${nombre}) sin scroll horizontal`, !scroll);
        ok(`(${nombre}) se ve la tarjeta del sitio web`, /Aprender de mi sitio web/.test(texto ?? ""));
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/aprendizaje-${nombre}.png`, fullPage: false });
        if (nombre === "escritorio") {
          await page.goto(`${BASE}/lab`);
          const fila = page.locator('[data-principal="true"]');
          await fila.waitFor({ timeout: 20000 }).catch(() => {});
          ok("en «Mis agentes» el principal se distingue (etiqueta «Principal»)", (await fila.count()) === 1 && /principal/i.test(await fila.innerText()));
          if (SHOTS) await page.screenshot({ path: `${SHOTS}/mis-agentes-principal.png`, fullPage: false });
          // «Mejorar esta respuesta» en la vista previa del agente general.
          const gen = ((await api("/api/lab/agents")).json?.agents ?? []).find((a) => a.isGeneral);
          await page.goto(`${BASE}/lab/agents/${gen?.id}`);
          const caja = page.getByPlaceholder("Escribe un mensaje de prueba…");
          await caja.waitFor({ timeout: 20000 });
          await caja.fill("¿Tienen estacionamiento?");
          await caja.press("Enter");
          const mejorar = page.getByRole("button", { name: "Mejorar esta respuesta" });
          await mejorar.waitFor({ timeout: 30000 });
          await mejorar.click();
          await page.getByLabel("¿Cómo debió contestar?").fill("Sí, tenemos estacionamiento gratis para clientes.");
          if (SHOTS) await page.screenshot({ path: `${SHOTS}/mejorar-respuesta.png`, fullPage: false });
          await page.getByRole("button", { name: "Guardar", exact: true }).click();
          await page.getByText("Guardado. Tu agente ya contesta así.").waitFor({ timeout: 15000 });
          const suyo = ((await api(`/api/kb?agentId=${gen?.id}`)).json?.entries ?? []).find((e) => /estacionamiento/.test(e.question ?? ""));
          ok("«Mejorar esta respuesta» guarda la respuesta del dueño en su agente", /gratis/.test(suyo?.answer ?? "") && suyo?.origin === "manual", JSON.stringify(suyo ?? null));
          const usa = (await post("/api/lab/preview", { agentId: gen?.id, config: { displayName: "", useSharedKb: true }, history: [], message: "¿Tienen estacionamiento?" })).json?.debug?.kbEntryIds ?? [];
          ok("…y el agente ya la usa", usa.includes(suyo?.id), JSON.stringify(usa));
          if (suyo?.id) await api(`/api/kb/${suyo.id}`, { method: "DELETE" });
        }
        await ctx.close();
      }
    } finally {
      await browser.close();
    }
  } finally {
    await put("/api/lab/learning", { enabled: false });
    await put("/api/agent/profile", { enabled: Boolean(agenteAntes) });
  }

  console.log(`\n${checks - failures}/${checks} OK`);
  await sql.end();
  process.exit(failures ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  await sql.end().catch(() => {});
  process.exit(1);
});
