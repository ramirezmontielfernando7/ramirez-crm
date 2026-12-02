/**
 * Self-test E2E de PR C — «Controles» del agente (temas, horario, audiencia).
 * Contra la app real con mocks (wa-mock + ai-mock).
 *
 *  1. Línea base: sin controles, un cliente nuevo recibe respuesta.
 *  2. Temas que no toca: el cliente que los menciona pasa a una persona
 *     (handoff 'modelo'); uno que no, recibe respuesta.
 *  3. Horario: «solo con el negocio abierto» calla si el negocio está cerrado
 *     y contesta si está abierto; «solo cerrado» al revés.
 *  4. Audiencia: «solo contactos nuevos» calla ante quien ya recibió un
 *     mensaje de una persona; «solo de anuncio» calla sin anuncio y contesta con él.
 *  5. Publicar guarda los controles; versiones viejas sin controles se leen abiertas.
 *  6. Pantalla (navegador real): sección «Controles», agregar un tema, 390 px sin scroll horizontal.
 *
 * Uso: app viva con WA_MOCK_ENABLED=true y los mocks:
 *   node --env-file=.env scripts/e2e-controles-agente.mjs
 */
import postgres from "postgres";
import { chromium } from "playwright";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const RUN = Date.now().toString().slice(-7);
const ADMIN = { email: "e2e@vocero.test", password: "password-e2e-123", name: "Operador E2E" };
const PN = `PN-E2E-CTRL-${RUN}`;
const SHOTS = process.env.E2E_SHOTS_DIR ?? null;

let failures = 0;
let checks = 0;
const fallas = [];
function ok(name, cond, extra = "") {
  checks++;
  if (cond) console.log(`  OK  ${name}`);
  else {
    failures++;
    fallas.push(name);
    console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ""}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, ms = 30000) {
  const fin = Date.now() + ms;
  for (;;) {
    if (await cond()) return true;
    if (Date.now() > fin) return false;
    await sleep(500);
  }
}

const sql = postgres(process.env.DATABASE_URL_SYSTEM || process.env.DATABASE_URL, { max: 2, onnotice: () => {} });

