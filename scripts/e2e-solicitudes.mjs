/**
 * Self-test E2E de 053 — Solicitudes de la plataforma. Contra la app real:
 *
 *  1. Una Propietaria pide cambiar de plan → aparece «Nueva» en la bandeja
 *     del operador (con su negocio y su correo).
 *  2. Una Asesora levanta una solicitud de ayuda desde Tutoriales (navegador) →
 *     aparece «Nueva» de tipo Ayuda.
 *  3. El operador la pasa a «En proceso» con una nota y luego a «Resuelta»
 *     desde la pantalla /platform/solicitudes (navegador).
 *  4. Camino infeliz: título corto → 422; un negocio normal ve 404 en
 *     /api/platform/requests y en la pantalla; sin sesión → 401.
 *
 * Uso: app viva con mocks y PLATFORM_ORG_ID = la organización de
 * e2e@vocero.test (corre antes pnpm test:e2e):
 *   node --env-file=.env scripts/e2e-solicitudes.mjs
 * Con SHOTS_DIR=<carpeta> guarda capturas. Re-ejecutable. Sale con 1 si algo falla.
 */
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import postgres from "postgres";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const SHOTS = process.env.SHOTS_DIR ?? null;
const RUN = Date.now().toString().slice(-7);
const ADMIN = { email: "e2e@vocero.test", password: "password-e2e-123", name: "Operador E2E" };
const OWNER = { email: `duena.sol.${RUN}@solicitudes.test`, name: `Dueña Solicitudes ${RUN}` };
const ASESOR = { email: `asesora.sol.${RUN}@solicitudes.test`, name: `Asesora Solicitudes ${RUN}` };
const PASS = "contraseña-de-solicitudes-1";
const ASUNTO = `No me llegan los mensajes ${RUN}`;

