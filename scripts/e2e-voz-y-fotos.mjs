/**
 * Self-test E2E — La IA entiende notas de voz y fotos (tests/e2e/us-voz-y-fotos.md).
 * Contra la app real con mocks (wa-mock + ai-mock + mock de transcripción).
 *
 *  1. Nota de voz REAL por WhatsApp (wa-mock): se transcribe sola (mock de
 *     Whisper), el texto aparece en la Bandeja debajo del audio y el agente
 *     contesta a lo que DIJO el cliente (el ai-mock hace eco del último turno).
 *  2. Camino infeliz: el servicio de transcripción falla → el agente no se
 *     cuelga ni se queda mudo: contesta pidiendo que lo escriban, y la
 *     Bandeja muestra el audio sin texto.
 *  3. Foto con texto: el agente ya no la ignora. Con un modelo que no ve
 *     (el del mock), recibe el aviso de la foto y el texto que la acompaña.
 *  4. Con el agente APAGADO, la nota de voz igual se transcribe (para el equipo).
 *
 * Uso: app viva con WA_MOCK_ENABLED=true, los mocks y
 * TRANSCRIBE_BASE_URL=http://localhost:3000/api/dev/ai-mock:
 *   node --env-file=.env scripts/e2e-voz-y-fotos.mjs
 * Re-ejecutable (números nuevos por corrida). Sale con 1 si algo falla.
 */
import postgres from "postgres";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const RUN = Date.now().toString().slice(-6);
const ADMIN = { email: "e2e@vocero.test", password: "password-e2e-123", name: "Operador E2E" };
const PN_VOZ = `PN-E2E-VOZ-${RUN}`;
const DICHO = "Hola, quiero saber el precio del plan Pro";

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
async function hasta(cond, ms = 45000) {
  const fin = Date.now() + ms;
  for (;;) {
    if (await cond()) return true;
    if (Date.now() > fin) return false;
    await sleep(500);
  }
}

const sql = postgres(process.env.DATABASE_URL_SYSTEM || process.env.DATABASE_URL, { max: 2, onnotice: () => {} });

let cookie = "";
const ip = `10.36.${Number(RUN.slice(-3)) % 256}.7`;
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
const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body) });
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
async function mensajesDe(tel) {
  const conv = await conversacionDe(tel);
  if (!conv) return [];
  return (await api(`/api/conversations/${conv.id}/messages`)).json?.messages ?? [];
}
async function respuestaA(tel) {
  return ((await api("/api/dev/wa-mock/outbox")).json?.outbox ?? []).find((o) => o.to === canonico(tel)) ?? null;
}

