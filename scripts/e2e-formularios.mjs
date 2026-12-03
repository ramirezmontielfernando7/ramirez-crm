/**
 * Self-test E2E de 053 — Formularios web (complemento oculto). Contra la app real:
 *
 *  1. Apagado de fábrica: sin el módulo, /formularios y /api/forms son 404 y el
 *     link público (aunque exista) responde «no disponible» / 404.
 *  2. La plataforma lo enciende; la Propietaria crea un formulario DESDE LA
 *     PANTALLA (pregunta de lista, casilla de permiso, etapa) y copia su link.
 *  3. Una persona SIN sesión abre el link, llena y envía → entra como contacto
 *     + lead en la etapa elegida, con permiso («opt_in») y respuestas.
 *  4. La Propietaria ve el envío en «Envíos».
 *  5. Camino infeliz: datos malos → errores por campo y no se guarda nada; la
 *     casilla trampa (robots) no guarda; el mismo WhatsApp otra vez no duplica.
 *  6. Permisos: la Asesora no ve Formularios (403); la Coordinadora sí (200).
 *  7. Apagar el formulario: el link ya no recibe envíos. Apagar el módulo: 404.
 *
 * Uso: app viva con mocks y PLATFORM_ORG_ID = la organización de
 * e2e@vocero.test (corre antes pnpm test:e2e):
 *   node --env-file=.env scripts/e2e-formularios.mjs
 * Con SHOTS_DIR=<carpeta> guarda capturas. Re-ejecutable. Sale con 1 si algo falla.
 */
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import postgres from "postgres";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const SHOTS = process.env.SHOTS_DIR ?? null;
const RUN = Date.now().toString().slice(-7);
const ADMIN = { email: "e2e@vocero.test", password: "password-e2e-123", name: "Operador E2E" };
const OWNER = { email: `duena.form.${RUN}@formularios.test`, name: `Dueña Formularios ${RUN}` };
const COORD = { email: `coord.form.${RUN}@formularios.test`, name: `Coordinadora Formularios ${RUN}` };
const ASESOR = { email: `asesora.form.${RUN}@formularios.test`, name: `Asesora Formularios ${RUN}` };
const PASS = "contraseña-de-formularios-1";
const CACHE_MS = 5500; // la caché de módulos dura 5 s por proceso
const TEL = `99${RUN.padStart(8, "0").slice(-8)}`; // 10 dígitos
const TEL_ID = `52${TEL}`;

let failures = 0;
function ok(name, cond, extra = "") {
  if (cond) console.log(`  OK  ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ""}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, ms = 15000) {
  const fin = Date.now() + ms;
  for (;;) {
    if (await cond().catch(() => false)) return true;
    if (Date.now() > fin) return false;
    await sleep(300);
  }
}

const sql = postgres(process.env.DATABASE_URL_SYSTEM || process.env.DATABASE_URL, { max: 2, onnotice: () => {} });
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});

let ips = 0;
async function persona(viewport = { width: 1440, height: 900 }) {
  ips++;
  const ctx = await browser.newContext({
    viewport,
    locale: "es-MX",
    extraHTTPHeaders: { "x-forwarded-for": `10.98.${Number(RUN.slice(-3)) % 256}.${ips}`, origin: BASE },
  });
  const call = async (method, path, body) => {
    const res = await ctx.request.fetch(`${BASE}${path}`, { method, data: body, failOnStatusCode: false, maxRedirects: 0, timeout: 180000 });
    let json = null;
    try {
      json = await res.json();
    } catch {
      // no es JSON
    }
    return { status: res.status(), json };
  };
  const entrar = (email, password) => call("POST", "/api/auth/sign-in/email", { email, password });
  const pagina = async (path) => {
    const p = await ctx.newPage();
    const r = await p.goto(`${BASE}${path}`, { timeout: 180000 });
    return { p, status: r?.status() ?? 0 };
  };
  return { ctx, call, entrar, pagina };
}
const shot = async (p, name) => {
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` });
};