let cookie = "";
async function api(path, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      origin: BASE,
      "x-forwarded-for": `10.43.${Number(RUN.slice(-3)) % 256}.9`,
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
const post = (path, body) => api(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
const put = (path, body) => api(path, { method: "PUT", body: JSON.stringify(body) });

const DIAS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const horario = (abierto) => Object.fromEntries(DIAS.map((d) => [d, { open: abierto, from: "00:00", to: "23:59" }]));

async function main() {
  console.log("== Setup ==");
  let login = await post("/api/auth/sign-in/email", { email: ADMIN.email, password: ADMIN.password });
  if (login.status >= 400) {
    await post("/api/auth/sign-up/email", ADMIN);
    login = await post("/api/auth/sign-in/email", { email: ADMIN.email, password: ADMIN.password });
  }
  ok("el Propietario entra", login.status < 400, String(login.status));
  const [{ organization_id: org } = {}] = await sql`
    select m.organization_id from member m join "user" u on u.id = m.user_id where u.email = ${ADMIN.email}`;
  ok("su organización existe", Boolean(org));
  const [cred] = await sql`select phone_number_id from meta_credentials where organization_id = ${org} limit 1`;
  let pn = cred?.phone_number_id;
  if (!pn) {
    const conn = await put("/api/settings/whatsapp", { wabaId: `WABA-E2E-CTRL-${RUN}`, phoneNumberId: PN, token: "tok-e2e-ctrl" });
    ok("conectar WhatsApp de prueba", conn.status < 400, conn.text.slice(0, 200));
    pn = PN;
  }
  const perfil = (await api("/api/agent/profile")).json?.profile;
  const encendidoAntes = Boolean(perfil?.enabled);
  await put("/api/agent/profile", { enabled: true });
  await put("/api/agent/pause", { paused: false });
  const general = ((await api("/api/lab/agents")).json?.agents ?? []).find((a) => a.isGeneral);
  ok("hay agente general", Boolean(general?.id));
  await put(`/api/lab/agents/${general?.id}/pause`, { paused: false });
  const base = (await api(`/api/lab/agents/${general?.id}`)).json?.agent?.draft;
  const formulario = {
    displayName: base?.displayName ?? null,
    tone: base?.tone ?? null,
    greeting: base?.greeting ?? null,
    instructions: base?.instructions ?? null,
    escalationRules: base?.escalationRules ?? null,
    useSharedKb: true,
    docSources: base?.docSources ?? { mode: "all" },
  };
  const ajustesAntes = (await api("/api/settings/auto-replies")).json?.settings;
  const ajustes = (patch) => ({
    ...ajustesAntes,
    welcomeEnabled: false,
    awayEnabled: false,
    forgottenAlertHours: null,
    ...patch,
  });
  await put("/api/settings/auto-replies", ajustes({ hours: horario(true) }));

  const publicar = async (controls) => {
    const g = await put(`/api/lab/agents/${general?.id}/draft`, { ...formulario, controls });
    const p = await post(`/api/lab/agents/${general?.id}/publish`);
    return { g, p };
  };

  let n = 0;
  /** Un cliente escribe; devuelve su tel, la respuesta (si hubo) y su fila. */
  const escribe = async ({ texto = "hola, ¿qué ofrecen?", espera, antes, referral } = {}) => {
    n++;
    const tel = `52155${RUN}${String(n).padStart(2, "0")}`;
    await api("/api/dev/wa-mock/outbox", { method: "DELETE" });
    if (antes) await antes(tel);
    await post("/api/dev/wa-mock/inbound", { phoneNumberId: pn, from: tel, name: `Cliente Ctrl ${RUN}-${n}`, text: texto, waMessageId: `wamid.ctrl.${RUN}.${n}`, ...(referral ? { referral } : {}) });
    let respuesta = null;
    await hasta(async () => {
      respuesta = ((await api("/api/dev/wa-mock/outbox")).json?.outbox ?? []).find((o) => o.to === tel) ?? null;
      return respuesta;
    }, espera ? 45000 : 9000);
    const [fila] = await sql`
      select cv.id as conversation_id, cv.handoff_at, cv.handoff_reason, cv.ai_enabled
      from contact c join conversation cv on cv.contact_id = c.id and not cv.is_test
      where c.organization_id = ${org} and c.wa_identity = ${tel}`;
    return { tel, respuesta, fila };
  };

  try {
    console.log("\n== 1. Línea base ==");
    const p0 = await publicar({ avoidTopics: [], audience: "all", hours: "always" });
    ok("publicar sin controles → 200", p0.p.status === 200, p0.p.text.slice(0, 200));
    const b = await escribe({ espera: true });
    ok("sin controles, un cliente nuevo recibe respuesta", Boolean(b.respuesta), JSON.stringify(b.fila));

    console.log("\n== 2. Temas que no toca ==");
    const p1 = await publicar({ avoidTopics: ["reembolsos", "precios de mayoreo"], audience: "all", hours: "always" });
    ok("los temas se guardan al publicar", JSON.stringify(p1.p.json?.agent?.published?.controls?.avoidTopics) === JSON.stringify(["reembolsos", "precios de mayoreo"]), p1.p.text.slice(0, 300));
    const t1 = await escribe({ texto: "¿Hacen REEMBOLSOS si no me gusta?" });
    // El aviso sale antes de que se marque el traspaso: espera a que quede.
    await hasta(async () => {
      const [f] = await sql`select handoff_reason from conversation where id = ${t1.fila?.conversation_id}`;
      return f?.handoff_reason;
    }, 20000);
    const [t1b] = await sql`select handoff_at, handoff_reason from conversation where id = ${t1.fila?.conversation_id}`;
    ok("quien toca un tema pasa a una persona (handoff 'modelo')", t1b?.handoff_reason === "modelo" && t1b?.handoff_at !== null, JSON.stringify(t1b));
    const t2 = await escribe({ texto: "hola, ¿qué ofrecen?", espera: true });
    ok("quien no lo toca sigue recibiendo respuesta", Boolean(t2.respuesta) && t2.fila?.handoff_at === null, JSON.stringify(t2.fila));

    console.log("\n== 3. Horario ==");
    await publicar({ avoidTopics: [], audience: "all", hours: "open" });
    const h1 = await escribe({ espera: true });
    ok("«solo abierto» con el negocio abierto: contesta", Boolean(h1.respuesta), JSON.stringify(h1.fila));
    await put("/api/settings/auto-replies", ajustes({ hours: horario(false) }));
    const h2 = await escribe();
    ok("«solo abierto» con el negocio cerrado: el agente calla", h2.respuesta === null && h2.fila?.handoff_at === null && h2.fila?.ai_enabled === true, JSON.stringify(h2));
    await publicar({ avoidTopics: [], audience: "all", hours: "closed" });
    const h3 = await escribe({ espera: true });
    ok("«solo cerrado» con el negocio cerrado: contesta", Boolean(h3.respuesta), JSON.stringify(h3.fila));
    await put("/api/settings/auto-replies", ajustes({ hours: horario(true) }));
    const h4 = await escribe();
    ok("«solo cerrado» con el negocio abierto: calla", h4.respuesta === null, JSON.stringify(h4.respuesta));

    console.log("\n== 4. A quién atiende ==");
    await publicar({ avoidTopics: [], audience: "new", hours: "always" });
    const a1 = await escribe({ espera: true });
    ok("«solo nuevos»: un contacto nuevo recibe respuesta", Boolean(a1.respuesta), JSON.stringify(a1.fila));
    const a2 = await escribe({
      antes: async (tel) => {
        // Alguien del equipo ya le escribió a este contacto.
        const ct = `ct_ctrl${RUN}${n}`;
        const cv = `cv_ctrl${RUN}${n}`;
        await sql`insert into contact (id, organization_id, wa_identity, phone, name) values (${ct}, ${org}, ${tel}, ${tel}, ${`Cliente Ctrl ${RUN}-${n}`})`;
        await sql`insert into conversation (id, organization_id, contact_id, last_message_at) values (${cv}, ${org}, ${ct}, now() - interval '2 days')`;
        await sql`insert into message (id, organization_id, conversation_id, direction, type, text, status, origin, wa_message_id, created_at)
          values (${`msg_ctrl${RUN}${n}`}, ${org}, ${cv}, 'out', 'text', 'Hola, soy Ana del equipo', 'delivered', 'operator', ${`wamid.ctrlprev.${RUN}.${n}`}, now() - interval '2 days')`;
      },
    });
    ok("«solo nuevos»: quien ya recibió un mensaje de una persona NO lo atiende el agente", a2.respuesta === null, JSON.stringify(a2.respuesta));

    await publicar({ avoidTopics: [], audience: "ads", hours: "always" });
    const d1 = await escribe();
    ok("«solo anuncios»: sin anuncio, el agente calla", d1.respuesta === null && d1.fila?.handoff_at === null, JSON.stringify(d1));
    const d2 = await escribe({
      espera: true,
      referral: { source_url: `https://fb.me/ctrl-${RUN}`, source_id: `12099${RUN}`, source_type: "ad", headline: "Taller", body: "Cupo limitado", media_type: "image", ctwa_clid: `clid-ctrl-${RUN}` },
    });
    ok("«solo anuncios»: quien llega de un anuncio recibe respuesta", Boolean(d2.respuesta), JSON.stringify(d2.fila));

    console.log("\n== 5. Versiones viejas y límites ==");
    const mal = await put(`/api/lab/agents/${general?.id}/draft`, { ...formulario, controls: { avoidTopics: [], audience: "otro", hours: "always" } });
    ok("un valor inválido se rechaza (4xx)", mal.status === 400 || mal.status === 422, String(mal.status));
    const sinControles = await put(`/api/lab/agents/${general?.id}/draft`, { ...formulario });
    ok("un formulario sin controles (cliente viejo) se acepta y queda abierto", sinControles.status === 200 && sinControles.json?.agent?.draft?.controls?.audience === "all", sinControles.text.slice(0, 200));
    await publicar({ avoidTopics: [], audience: "all", hours: "always" });

    console.log("\n== 6. Pantalla ==");
    const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
    try {
      const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
      page.setDefaultTimeout(60000);
      await page.goto(`${BASE}/login`);
      await page.fill("input[type=email]", ADMIN.email);
      await page.fill("input[type=password]", ADMIN.password);
      await page.keyboard.press("Enter");
      await page.waitForURL((u) => !u.pathname.startsWith("/login"));
      await page.goto(`${BASE}/lab/agents/${general?.id}?modo=formulario`);
      const panel = page.getByTestId("agent-controls");
      await panel.waitFor();
      ok("el formulario del agente muestra «Controles»", (await panel.count()) === 1);
      await page.getByLabel("Temas que el agente no toca").fill("garantías extendidas");
      await page.getByRole("button", { name: "Agregar" }).click();
      ok("agregar un tema lo muestra como etiqueta", (await page.getByRole("list", { name: "Temas que no toca" }).innerText()).includes("garantías extendidas"));
      await page.getByLabel("Horario en que contesta").selectOption("open");
      await page.getByLabel("A quién atiende").selectOption("ads");
      if (SHOTS) await panel.screenshot({ path: `${SHOTS}/controles-escritorio.png` });
      await page.getByRole("button", { name: "Quitar el tema garantías extendidas" }).click();
      ok("quitar el tema lo borra", (await page.getByRole("list", { name: "Temas que no toca" }).count()) === 0);

      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${BASE}/lab/agents/${general?.id}?modo=formulario`);
      await page.getByTestId("agent-controls").waitFor();
      const sinScroll = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
      ok("a 390 px no hay scroll horizontal", sinScroll);
      if (SHOTS) await page.getByTestId("agent-controls").screenshot({ path: `${SHOTS}/controles-movil.png` });
    } finally {
      await browser.close();
    }
  } finally {
    await publicar({ avoidTopics: [], audience: "all", hours: "always" });
    await put("/api/settings/auto-replies", ajustesAntes);
    await put("/api/agent/profile", { enabled: encendidoAntes });
  }
}

try {
  await main();
} catch (err) {
  failures++;
  console.error("ERROR", err);
} finally {
  await sql.end();
}
console.log(`\n${checks - failures}/${checks} verificaciones OK`);
if (failures > 0) {
  console.log("Fallaron:\n - " + fallas.join("\n - "));
  process.exit(1);
}