async function main() {
  console.log("== Setup ==");
  ok("el Propietario entra", await entrar());
  const [{ organization_id: org } = {}] = await sql`
    select m.organization_id from member m join "user" u on u.id = m.user_id where u.email = ${ADMIN.email}`;
  ok("su organización existe", Boolean(org));
  const [cred] = await sql`select phone_number_id from meta_credentials where organization_id = ${org} limit 1`;
  let pn = cred?.phone_number_id;
  if (!pn) {
    const conn = await put("/api/settings/whatsapp", { wabaId: `WABA-E2E-VOZ-${RUN}`, phoneNumberId: PN_VOZ, token: "tok-e2e-voz" });
    ok("conectar WhatsApp de prueba", conn.status < 400, conn.text.slice(0, 200));
    pn = PN_VOZ;
  }
  const encendido = (await api("/api/agent/profile")).json?.profile?.enabled;
  const voz0 = (await api("/api/dev/ai-mock/v1/audio/transcriptions")).json?.llamadas ?? 0;

  try {
    await put("/api/agent/profile", { enabled: true });

    console.log("\n== 1. Nota de voz: se transcribe y el agente contesta a lo que dijo ==");
    const tel1 = `521461${RUN}1`;
    await post("/api/dev/wa-mock/inbound", {
      phoneNumberId: pn, from: tel1, name: `Cliente Voz ${RUN}`, type: "audio",
      mediaId: `media-voz-ok-${RUN}`, mimeType: "audio/ogg; codecs=opus", waMessageId: `wamid.voz.${RUN}.1`,
    });
    let resp1 = null;
    await hasta(async () => (resp1 = await respuestaA(tel1)) !== null);
    ok("el agente contestó la nota de voz (antes la ignoraba)", resp1 !== null);
    ok("…y contestó a lo que DIJO el cliente (el texto transcrito llegó al modelo)", JSON.stringify(resp1 ?? {}).includes("precio del plan Pro"), JSON.stringify(resp1 ?? {}).slice(0, 300));
    let audio1 = null;
    await hasta(async () => {
      audio1 = (await mensajesDe(tel1)).find((m) => m.media?.kind === "audio") ?? null;
      return Boolean(audio1?.media?.transcript);
    }, 15000);
    ok("la Bandeja muestra el texto debajo del audio", audio1?.media?.transcript === DICHO, JSON.stringify(audio1?.media ?? {}));
    const voz1 = (await api("/api/dev/ai-mock/v1/audio/transcriptions")).json?.llamadas ?? 0;
    ok("se transcribió UNA sola vez (la ingesta y el turno no la duplican)", voz1 - voz0 === 1, `llamadas=${voz1 - voz0}`);

    console.log("\n== 2. Camino infeliz: la transcripción falla ==");
    const tel2 = `521461${RUN}2`;
    await post("/api/dev/wa-mock/inbound", {
      phoneNumberId: pn, from: tel2, name: `Cliente Voz Falla ${RUN}`, type: "audio",
      mediaId: `media-voz-falla-${RUN}`, mimeType: "audio/ogg", waMessageId: `wamid.voz.${RUN}.2`,
    });
    let resp2 = null;
    await hasta(async () => (resp2 = await respuestaA(tel2)) !== null);
    ok("el agente no se queda mudo ni se cuelga", resp2 !== null);
    ok("…y sabe que hubo un audio que no pudo escuchar", /nota de voz/i.test(JSON.stringify(resp2 ?? {})), JSON.stringify(resp2 ?? {}).slice(0, 300));
    const audio2 = (await mensajesDe(tel2)).find((m) => m.media?.kind === "audio");
    ok("la Bandeja muestra el audio, sin texto", Boolean(audio2) && !audio2.media.transcript, JSON.stringify(audio2?.media ?? {}));

    console.log("\n== 3. Foto con texto ==");
    const tel3 = `521461${RUN}3`;
    await post("/api/dev/wa-mock/inbound", {
      phoneNumberId: pn, from: tel3, name: `Cliente Foto ${RUN}`, type: "image",
      mediaId: `media-foto-${RUN}`, mimeType: "image/jpeg", caption: "¿Tienen este modelo en negro?", waMessageId: `wamid.foto.${RUN}.3`,
    });
    let resp3 = null;
    await hasta(async () => (resp3 = await respuestaA(tel3)) !== null);
    const r3 = JSON.stringify(resp3 ?? {});
    ok("el agente contestó la foto (antes la ignoraba)", resp3 !== null);
    ok("…sabiendo que hubo una foto y leyendo su texto", /foto/i.test(r3), r3.slice(0, 300));

    console.log("\n== 4. Agente apagado: la nota de voz igual se transcribe para el equipo ==");
    await put("/api/agent/profile", { enabled: false });
    const tel4 = `521461${RUN}4`;
    await post("/api/dev/wa-mock/inbound", {
      phoneNumberId: pn, from: tel4, name: `Cliente Voz Equipo ${RUN}`, type: "audio",
      mediaId: `media-voz-equipo-${RUN}`, mimeType: "audio/ogg", waMessageId: `wamid.voz.${RUN}.4`,
    });
    let audio4 = null;
    await hasta(async () => {
      audio4 = (await mensajesDe(tel4)).find((m) => m.media?.kind === "audio") ?? null;
      return Boolean(audio4?.media?.transcript);
    }, 20000);
    ok("el texto aparece aunque nadie de IA conteste", audio4?.media?.transcript === DICHO, JSON.stringify(audio4?.media ?? {}));
    await sleep(Number(process.env.AGENT_COALESCE_MS ?? 6000) + 1500);
    ok("…y con el agente apagado nadie le contesta al cliente", (await respuestaA(tel4)) === null);
  } finally {
    await put("/api/agent/profile", { enabled: Boolean(encendido) });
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