let failures = 0;
function ok(name, cond, extra = "") {
  if (cond) console.log(`  OK  ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

const sql = postgres(process.env.DATABASE_URL_SYSTEM || process.env.DATABASE_URL, { max: 2, onnotice: () => {} });
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});

let ips = 0;
async function persona() {
  ips++;
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "es-MX",
    extraHTTPHeaders: { "x-forwarded-for": `10.97.${Number(RUN.slice(-3)) % 256}.${ips}`, origin: BASE },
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

  const alta = await A.call("POST", "/api/platform/organizations", { name: `Negocio Solicitudes ${RUN}`, ownerName: OWNER.name, ownerEmail: OWNER.email, profile: "ultra" });
  const token = String(alta.json?.activationUrl ?? "").split("/").pop();
  ok("alta del negocio", alta.status === 201, JSON.stringify(alta.json));
  ok("activación de la Propietaria", (await A.call("POST", `/api/account-link/${token}`, { password: PASS })).status === 200);
  const O = await persona();
  ok("la Propietaria entra", (await O.entrar(OWNER.email, PASS)).status < 400);
  ok("alta de la Asesora", (await O.call("POST", "/api/settings/team", { name: ASESOR.name, email: ASESOR.email, password: PASS, role: "asesor" })).status === 201);
  const S = await persona();
  ok("la Asesora entra", (await S.entrar(ASESOR.email, PASS)).status < 400);

  console.log("\n== 1 · Cambio de plan → bandeja ==");
  const pedido = await O.call("POST", "/api/usage/plan-request", { plan: "pro", billing: "monthly" });
  ok("la Propietaria pide el plan Pro", pedido.status === 200, JSON.stringify(pedido.json));
  const lista = await A.call("GET", "/api/platform/requests?status=new");
  const plan = lista.json?.requests?.find((r) => r.kind === "plan" && r.fromEmail === OWNER.email);
  ok("aparece «Nueva» de tipo plan, con su negocio y correo", !!plan && plan.status === "new" && plan.orgName === `Negocio Solicitudes ${RUN}`, JSON.stringify(lista.json?.requests?.slice(0, 2)));

  const conexion = await O.call("POST", "/api/settings/whatsapp/connection-request", { kind: "connect", phone: "+52 998 555 0199", use: "business_app" });
  ok("la Propietaria solicita conectar su WhatsApp", conexion.status === 200, JSON.stringify(conexion.json));
  const conLista = await A.call("GET", "/api/platform/requests?status=new");
  const con = conLista.json?.requests?.find((r) => r.kind === "connection" && r.fromEmail === OWNER.email);
  ok("la solicitud de conexión aparece «Nueva» con el número", !!con && String(con.body).includes("998 555 0199"), JSON.stringify(con));

  console.log("\n== 2 · Pedir ayuda desde Tutoriales (navegador) ==");
  const ayuda = await S.pagina("/ayuda");
  ok("la Asesora abre Tutoriales (200)", ayuda.status === 200, String(ayuda.status));
  await ayuda.p.getByTestId("support-request-title").waitFor({ timeout: 90000 });
  await shot(ayuda.p, "solicitudes-1-pedir-ayuda");
  await ayuda.p.getByTestId("support-request-title").fill(ASUNTO);
  await ayuda.p.getByTestId("support-request-body").fill("Desde ayer en la tarde no entra nada.");
  await ayuda.p.getByTestId("support-request-send").click();
  ok("ve la confirmación", await ayuda.p.getByTestId("support-request-sent").waitFor({ timeout: 30000 }).then(() => true, () => false));
  await ayuda.p.close();
  const [fila] = await sql`select id, kind, status, from_email from platform_request where title = ${ASUNTO}`;
  ok("queda guardada como ayuda, nueva, con el correo de la Asesora", fila?.kind === "support" && fila?.status === "new" && fila?.from_email === ASESOR.email, JSON.stringify(fila));

  console.log("\n== 3 · El operador la atiende (navegador) ==");
  const pant = await A.pagina("/platform/solicitudes");
  ok("el operador abre Solicitudes (200)", pant.status === 200, String(pant.status));
  const tarjeta = pant.p.getByTestId(`request-${fila?.id}`);
  await tarjeta.waitFor({ timeout: 90000 });
  ok("la solicitud se ve en «Nuevas»", (await tarjeta.getAttribute("data-status")) === "new");
  await shot(pant.p, "solicitudes-2-bandeja");
  await tarjeta.getByLabel("Nota interna").fill("Lo reviso hoy");
  await pant.p.getByTestId(`request-${fila?.id}-to-in_progress`).click();
  ok("pasa a «En proceso» con su nota", await (async () => {
    for (let i = 0; i < 40; i++) {
      const [r] = await sql`select status, note from platform_request where id = ${fila?.id}`;
      if (r?.status === "in_progress" && r?.note === "Lo reviso hoy") return true;
      await new Promise((r) => setTimeout(r, 300));
    }
    return false;
  })());
  await pant.p.getByTestId("requests-filter-in_progress").click();
  await pant.p.getByTestId(`request-${fila?.id}`).waitFor({ timeout: 30000 });
  await pant.p.getByTestId(`request-${fila?.id}-to-resolved`).click();
  ok("pasa a «Resuelta» con fecha", await (async () => {
    for (let i = 0; i < 40; i++) {
      const [r] = await sql`select status, resolved_at from platform_request where id = ${fila?.id}`;
      if (r?.status === "resolved" && r?.resolved_at) return true;
      await new Promise((r) => setTimeout(r, 300));
    }
    return false;
  })());
  await pant.p.close();

  console.log("\n== 4 · Camino infeliz ==");
  const corto = await S.call("POST", "/api/support-requests", { title: "x" });
  ok("un asunto muy corto → 422", corto.status === 422, String(corto.status));
  ok("un negocio normal: /api/platform/requests → 404", (await O.call("GET", "/api/platform/requests")).status === 404);
  const bloqueada = await O.pagina("/platform/solicitudes");
  ok("…y la pantalla → 404", bloqueada.status === 404, String(bloqueada.status));
  await bloqueada.p.close();
  const anon = await (await persona()).call("POST", "/api/support-requests", { title: "sin sesión" });
  ok("sin sesión → 401", anon.status === 401, String(anon.status));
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
process.exit(failures === 0 ? 1 - 1 : 1);
