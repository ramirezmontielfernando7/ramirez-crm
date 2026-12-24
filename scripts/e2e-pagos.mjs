/**
 * Self-test E2E de 051 — Pagos con Stripe (complemento oculto). Contra la app
 * real con mocks (Stripe de mentira en /api/dev/stripe-mock):
 *
 *  1. Apagado de fábrica: sin el módulo, /pagos y /api/payments son 404 y el
 *     chat no ofrece «Enviar enlace de pago».
 *  2. Encendido por la plataforma: el Propietario conecta Stripe (una llave
 *     mala se rechaza con un mensaje claro; la buena se guarda CIFRADA y el
 *     aviso automático queda registrado); la Coordinadora no puede conectar.
 *  3. Desde el chat: «Enviar enlace de pago» con monto y concepto → el link sale
 *     como mensaje del chat.
 *  4. Quien recibe el link (sin sesión) lo abre, ve concepto y monto, toca
 *     «Pagar» y llega a Stripe con tarjeta + OXXO + transferencia SPEI.
 *  5. Avisos de Stripe firmados: ficha OXXO → «Pendientes»; pago confirmado →
 *     «Pagados». Firma mala o vieja = rechazada, sin efectos. Repetirlo no duplica.
 *  6. Suscripción mensual: solo tarjeta; el aviso la deja «Activa».
 *  7. Permisos: la Asesora no ve Pagos pero sí manda el link desde SU chat
 *     (y no desde uno ajeno).
 *  8. Camino infeliz: Stripe caído → 502 en español sin tumbar nada; un link
 *     apagado ya no cobra.
 *  9. Apagar el módulo: el link público y los avisos responden 404.
 * 10. Desconectar borra la llave y el aviso en Stripe.
 *
 * Uso: app viva con los mocks y PLATFORM_ORG_ID = la organización de
 * e2e@vocero.test (corre antes pnpm test:e2e):
 *   node --env-file=.env scripts/e2e-pagos.mjs
 * Con SHOTS_DIR=<carpeta> guarda capturas. Re-ejecutable. Sale con 1 si algo falla.
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { chromium } from "playwright";
import postgres from "postgres";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const dbUrl = process.env.DATABASE_URL_SYSTEM || process.env.DATABASE_URL;
const loopback = (url) => ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
const base = new URL(BASE);
const stripeMock = new URL(process.env.STRIPE_API_BASE_URL ?? BASE);
if (!loopback(base) || !loopback(new URL(dbUrl ?? BASE)) || !dbUrl ||
    stripeMock.origin !== base.origin ||
    stripeMock.pathname.replace(/\/$/, "") !== "/api/dev/stripe-mock") {
  throw new Error("Usa solo una app, Stripe simulado y una base de datos locales de prueba.");
}
const SHOTS = process.env.SHOTS_DIR ?? null;
const RUN = Date.now().toString().slice(-7);
const ADMIN = { email: "e2e@vocero.test", password: "password-e2e-123", name: "Operador E2E" };
const OWNER = { email: `duena.pagos.${RUN}@pagos.test`, name: `Dueña Pagos ${RUN}` };
const COORD = { email: `coord.pagos.${RUN}@pagos.test`, name: `Coordinadora Pagos ${RUN}` };
const ASESOR = { email: `asesora.pagos.${RUN}@pagos.test`, name: `Asesora Pagos ${RUN}` };
const PASS = "contraseña-de-pagos-1";
const PN = `PN-E2E-PAGOS-${RUN}`;
const CLIENTE = `52155${RUN.padStart(8, "0").slice(-8)}`;
const CLIENTE_2 = `52156${RUN.padStart(8, "0").slice(-8)}`;
const CACHE_MS = 5500; // la caché de módulos dura 5 s por proceso
const GOOD_KEY = `sk_test_51Mock${RUN}abcdefghijkl`;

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
async function hasta(cond, ms = 15000) {
  const fin = Date.now() + ms;
  for (;;) {
    if (await cond().catch(() => false)) return true;
    if (Date.now() > fin) return false;
    await sleep(300);
  }
}

const sql = postgres(dbUrl, { max: 2, onnotice: () => {} });
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});

let ips = 0;
async function persona(viewport = { width: 1440, height: 900 }, headers = {}) {
  ips++;
  const ctx = await browser.newContext({
    viewport,
    locale: "es-MX",
    extraHTTPHeaders: { "x-forwarded-for": `10.95.${Number(RUN.slice(-3)) % 256}.${ips}`, origin: BASE, ...headers },
  });
  const call = async (method, path, body, extraHeaders) => {
    const res = await ctx.request.fetch(`${BASE}${path}`, { method, data: body, headers: extraHeaders, failOnStatusCode: false, maxRedirects: 0, timeout: 180000 });
    let json = null;
    try {
      json = await res.json();
    } catch {
      // no es JSON
    }
    return { status: res.status(), json };
  };
  const entrar = async (email, password) => await call("POST", "/api/auth/sign-in/email", { email, password });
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

async function abrirDetalles(p) {
  const boton = p.getByRole("button", { name: "Mostrar detalles" });
  if (await boton.first().waitFor({ timeout: 45000 }).then(() => true, () => false)) await boton.first().click();
}

const mock = async (path, method = "GET") => {
  const r = await fetch(`${BASE}/api/dev/stripe-mock/${path}`, { method });
  return r.json().catch(() => null);
};

/** Un aviso de Stripe firmado como lo hace Stripe. */
function firma(body, secret, t = Math.floor(Date.now() / 1000)) {
  const v1 = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  return `t=${t},v1=${v1}`;
}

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
  await mock("_reset", "POST");

  const alta = await A.call("POST", "/api/platform/organizations", {
    name: `Negocio Pagos ${RUN}`,
    ownerName: OWNER.name,
    ownerEmail: OWNER.email,
    profile: "ultra",
  });
  const orgId = alta.json?.organizationId;
  const token = String(alta.json?.activationUrl ?? "").split("/").pop();
  ok("alta con plan Ultra", alta.status === 201, JSON.stringify(alta.json));
  ok("activación de la Propietaria", (await A.call("POST", `/api/account-link/${token}`, { password: PASS })).status === 200);

  const O = await persona();
  ok("la Propietaria entra", (await O.entrar(OWNER.email, PASS)).status < 400);
  for (const [p, role] of [[COORD, "coordinador"], [ASESOR, "asesor"]]) {
    const r = await O.call("POST", "/api/settings/team", { name: p.name, email: p.email, password: PASS, role });
    ok(`alta de ${role}`, r.status === 201, JSON.stringify(r.json));
  }
  const C = await persona();
  const S = await persona();
  ok("la Coordinadora entra", (await C.entrar(COORD.email, PASS)).status < 400);
  ok("la Asesora entra", (await S.entrar(ASESOR.email, PASS)).status < 400);

  ok("el negocio conecta su WhatsApp", (await O.call("PUT", "/api/settings/whatsapp", { wabaId: `WABA-PAGOS-${RUN}`, phoneNumberId: PN, token: "tok-pagos" })).status === 200);
  for (const [from, name, id] of [[CLIENTE, `Clienta Pagos ${RUN}`, "a"], [CLIENTE_2, `Cliente Ajeno ${RUN}`, "b"]]) {
    const entra = await A.call("POST", "/api/dev/wa-mock/inbound", { phoneNumberId: PN, from, name, text: "Hola, ¿cómo pago?", waMessageId: `wamid.pagos.${id}.${RUN}` });
    ok(`llega el mensaje de ${name}`, entra.status < 300, JSON.stringify(entra.json));
  }
  await hasta(async () => (await sql`select 1 from contact where organization_id = ${orgId}`).length >= 2, 20000);
  const [chat] = await sql`select ct.id as contact, cv.id as conv from contact ct join conversation cv on cv.contact_id = ct.id where ct.organization_id = ${orgId} and ct.name = ${`Clienta Pagos ${RUN}`}`;
  const [ajeno] = await sql`select ct.id as contact, cv.id as conv from contact ct join conversation cv on cv.contact_id = ct.id where ct.organization_id = ${orgId} and ct.name = ${`Cliente Ajeno ${RUN}`}`;
  const [asesora] = await sql`select id from "user" where email = ${ASESOR.email}`;
  ok("la clienta se asigna a la Asesora", (await O.call("POST", "/api/assignments", { contactIds: [chat?.contact], userId: asesora?.id })).status === 200);

  console.log("\n== 1 · Apagado de fábrica ==");
  const [mod0] = await sql`select pagos from organization_module where organization_id = ${orgId}`;
  ok("el plan Ultra NO enciende Pagos (complemento oculto)", mod0?.pagos === false, JSON.stringify(mod0));
  ok("GET /api/payments → 404", (await O.call("GET", "/api/payments")).status === 404);
  ok("la página /pagos → 404", (await (async () => { const r = await O.pagina("/pagos"); await r.p.close(); return r.status; })()) === 404);
  ok("el panel del chat no ofrece nada de pagos", await (async () => {
    const b = await O.pagina(`/inbox?contact=${chat?.contact}`);
    await abrirDetalles(b.p);
    await b.p.getByText("Venta", { exact: true }).first().waitFor({ timeout: 60000 }).catch(() => null);
    const n = await b.p.getByTestId("panel-enviar-pago").count();
    await b.p.close();
    return n === 0;
  })());
  ok("el link público de un negocio sin el módulo → 404", (await A.call("POST", `/api/pay/${orgId}~0123456789abcdef0123456789abcd`)).status === 404);

  console.log("\n== 2 · La plataforma lo enciende; el Propietario conecta Stripe ==");
  ok("el operador enciende Pagos", (await A.call("POST", `/api/platform/organizations/${orgId}/modules`, { pagos: true })).status === 200);
  await sleep(CACHE_MS);
  ok("la Asesora recibe 403 en /api/payments", (await S.call("GET", "/api/payments")).status === 403);
  ok("la Coordinadora ve Pagos (200)", (await C.call("GET", "/api/payments")).status === 200);
  ok("…pero no puede conectar Stripe (403)", (await C.call("PUT", "/api/payments/connection", { secretKey: GOOD_KEY })).status === 403);

  const pagos = await O.pagina("/pagos");
  ok("el Propietario abre Pagos (200)", pagos.status === 200, String(pagos.status));
  await pagos.p.getByTestId("pagos-conectar").waitFor({ timeout: 90000 });
  ok("sin conexión, pide pegar la llave de Stripe", (await pagos.p.getByText("Conecta tu cuenta de Stripe").count()) === 1);
  await shot(pagos.p, "pagos-1-conectar");
  await pagos.p.getByTestId("pagos-llave").fill("hola esto no es una llave");
  await pagos.p.getByTestId("pagos-guardar-llave").click();
  ok("una llave que no parece de Stripe se rechaza con un mensaje claro", await hasta(async () => (await pagos.p.getByText(/no parece de Stripe/).count()) > 0, 20000));
  const mala = await O.call("PUT", "/api/payments/connection", { secretKey: `sk_${"test"}_malaLlave1234567890abcd` });
  ok("una llave que Stripe rechaza (401) tampoco se guarda", mala.status === 422 && mala.json?.error?.code === "bad_key", JSON.stringify(mala));
  ok("…y no quedó nada guardado", (await sql`select 1 from stripe_credentials where organization_id = ${orgId}`).length === 0);

  await pagos.p.getByTestId("pagos-llave").fill(GOOD_KEY);
  await pagos.p.getByTestId("pagos-guardar-llave").click();
  await pagos.p.getByTestId("pagos-conexion").waitFor({ timeout: 30000 });
  ok("conectado: muestra la cuenta, «Modo de prueba» y los últimos 4", (await pagos.p.getByTestId("pagos-conexion").innerText()).includes("Negocio de prueba") && (await pagos.p.getByTestId("pagos-conexion").innerText()).includes("Modo de prueba") && (await pagos.p.getByTestId("pagos-conexion").innerText()).includes(GOOD_KEY.slice(-4)));
  const [cred] = await sql`select secret_cipher, secret_last4, webhook_secret_cipher, webhook_endpoint_id, livemode, key_version from stripe_credentials where organization_id = ${orgId}`;
  ok("en la base la llave está CIFRADA (no en claro) y solo se conocen sus últimos 4", !!cred && !cred.secret_cipher.includes("sk_test") && cred.secret_last4 === GOOD_KEY.slice(-4) && cred.livemode === false, JSON.stringify(cred && { ...cred, secret_cipher: "…" }));
  ok("el secreto del aviso también se guardó cifrado", !!cred?.webhook_secret_cipher && !cred.webhook_secret_cipher.includes("whsec"));
  const st = await mock("_state");
  ok("Stripe tiene configurado el aviso de Dashfort", st?.endpoints?.length === 1 &&
    st.endpoints[0].status === "enabled" && st.endpoints[0].url === `${BASE}/api/webhooks/stripe/${orgId}` &&
    st.endpoints[0].enabled_events.includes("checkout.session.completed") && !!st?.secret);
  const WH = st?.secret;
  await shot(pagos.p, "pagos-2-conectado");

  console.log("\n== 3 · Enviar enlace de pago desde el chat ==");
  const members = await O.call("GET", "/api/payments/permissions");
  const member = members.json.members.find((m) => m.name === ASESOR.name);
  const delegate = (permissions, revision) => O.call("PUT", "/api/payments/permissions", {
    memberId: member.memberId, role: member.role, permissions, revision,
  });
  ok("el propietario delega creación en chats asignados",
    (await delegate(["payments.read", "payments.create"], member.revision)).status === 200);
  const expireWebhook = () => sql`update stripe_credentials set webhook_configured_at = now() - interval '6 minutes' where organization_id = ${orgId}`;
  await expireWebhook();
  ok("el chat revalida Stripe del negocio sin pedir la llave al asesor",
    (await S.call("GET", `/api/conversations/${chat.conv}/payment-link`)).json?.ready === true);
  await expireWebhook();
  ok("Pagos revalida el webhook vencido", (await S.call("GET", "/api/payments")).json?.connection?.webhook === true);
  const bandeja = await S.pagina(`/inbox?contact=${chat?.contact}`);
  await abrirDetalles(bandeja.p);
  const boton = bandeja.p.getByTestId("panel-enviar-pago");
  ok("el panel «Detalles» tiene «Enviar enlace de pago»", await hasta(async () => (await boton.count()) > 0, 60000));
  await shot(bandeja.p, "pagos-3-panel");
  await boton.click();
  const dialogo = bandeja.p.getByRole("dialog", { name: "Enviar enlace de pago" });
  await dialogo.getByLabel("Concepto").waitFor({ timeout: 30000 });
  await dialogo.getByRole("button", { name: "Pro $1,999/mes" }).click();
  const rap = [await dialogo.getByLabel("Monto (MXN)").inputValue(), await dialogo.getByLabel("Concepto").inputValue(), await dialogo.getByText(/cada mes/).count()];
  ok("el monto rápido «Pro» pone los precios de demfort.com ($1,999 al mes)", rap[0] === "1999" && rap[1] === "Dashfort Pro" && rap[2] >= 1, JSON.stringify(rap));
  await dialogo.getByRole("button", { name: "Pago único" }).click();
  const concepto = `Plan Esencial diciembre ${RUN}`;
  await dialogo.getByLabel("Concepto").fill(concepto);
  await dialogo.getByLabel("Monto (MXN)").fill("1,500.50");
  ok("el diálogo repite cuánto se cobrará", (await dialogo.getByText(/Se cobrará/).innerText()).includes("1,500.50"));
  await shot(bandeja.p, "pagos-4-dialogo");
  await dialogo.getByTestId("pago-enviar").click();
  ok("el diálogo se cierra al enviar", await hasta(async () => (await bandeja.p.getByRole("dialog", { name: "Enviar enlace de pago" }).count()) === 0, 30000));
  const [link] = await sql`select id, token, kind, amount_cents, concept, contact_id, conversation_id, created_by, opens from payment_link where organization_id = ${orgId} and concept = ${concepto}`;
  ok("en la base: link único de $1,500.50, ligado al contacto y al chat, creado por la Asesora", link?.kind === "one_time" && link?.amount_cents === 150050 && link?.contact_id === chat?.contact && link?.conversation_id === chat?.conv && link?.created_by === asesora?.id, JSON.stringify(link));
  const [msg] = await sql`select text, direction from message where organization_id = ${orgId} and conversation_id = ${chat?.conv} and text like ${"%" + concepto + "%"}`;
  ok("el mensaje salió al chat con concepto, monto y link", msg?.direction === "out" && msg.text.includes("$1,500.50") && msg.text.includes(`/pagar/${link?.token}`), JSON.stringify(msg));
  ok("el chat lo muestra", await hasta(async () => (await bandeja.p.getByText(concepto).count()) > 0, 30000));
  await shot(bandeja.p, "pagos-5-mensaje");
  await bandeja.p.close();

  console.log("\n== 4 · El cliente abre el link y paga ==");
  const cliente = await persona({ width: 390, height: 780 });
  const pub = await cliente.pagina(`/pagar/${link?.token}?cancelado=1`);
  ok("sin sesión, el link abre (200)", pub.status === 200, String(pub.status));
  await pub.p.getByTestId("pay-button").waitFor({ timeout: 90000 });
  ok("enseña el concepto y el monto", (await pub.p.getByTestId("pay-concept").innerText()) === concepto && (await pub.p.getByTestId("pay-amount").innerText()).includes("1,500.50"));
  ok("dice las formas de pago (tarjeta, OXXO, SPEI)", (await pub.p.getByText(/Formas de pago: Tarjeta, OXXO, Transferencia SPEI/).count()) === 1);
  ok("no enseña nada de Stripe ni del negocio más que su nombre", !(await pub.p.content()).includes(GOOD_KEY));
  await shot(pub.p, "pagos-6-link-publico");
  await Promise.all([pub.p.waitForURL(/stripe-mock\/checkout\//, { timeout: 60000 }), pub.p.getByTestId("pay-button").click()]);
  ok("«Pagar» (tras cancelar) lleva a la página de Stripe", pub.p.url().includes("/api/dev/stripe-mock/checkout/"));
  const st2 = await mock("_state");
  const ses = st2.sessions.at(-1);
  ok("la sesión de Stripe es un pago de $1,500.50 MXN", ses?.form?.mode === "payment" && ses.form["line_items[0][price_data][unit_amount]"] === "150050" && ses.form["line_items[0][price_data][currency]"] === "mxn", JSON.stringify(ses?.form));
  ok("…con tarjeta, OXXO y transferencia SPEI", ses?.form?.["payment_method_types[0]"] === "card" && ses.form["payment_method_types[1]"] === "oxxo" && ses.form["payment_method_types[2]"] === "customer_balance");
  ok("…la transferencia pide cliente y es SPEI de México", !!ses?.form?.customer && ses.form["payment_method_options[customer_balance][bank_transfer][type]"] === "mx_bank_transfer");
  const [co] = await sql`select status, stripe_session_id from payment_checkout where organization_id = ${orgId} and link_id = ${link?.id}`;
  ok("el cobro quedó «abierto» y el link cuenta 1 apertura", co?.status === "open" && co.stripe_session_id === ses?.id && (await sql`select opens from payment_link where id = ${link?.id}`)[0].opens === 1, JSON.stringify(co));
  await pub.p.close();
  const vuelveAlMismo = await cliente.call("POST", `/api/pay/${link?.token}`);
  ok("volver a abrir una venta pendiente reutiliza la misma sesión", vuelveAlMismo.status === 200 &&
    vuelveAlMismo.json?.url === ses.url && (await mock("_state")).sessions.length === st2.sessions.length);
  // Directo: abrir el link lleva al cobro de Stripe sin pantalla intermedia ni segundo toque.
  const ld = await O.call("POST", "/api/payments/links", { concept: `Directo ${RUN}`, amountCents: 90000 });
  const clienteD = await persona({ width: 390, height: 780 });
  await clienteD.pagina(`/pagar/${ld.json?.link?.token}`).catch(() => null);
  await hasta(async () => clienteD.ctx.pages().some((x) => x.url().includes("/api/dev/stripe-mock/checkout/")), 60000);
  ok("abrir el link lleva directo a Stripe, sin segundo paso", clienteD.ctx.pages().some((x) => x.url().includes("/api/dev/stripe-mock/checkout/")));

  console.log("\n== 4b · Confirmar sin esperar el aviso (webhook) ==");
  const lc = await O.call("POST", "/api/payments/links", { concept: `Volver de Stripe ${RUN}`, amountCents: 80000 });
  const tokC = lc.json?.link?.token;
  await A.call("POST", `/api/pay/${tokC}`);
  const sesC = (await mock("_state")).sessions.at(-1);
  const clienteC = await persona({ width: 390, height: 780 });
  const antes = await clienteC.pagina(`/pagar/${tokC}?ok=1&sid=${sesC.id}`);
  ok("al volver SIN que Stripe haya cobrado aún, no dice «confirmado»", (await antes.p.getByTestId("pay-confirmed").count()) === 0 && (await antes.p.getByTestId("pay-returned").count()) === 1);
  await antes.p.close();
  await mock(`_session/${sesC.id}/complete_paid`, "POST");
  const vuelta = await clienteC.pagina(`/pagar/${tokC}?ok=1&sid=${sesC.id}`);
  ok("al volver de pagar la página dice «Pago confirmado» (sin webhook)", (await vuelta.p.getByTestId("pay-confirmed").innerText()).includes("Pago confirmado"));
  ok("…y en la base el cobro quedó pagado", (await sql`select status from payment_checkout where stripe_session_id = ${sesC.id}`)[0].status === "paid");
  await shot(vuelta.p, "pagos-4b-confirmado");
  await vuelta.p.close();
  const ajena = await clienteC.pagina(`/pagar/${tokC}?ok=1&sid=cs_test_otra_sesion_123`);
  ok("una sesión que no es de este link no confirma nada", (await ajena.p.getByTestId("pay-confirmed").count()) === 0);
  await ajena.p.close();

  // «Actualizar» de Pagos y del chat: consultan a Stripe en el momento.
  const lr = await S.call("POST", `/api/conversations/${chat?.conv}/payment-link`, { concept: `Pendiente del chat ${RUN}`, amountCents: 60000 });
  const tokR = lr.json?.url?.split("/pagar/")[1];
  await A.call("POST", `/api/pay/${tokR}`);
  const sesR = (await mock("_state")).sessions.at(-1);
  const lista0 = await S.call("GET", `/api/conversations/${chat?.conv}/payment-link`);
  ok("el chat lista el link enviado como pendiente", lista0.json?.links?.find((l) => l.concept === `Pendiente del chat ${RUN}`)?.status === "pending", JSON.stringify(lista0.json?.links));
  await mock(`_session/${sesR.id}/complete_paid`, "POST");
  ok("sin consultar a Stripe sigue pendiente (la base no cambió)", (await S.call("GET", `/api/conversations/${chat?.conv}/payment-link`)).json?.links?.find((l) => l.concept === `Pendiente del chat ${RUN}`)?.status === "pending");
  const lista1 = await S.call("GET", `/api/conversations/${chat?.conv}/payment-link?sync=1`);
  ok("con «actualizar» el chat consulta a Stripe y lo ve pagado", lista1.json?.links?.find((l) => l.concept === `Pendiente del chat ${RUN}`)?.status === "paid", JSON.stringify(lista1.json?.links));
  const lp = await O.call("POST", "/api/payments/links", { concept: `Actualizar Pagos ${RUN}`, amountCents: 70000 });
  await A.call("POST", `/api/pay/${lp.json?.link?.token}`);
  const sesP = (await mock("_state")).sessions.at(-1);
  await mock(`_session/${sesP.id}/complete_paid`, "POST");
  const ref = await O.call("POST", "/api/payments/refresh", {});
  ok("el botón «Actualizar» de Pagos trae el pago ya hecho", ref.status === 200 && ref.json?.checkouts?.find((c) => c.concept === `Actualizar Pagos ${RUN}`)?.status === "paid", String(ref.status));
  ok("la Asesora no puede usar «Actualizar» de Pagos (403)", (await S.call("POST", "/api/payments/refresh", {})).status === 403);
  const panel = await S.pagina(`/inbox?contact=${chat?.contact}`);
  await abrirDetalles(panel.p);
  await panel.p.getByTestId("panel-cobro-links").waitFor({ timeout: 90000 });
  ok("el panel Cobro del chat muestra los links con su estado", (await panel.p.getByTestId("panel-cobro-links").innerText()).includes("Pagado"));
  await shot(panel.p, "pagos-4c-panel-cobro");
  await panel.p.close();
  const pagosAct = await O.pagina("/pagos");
  await pagosAct.p.getByTestId("pagos-actualizar").click();
  ok("«Actualizar» en Pagos marca la hora", await hasta(async () => (await pagosAct.p.getByTestId("pagos-actualizado").count()) > 0, 30000));
  await shot(pagosAct.p, "pagos-4d-actualizar");
  await pagosAct.p.close();

  console.log("\n== 5 · Avisos de Stripe ==");
  const hook = (event, secret = WH, t) => {
    const body = JSON.stringify(event);
    return O.call("POST", `/api/webhooks/stripe/${orgId}`, body, { "content-type": "application/json", "stripe-signature": firma(body, secret, t) });
  };
  const evento = (type, obj) => ({
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    id: `evt_${type.replaceAll(".", "_")}_${Math.random().toString(36).slice(2)}`,
    type,
    data: { object: obj },
  });
  const sinFirmar = await O.call("POST", `/api/webhooks/stripe/${orgId}`, JSON.stringify(evento("checkout.session.completed", { id: ses.id, payment_status: "paid" })), { "content-type": "application/json" });
  ok("un aviso SIN firma se rechaza (400) y no cambia nada", sinFirmar.status === 400 && (await sql`select status from payment_checkout where stripe_session_id = ${ses.id}`)[0].status === "open", String(sinFirmar.status));
  const otraFirma = await hook(evento("checkout.session.completed", { id: ses.id, payment_status: "paid" }), "whsec_de_otro");
  ok("un aviso firmado con OTRO secreto se rechaza (400)", otraFirma.status === 400);
  const vieja = await hook(evento("checkout.session.completed", { id: ses.id, payment_status: "paid" }), WH, Math.floor(Date.now() / 1000) - 3600);
  ok("un aviso VIEJO (repetición) se rechaza (400)", vieja.status === 400);
  ok("…el cobro sigue abierto", (await sql`select status from payment_checkout where stripe_session_id = ${ses.id}`)[0].status === "open");

  await mock(`_session/${ses.id}/complete_unpaid`, "POST");
  const oxxo = await hook(evento("checkout.session.completed", { id: ses.id, mode: "payment", payment_status: "unpaid", payment_intent: "pi_mock_oxxo_1", customer_details: { email: "clienta@example.com" } }));
  ok("la ficha de OXXO emitida se acepta (200)", oxxo.status === 200, String(oxxo.status));
  ok("el aviso se concilia después de confirmar la recepción", await hasta(async () =>
    (await sql`select status from payment_checkout where stripe_session_id = ${ses.id}`)[0]?.status === "awaiting"));
  const [aw] = await sql`select status, method, customer_email from payment_checkout where stripe_session_id = ${ses.id}`;
  ok("el cobro queda «esperando el pago» con OXXO", aw?.status === "awaiting" && aw.method === "oxxo" && aw.customer_email === "clienta@example.com", JSON.stringify(aw));

  const pend = await O.pagina("/pagos");
  await pend.p.getByTestId("pagos-tab-pending").click();
  await pend.p.getByTestId("pagos-pendientes").waitFor({ timeout: 90000 });
  ok("«Pendientes» lo muestra con «Esperando el pago» y OXXO", (await pend.p.getByTestId("pagos-pendientes").innerText()).includes("Esperando el pago") && (await pend.p.getByTestId("pagos-pendientes").innerText()).includes("OXXO"));
  await shot(pend.p, "pagos-7-pendientes");

  const sesVencida = await hook(evento("checkout.session.expired", { id: ses.id }));
  ok("el «vencimiento» de la sesión no cancela una ficha OXXO ya emitida", sesVencida.status === 200 && (await sql`select status from payment_checkout where stripe_session_id = ${ses.id}`)[0].status === "awaiting");

  await mock(`_session/${ses.id}/complete_paid`, "POST");
  const pagado = evento("checkout.session.async_payment_succeeded", { id: ses.id, mode: "payment", payment_status: "paid", payment_intent: "pi_mock_oxxo_1" });
  pagado.created -= 120; // La entrega ocurre después del pago.
  ok("el pago confirmado se acepta (200)", (await hook(pagado)).status === 200);
  ok("…y repetirlo no duplica nada (idempotente)", (await hook(pagado)).status === 200 && (await sql`select count(*)::int as n from payment_checkout where link_id = ${link?.id}`)[0].n === 1);
  // Otro aviso (p. ej. expired) puede releer la sesión ya pagada antes
  // de que se procese la evidencia fechada de async_payment_succeeded.
  const leerPago = async () => (await sql`select status, paid_at from payment_checkout where stripe_session_id = ${ses.id}`)[0];
  const confirmado = (p) => p?.status === "paid" && p.paid_at?.getTime() === pagado.created * 1000;
  ok("el trabajador aplica el aviso de pago con su fecha efectiva", await hasta(async () => confirmado(await leerPago())));
  const pd = await leerPago();
  ok("el cobro queda «pagado» con fecha", confirmado(pd), JSON.stringify(pd));
  ok("…y un aviso tardío de «vencida» no altera el estado ni la fecha",
    (await hook(evento("checkout.session.expired", { id: ses.id }))).status === 200 && confirmado(await leerPago()));

  await pend.p.reload();
  await pend.p.getByTestId("pagos-tab-paid").click();
  await pend.p.getByTestId("pagos-pagados").waitFor({ timeout: 90000 });
  ok("«Pagados» lo muestra", (await pend.p.getByTestId("pagos-pagados").innerText()).includes(concepto));
  await shot(pend.p, "pagos-8-pagados");
  await pend.p.getByTestId("pagos-tab-links").click();
  await pend.p.getByTestId("pagos-links").waitFor({ timeout: 30000 });
  const filaLink = (await pend.p.getByTestId("pagos-links").innerText());
  ok("«Links creados» cuenta 1 apertura y 1 pagado, con el cliente", filaLink.includes(concepto) && filaLink.includes(`Clienta Pagos ${RUN}`) && /\n?1\s+1\s/.test(filaLink.replace(/\t/g, " ")), filaLink.slice(0, 300));
  await shot(pend.p, "pagos-9-links");

  console.log("\n== 6 · Suscripción mensual ==");
  const mensual = await O.call("POST", "/api/payments/links", { concept: `Dashfort Pro ${RUN}`, amountCents: 199900, kind: "monthly" });
  ok("se crea un link mensual desde Pagos", mensual.status === 201 && mensual.json?.link?.kind === "monthly", JSON.stringify(mensual.json));
  const tokM = mensual.json?.link?.token;
  const iniciar = await A.call("POST", `/api/pay/${tokM}`);
  ok("tocar «Pagar» abre Stripe", iniciar.status === 200 && String(iniciar.json?.url).includes("stripe-mock/checkout"), JSON.stringify(iniciar));
  const sesM = (await mock("_state")).sessions.at(-1);
  ok("Dashfort fija la versión de la API de Stripe (la de la cuenta puede ser más nueva y romper Checkout)", /^\d{4}-\d{2}-\d{2}\.\w+$/.test(sesM?.version ?? ""), String(sesM?.version));
  ok("la sesión es una suscripción mensual SOLO con tarjeta", sesM?.form?.mode === "subscription" && sesM.form["line_items[0][price_data][recurring][interval]"] === "month" && sesM.form["payment_method_types[0]"] === "card" && !sesM.form["payment_method_types[1]"] && !sesM.form.customer, JSON.stringify(sesM?.form));
  await mock(`_session/${sesM.id}/complete_paid`, "POST");
  ok("el aviso de compra la deja «pagada» y crea la suscripción", (await hook(evento("checkout.session.completed", { id: sesM.id, mode: "subscription", payment_status: "paid", subscription: "sub_mock_1", amount_total: 199900, metadata: { link_id: mensual.json.link.id }, customer_details: { email: "suscriptora@example.com" } }))).status === 200);
  ok("el aviso de la suscripción trae su próximo cobro", (await hook(evento("customer.subscription.updated", { id: "sub_mock_1", status: "active", metadata: { link_id: mensual.json.link.id }, items: { data: [{ price: { unit_amount: 199900 }, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] } }))).status === 200);
  ok("el trabajador concilia el pago y la suscripción", await hasta(async () => {
    const [row] = await sql`select status, current_period_end from payment_subscription where organization_id = ${orgId}`;
    return row?.status === "active" && !!row.current_period_end &&
      (await sql`select status from payment_checkout where stripe_session_id = ${sesM.id}`)[0]?.status === "paid";
  }));
  const [sub] = await sql`select status, amount_cents, customer_email, link_id, current_period_end from payment_subscription where organization_id = ${orgId}`;
  ok("la suscripción está activa de $1,999 con su próximo cobro", sub?.status === "active" && sub.amount_cents === 199900 && sub.customer_email === "suscriptora@example.com" && sub.link_id === mensual.json.link.id && !!sub.current_period_end, JSON.stringify(sub));
  await pend.p.reload();
  await pend.p.getByTestId("pagos-tab-subs").click();
  await pend.p.getByTestId("pagos-suscripciones").waitFor({ timeout: 90000 });
  ok("«Suscripciones» la muestra «Activa»", (await pend.p.getByTestId("pagos-suscripciones").innerText()).includes("Activa") && (await pend.p.getByTestId("pagos-suscripciones").innerText()).includes(`Dashfort Pro ${RUN}`));
  await shot(pend.p, "pagos-10-suscripciones");
  await mock(`_cancel`, "POST");
  await hook(evento("customer.subscription.deleted", { id: "sub_mock_1", status: "canceled", metadata: {}, items: { data: [] } }));
  ok("al cancelarla en Stripe queda «canceled»", await hasta(async () =>
    (await sql`select status from payment_subscription where organization_id = ${orgId}`)[0]?.status === "canceled"));
  // La barra inferior móvil no debe interceptar los botones del libro.
  // Con 51 depósitos, el cambio de página tiene que sustituir las 50 filas.
  await sql`insert into spei_entry
    (id, organization_id, account_id, livemode, contact_id, source_id, kind, amount, transaction_at)
    select ${orgId}::text || '_demo_' || n, ${orgId}, 'acct_mock', false, ${chat.contact},
      'demo_' || n, 'funded', 100, timestamp '2025-01-02 12:00'
    from generate_series(1, 51) n`;
  await pend.p.setViewportSize({ width: 390, height: 844 });
  await pend.p.getByTestId("pagos-tab-ledger").click();
  await pend.p.getByLabel("Estado", { exact: true }).selectOption("funded");
  const resumen = pend.p.getByText("Consultar movimientos · 51", { exact: true });
  await resumen.waitFor();
  const paginas = pend.p.getByRole("navigation", { name: "Páginas de movimientos" });
  const filas = resumen.locator("..").locator("details");
  for (const width of [390, 320]) {
    await pend.p.setViewportSize({ width, height: 844 });
    await paginas.getByRole("button", { name: "Siguiente" }).click();
    ok(`en ${width}px se accede al último depósito`, await hasta(async () => (await filas.count()) === 1));
    await paginas.getByRole("button", { name: "Anterior" }).click();
    ok(`en ${width}px se vuelve a la primera página`, await hasta(async () => (await filas.count()) === 50));
  }
  await pend.p.close();

  console.log("\n== 7 · Permisos en el chat ==");
  const ligaAsignada = (contactId) => S.call("POST", "/api/payments/links", { contactId, concept: "Liga asignada", amountCents: 50000 });
  ok("desde Pagos la asesora puede crear una liga para su contacto", (await ligaAsignada(chat.contact)).status === 201);
  ok("desde Pagos la asesora no puede crear una liga ajena", (await ligaAsignada(ajeno.contact)).status === 404);
  const libre = (contactId) => S.call("POST", "/api/payments/spei", { action: "instructions", contactId });
  ok("SPEI rechaza otro contacto", (await libre(ajeno.contact)).status === 404);
  const abierta = await libre(chat.contact);
  ok("la asesora genera SPEI sin monto", abierta.status === 200 && abierta.json?.url?.startsWith(BASE + "/spei/"));
  if (abierta.json?.url?.startsWith(BASE + "/spei/")) {
    const url = abierta.json.url;
    ok("la liga abierta se reutiliza", (await libre(chat.contact)).json?.url === url);
    const page = await fetch(url);
    ok("la liga pública muestra la CLABE sin sesión", page.ok && (await page.text()).includes("CLABE interbancaria"));
    await O.call("POST", "/api/payments/spei", { action: "revoke", contactId: chat.contact });
    ok("la liga revocada oculta la CLABE", !(await (await fetch(url)).text()).includes("CLABE interbancaria"));
  }
  const deAsesora = await S.call("POST", `/api/conversations/${chat?.conv}/payment-link`, { concept: "Otro cobro", amountCents: 50000 });
  ok("la Asesora manda un link desde SU chat (201)", deAsesora.status === 201, JSON.stringify(deAsesora));
  const deAjeno = await S.call("POST", `/api/conversations/${ajeno?.conv}/payment-link`, { concept: "Otro cobro", amountCents: 50000 });
  ok("…y desde un chat ajeno recibe 404", deAjeno.status === 404);
  ok("monto de $5 → 422 con mensaje", (await S.call("POST", `/api/conversations/${chat?.conv}/payment-link`, { concept: "x", amountCents: 500 })).status === 422);
  ok("la Asesora no puede crear links sin contacto desde Pagos (403)", (await S.call("POST", "/api/payments/links", { concept: "x", amountCents: 50000 })).status === 403);

  console.log("\n== 8 · Camino infeliz ==");
  const tokOff = deAsesora.json?.url?.split("/pagar/")[1];
  ok("apagar un link: ya no abre el pago (409)", (await O.call("PATCH", `/api/payments/links/${deAsesora.json?.linkId}`, { active: false })).status === 200 && (await A.call("POST", `/api/pay/${tokOff}`)).status === 409);
  const pubOff = await persona();
  const pOff = await pubOff.pagina(`/pagar/${tokOff}`);
  ok("…y su página lo dice con claridad", (await pOff.p.getByText(/ya no está disponible/).count()) >= 1);
  await pOff.p.close();
  ok("un link que no existe → 404", (await A.call("POST", `/api/pay/${orgId}~0123456789abcdef0123456789abcd`)).status === 404);
  ok("un token mal formado → 404", (await A.call("POST", "/api/pay/loquesea")).status === 404);
  await mock("_no_extra_methods", "POST");
  const unico = await O.call("POST", "/api/payments/links", { concept: `Sin OXXO ${RUN}`, amountCents: 30000 });
  const antesSinMetodos = (await mock("_state")).sessions.length;
  const conMetodosNoDisponibles = await A.call("POST", `/api/pay/${unico.json?.link?.token}`);
  ok("un intento fijo rechazado no abre una sesión alternativa con otros métodos", conMetodosNoDisponibles.status === 502 &&
    (await mock("_state")).sessions.length === antesSinMetodos, JSON.stringify(conMetodosNoDisponibles));
  await mock("_fail_sessions", "POST");
  const caido = await A.call("POST", `/api/pay/${tokM}`);
  ok("con Stripe caído: 502 con un mensaje en español, sin romper", caido.status === 502 && /No pude abrir el pago/.test(caido.json?.error?.message ?? ""), JSON.stringify(caido));
  ok("…y la Bandeja sigue respondiendo", (await O.call("GET", "/api/conversations")).status === 200);

  console.log("\n== 9 · Apagar el módulo ==");
  await A.call("POST", `/api/platform/organizations/${orgId}/modules`, { pagos: false });
  await sleep(CACHE_MS);
  ok("el link público responde 404", (await A.call("POST", `/api/pay/${tokM}`)).status === 404);
  ok("los avisos de Stripe responden 404", (await hook(evento("checkout.session.expired", { id: "x" }))).status === 404);
  ok("Pagos y su API desaparecen (404)", (await O.call("GET", "/api/payments")).status === 404);
  await A.call("POST", `/api/platform/organizations/${orgId}/modules`, { pagos: true });
  await sleep(CACHE_MS);

  console.log("\n== 10 · Desconectar ==");
  ok("el Propietario desconecta Stripe", (await O.call("DELETE", "/api/payments/connection")).status === 200);
  ok("la llave se borró", (await sql`select 1 from stripe_credentials where organization_id = ${orgId}`).length === 0);
  ok("el aviso se borró en Stripe", (await mock("_state")).endpoints.length === 0);
  ok("sin conexión, el chat avisa que falta conectar Stripe", (await S.call("GET", `/api/conversations/${chat?.conv}/payment-link`)).json?.ready === false);
  ok("…y crear un link se rechaza con mensaje", (await S.call("POST", `/api/conversations/${chat?.conv}/payment-link`, { concept: "x", amountCents: 50000 })).status === 422);

  ok("la Propietaria revoca la delegación", (await delegate([], member.revision + 1)).status === 200);
  ok("la sesión abierta pierde acceso de inmediato", (await S.call("GET", "/api/payments")).status === 403);
  ok("el chat también queda protegido", (await S.call("GET", `/api/conversations/${chat?.conv}/payment-link`)).status === 403);
  await pagos.p.close();
  console.log(`\n${checks - failures}/${checks} comprobaciones OK`);
}

try {
  await main();
} catch (err) {
  failures++;
  console.error("FALLÓ el guion:", err);
} finally {
  await browser.close();
  await sql.end({ timeout: 2 });
}
process.exit(failures > 0 ? 1 : 0);