async function main() {
  const A = await persona();
  console.log("== Setup ==");
  let login = await A.entrar(ADMIN.email, ADMIN.password);
  if (login.status >= 400) {
    await A.call("POST", "/api/auth/sign-up/email", ADMIN);
    login = await A.entrar(ADMIN.email, ADMIN.password);
  }
  ok("el operador entra", login.status < 400, String(login.status));
  execFileSync("node", ["scripts/platform-admin.mjs", "add", "--email", ADMIN.email, "--apply"], { env: process.env, encoding: "utf8" });
  await sql`update platform_admin set failed_reauth = 0, locked_until = null where user_id = (select id from "user" where email = ${ADMIN.email})`;

  const alta = await A.call("POST", "/api/platform/organizations", { name: `Negocio Formularios ${RUN}`, ownerName: OWNER.name, ownerEmail: OWNER.email, profile: "ultra" });
  const orgId = alta.json?.organizationId;
  const token = String(alta.json?.activationUrl ?? "").split("/").pop();
  ok("alta del negocio", alta.status === 201, JSON.stringify(alta.json));
  ok("activación de la Propietaria", (await A.call("POST", `/api/account-link/${token}`, { password: PASS })).status === 200);
  const O = await persona();
  ok("la Propietaria entra", (await O.entrar(OWNER.email, PASS)).status < 400);
  for (const [p, role] of [[COORD, "coordinador"], [ASESOR, "asesor"]]) {
    ok(`alta de ${role}`, (await O.call("POST", "/api/settings/team", { name: p.name, email: p.email, password: PASS, role })).status === 201);
  }
  const C = await persona();
  const S = await persona();
  ok("la Coordinadora entra", (await C.entrar(COORD.email, PASS)).status < 400);
  ok("la Asesora entra", (await S.entrar(ASESOR.email, PASS)).status < 400);

  console.log("\n== 1 · Apagado de fábrica ==");
  const [mod0] = await sql`select formularios from organization_module where organization_id = ${orgId}`;
  ok("el plan Ultra NO enciende Formularios (complemento oculto)", mod0?.formularios === false, JSON.stringify(mod0));
  ok("GET /api/forms → 404", (await O.call("GET", "/api/forms")).status === 404);
  const apagada = await O.pagina("/formularios");
  ok("la página /formularios → 404", apagada.status === 404, String(apagada.status));
  await apagada.p.close();
  const fakeToken = `${orgId}~0123456789abcdef0123456789abcd`;
  ok("el link público de un negocio sin el módulo → 404", (await (await persona()).call("POST", `/api/f/${fakeToken}`, { name: "x", phone: TEL })).status === 404);

  console.log("\n== 2 · La plataforma lo enciende; la Propietaria crea su formulario ==");
  ok("el operador enciende Formularios", (await A.call("POST", `/api/platform/organizations/${orgId}/modules`, { formularios: true })).status === 200);
  await sleep(CACHE_MS);
  ok("la Asesora recibe 403 en /api/forms", (await S.call("GET", "/api/forms")).status === 403);
  ok("la Coordinadora ve Formularios (200)", (await C.call("GET", "/api/forms")).status === 200);

  const pant = await O.pagina("/formularios");
  ok("la Propietaria abre Formularios (200)", pant.status === 200, String(pant.status));
  await pant.p.getByTestId("forms-new").waitFor({ timeout: 90000 });
  await shot(pant.p, "formularios-1-vacio");
  await pant.p.getByTestId("forms-new").click();
  await pant.p.getByTestId("form-editor-name").fill("Página de inicio");
  await pant.p.getByTestId("form-editor-title").fill("Pide tu cotización");
  await pant.p.getByTestId("form-editor-add-field").click();
  await pant.p.getByTestId("form-editor-field-label-0").fill("¿Qué necesitas?");
  await pant.p.getByTestId("form-editor-field-0").locator("select").selectOption("select");
  await pant.p.getByTestId("form-editor-field-0").getByLabel("Opciones").fill("Cotización\nInformes");
  await pant.p.getByTestId("form-editor-field-0").getByText("Obligatoria").click();
  await pant.p.getByLabel(/Casilla de permiso/).fill("Acepto recibir mensajes por WhatsApp");
  await shot(pant.p, "formularios-2-editor");
  await pant.p.getByTestId("form-editor-save").click();
  const listado = await hasta(async () => (await sql`select 1 from web_form where organization_id = ${orgId}`).length === 1, 30000);
  ok("el formulario queda guardado", listado);
  const [form] = await sql`select id, token, fields, consent_text from web_form where organization_id = ${orgId}`;
  ok("con su pregunta de lista y su casilla", form?.fields?.[0]?.type === "select" && form?.fields?.[0]?.required === true && !!form?.consent_text, JSON.stringify(form?.fields));
  const urlMostrada = await pant.p.getByTestId(`form-url-${form?.id}`).textContent({ timeout: 30000 });
  ok("la pantalla muestra el link público", String(urlMostrada).includes(`/f/${form?.token}`), String(urlMostrada));
  await shot(pant.p, "formularios-3-lista");

  console.log("\n== 3 · Una persona sin sesión lo llena ==");
  const visitante = await persona({ width: 390, height: 800 });
  const pub = await visitante.pagina(`/f/${form?.token}`);
  ok("el link público abre sin sesión (200)", pub.status === 200, String(pub.status));
  await pub.p.getByTestId("public-form-title").waitFor({ timeout: 90000 });
  ok("se ve el título y el nombre del negocio", (await pub.p.getByText("Pide tu cotización").count()) === 1 && (await pub.p.getByText(`Negocio Formularios ${RUN}`).count()) >= 1);
  await shot(pub.p, "formularios-4-publico");
  // Camino infeliz primero: nada lleno.
  await pub.p.getByTestId("public-form-submit").click();
  ok("vacío: pide nombre y WhatsApp, sin guardar", await pub.p.getByTestId("public-form-error-name").waitFor({ timeout: 30000 }).then(() => true, () => false));
  ok("…y no se guardó nada", (await sql`select 1 from form_submission where organization_id = ${orgId}`).length === 0);
  await pub.p.getByTestId("public-form-name").fill("Ana López");
  await pub.p.getByTestId("public-form-phone").fill("123");
  await pub.p.getByTestId("public-form-submit").click();
  ok("un WhatsApp inválido se marca", await pub.p.getByTestId("public-form-error-phone").waitFor({ timeout: 30000 }).then(() => true, () => false));
  await pub.p.getByTestId("public-form-phone").fill(`${TEL.slice(0, 3)} ${TEL.slice(3, 6)} ${TEL.slice(6)}`);
  await pub.p.getByTestId(`public-form-${form?.fields?.[0]?.key}`).selectOption("Informes");
  await pub.p.getByTestId("public-form-consent").check();
  await pub.p.getByTestId("public-form-submit").click();
  ok("ve el mensaje de gracias", await pub.p.getByTestId("public-form-done").waitFor({ timeout: 30000 }).then(() => true, () => false));
  await shot(pub.p, "formularios-5-gracias");

  const [contacto] = await sql`select id, name, phone, source, wa_consent, wa_consent_source, ficha from contact where organization_id = ${orgId} and wa_identity = ${TEL_ID}`;
  ok("entra como contacto con su WhatsApp normalizado", contacto?.name === "Ana López" && contacto?.phone === TEL_ID, JSON.stringify(contacto));
  ok("con permiso (opt_in) y la fuente del formulario", contacto?.wa_consent === "opt_in" && /Formulario web/.test(contacto?.wa_consent_source ?? "") && contacto?.source === "otro", JSON.stringify(contacto));
  ok("sus respuestas quedan en la ficha", contacto?.ficha?.["¿Qué necesitas?"] === "Informes", JSON.stringify(contacto?.ficha));
  const [lead] = await sql`select l.stage_id, s.kind from lead l join pipeline_stage s on s.id = l.stage_id where l.organization_id = ${orgId} and l.contact_id = ${contacto?.id}`;
  ok("y entra al embudo como lead (etapa abierta)", lead?.kind === "open", JSON.stringify(lead));
  const [aviso] = await sql`select 1 from team_chat_message where organization_id = ${orgId} and body like '%Nuevo contacto por el formulario%'`;
  ok("el equipo recibe el aviso en Avisos", !!aviso);

  console.log("\n== 4 · La Propietaria ve el envío ==");
  await pant.p.reload();
  await pant.p.getByTestId(`form-view-${form?.id}`).click();
  const caja = pant.p.getByTestId(`form-submissions-${form?.id}`);
  ok("«Envíos» muestra a Ana López con su respuesta", await caja.getByText("Ana López").first().waitFor({ timeout: 30000 }).then(() => true, () => false) && (await caja.getByText("Informes").count()) >= 1);
  await shot(pant.p, "formularios-6-envios");

  console.log("\n== 5 · Camino infeliz ==");
  const anon = await persona();
  const dup = await anon.call("POST", `/api/f/${form?.token}`, { name: "Ana", phone: TEL, [form?.fields?.[0]?.key]: "Cotización" });
  ok("el mismo WhatsApp otra vez entra sin duplicar el contacto", dup.status === 200 && (await sql`select 1 from contact where organization_id = ${orgId} and wa_identity = ${TEL_ID}`).length === 1);
  ok("…ni cambia el nombre que ya tenía", (await sql`select name from contact where id = ${contacto?.id}`)[0]?.name === "Ana López");
  ok("…ni duplica el lead", (await sql`select 1 from lead where organization_id = ${orgId} and contact_id = ${contacto?.id}`).length === 1);
  const antes = (await sql`select 1 from form_submission where organization_id = ${orgId}`).length;
  const robot = await anon.call("POST", `/api/f/${form?.token}`, { name: "Robot", phone: "9981110000", website: "http://spam.example", [form?.fields?.[0]?.key]: "Informes" });
  ok("un robot (casilla trampa) recibe «ok» pero no se guarda nada", robot.status === 200 && (await sql`select 1 from form_submission where organization_id = ${orgId}`).length === antes && (await sql`select 1 from contact where organization_id = ${orgId} and name = 'Robot'`).length === 0);
  const mala = await anon.call("POST", `/api/f/${form?.token}`, { name: "Beto", phone: "9981112233" });
  ok("falta la pregunta obligatoria → 422 con el campo", mala.status === 422 && !!mala.json?.error?.fields?.[form?.fields?.[0]?.key], JSON.stringify(mala.json));
  ok("un token inventado → 404", (await anon.call("POST", `/api/f/${orgId}~aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`, { name: "x", phone: TEL })).status === 404);
  ok("un token mal formado → 404", (await anon.call("POST", `/api/f/loquesea`, { name: "x", phone: TEL })).status === 404);
  ok("la Coordinadora puede crear formularios (manage)", (await C.call("POST", "/api/forms", { name: "De la coordinadora", title: "Hola" })).status === 201);
  ok("la Asesora no (403)", (await S.call("POST", "/api/forms", { name: "x", title: "y" })).status === 403);
  ok("una pregunta con clave reservada se rechaza (422)", (await O.call("POST", "/api/forms", { name: "x", title: "y", fields: [{ key: "phone", label: "Tel", type: "text", required: false }] })).status === 422);

  console.log("\n== 6 · Apagar el formulario y el módulo ==");
  ok("la Propietaria apaga el formulario", (await O.call("PATCH", `/api/forms/${form?.id}`, { name: "Página de inicio", title: "Pide tu cotización", fields: form?.fields, consentText: form?.consent_text, active: false })).status === 200);
  ok("apagado: el link ya no recibe envíos (404)", (await anon.call("POST", `/api/f/${form?.token}`, { name: "Tarde", phone: "9981119999", [form?.fields?.[0]?.key]: "Informes" })).status === 404);
  const cerrada = await visitante.pagina(`/f/${form?.token}`);
  ok("…y la página dice «no disponible»", await cerrada.p.getByText("Este formulario no está disponible").waitFor({ timeout: 30000 }).then(() => true, () => false));
  await shot(cerrada.p, "formularios-7-no-disponible");
  await O.call("PATCH", `/api/forms/${form?.id}`, { name: "Página de inicio", title: "Pide tu cotización", fields: form?.fields, consentText: form?.consent_text, active: true });
  ok("el operador apaga el módulo", (await A.call("POST", `/api/platform/organizations/${orgId}/modules`, { formularios: false })).status === 200);
  await sleep(CACHE_MS);
  ok("sin el módulo: el link público → 404", (await anon.call("POST", `/api/f/${form?.token}`, { name: "x", phone: "9981118888", [form?.fields?.[0]?.key]: "Informes" })).status === 404);
  ok("…y /api/forms → 404", (await O.call("GET", "/api/forms")).status === 404);
}

try {
  await main();
} catch (err) {
  failures++;
  console.log("  FAIL excepción:", err);
} finally {
  await browser.close();
  await sql.end();
}
console.log(failures === 0 ? "\nTodo en verde" : `\n${failures} falla(s)`);
process.exit(failures === 0 ? 0 : 1);
