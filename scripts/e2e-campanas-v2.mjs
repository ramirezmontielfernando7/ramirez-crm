/**
 * Self-test E2E de Campañas v2, PR 2 — audiencias .xlsx/.csv, asistente de 3
 * pasos, cola por número, pausa/reanudación/cancelación, programación,
 * prueba a un número propio, pausa de seguridad automática con su aviso, y
 * el Asesor sin acceso (tests/e2e/us-campanas-v2.md). 038 (PR 6): baja de
 * marketing de Meta (131050, síncrona y por webhook), tope de frecuencia y
 * plantilla pausada por Meta (sección 7d).
 *
 * Conduce la app REAL contra la BD de verdad y el wa-mock: lo que Meta
 * recibe se comprueba en el outbox del mock, no se supone.
 *
 * Uso:
 *   1) app con WA_MOCK_ENABLED=true, META_GRAPH_BASE_URL → wa-mock, el módulo
 *      Campañas encendido para la organización y la BD migrada
 *   2) node --env-file=.env scripts/e2e-campanas-v2.mjs
 *
 * Re-ejecutable: cada corrida usa plantilla, bases y teléfonos nuevos.
 * Sale con 1 si algo falla.
 */
import { strToU8, zipSync } from "fflate";
import { chromium } from "playwright";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const RUN = Date.now().toString().slice(-7);
const R3 = RUN.slice(-3);

let failures = 0;
let checks = 0;
function ok(name, cond, extra = "") {
  checks++;
  if (cond) console.log(`  OK  ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${extra ? ` — ${String(extra).slice(0, 600)}` : ""}`);
  }
}

function cliente() {
  let cookie = "";
  async function api(path, opts = {}) {
    const isForm = opts.body instanceof FormData;
    const res = await fetch(`${BASE}${path}`, {
      redirect: "manual",
      ...opts,
      headers: {
        ...(isForm ? {} : { "content-type": "application/json" }),
        origin: BASE,
        ...(cookie ? { cookie } : {}),
        ...(opts.headers ?? {}),
      },
    });
    const setCookie = res.headers.getSetCookie?.() ?? [];
    if (setCookie.length) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
    let json = null;
    let text = null;
    try {
      text = await res.clone().text();
      json = JSON.parse(text);
    } catch {}
    return { res, json, text };
  }
  return { api, cookie: () => cookie };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, ms = 30000, paso = 400) {
  const fin = Date.now() + ms;
  for (;;) {
    if (await cond()) return true;
    if (Date.now() > fin) return false;
    await sleep(paso);
  }
}

/** Un .xlsx mínimo (una hoja, todo texto), como lo guarda Excel. */
function xlsx(rows, extraFiles = {}) {
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const col = (j) => String.fromCharCode(65 + j);
  const sheet = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows
    .map((r, i) => `<row r="${i + 1}">${r.map((c, j) => `<c r="${col(j)}${i + 1}" t="inlineStr"><is><t>${esc(c)}</t></is></c>`).join("")}</row>`)
    .join("")}</sheetData></worksheet>`;
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Base" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
    ...extraFiles,
  });
}

function fileForm(name, bytes, fields = {}) {
  const form = new FormData();
  form.set("file", new Blob([bytes]), name);
  for (const [k, v] of Object.entries(fields)) form.set(k, typeof v === "string" ? v : JSON.stringify(v));
  return form;
}

/**
 * 13 dígitos, únicos por corrida: 52 + p(2) + RUN(4) + sufijo(5). `p` entre
 * 20 y 99: un "521…" de 13 dígitos el CRM lo normaliza a 52… (normalizeMx).
 */
const num = (p, suffix) => {
  if (p < 20 || p > 99) throw new Error(`num(${p}): usa 20..99`);
  return `52${p}${RUN.slice(-4)}${suffix}`;
};

async function outboxTo(api, tplName) {
  const all = (await api("/api/dev/wa-mock/outbox")).json?.outbox ?? [];
  return all.filter((m) => m.type === "template" && m.body?.template?.name === tplName).map((m) => m.to);
}

async function campaign(api, id) {
  return (await api(`/api/campaigns/${id}`)).json?.campaign;
}

async function main() {
  const health = await fetch(`${BASE}/api/health`).catch(() => null);
  if (!health?.ok) {
    console.error(`La app no responde en ${BASE}`);
    process.exit(1);
  }
  const owner = cliente();
  const api = owner.api;

  console.log("== Setup: login + WhatsApp (wa-mock) + plantilla aprobada ==");
  const email = "e2e@vocero.test";
  const password = "password-e2e-123";
  let su = await api("/api/auth/sign-up/email", { method: "POST", body: JSON.stringify({ email, password, name: "Operador E2E" }) });
  if (!su.res.ok) su = await api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify({ email, password }) });
  ok("login del propietario", su.res.ok, su.text);
  const conn = await api("/api/settings/whatsapp", {
    method: "PUT",
    body: JSON.stringify({ wabaId: "WABA-E2E", phoneNumberId: "PN-E2E", token: "tok-e2e" }),
  });
  ok("WhatsApp conectado", conn.res.ok, conn.text);
  // 0080: conectar AGREGA un número; este guion trabaja con el principal, así
  // que deja solo el suyo (antes conectar reemplazaba).
  for (const n of (await api("/api/settings/whatsapp")).json?.numbers ?? []) {
    if (n.phoneNumberId !== "PN-E2E") await api(`/api/settings/whatsapp/numbers/${encodeURIComponent(n.phoneNumberId)}`, { method: "DELETE" });
  }
  const list = await api("/api/campaigns");
  if (list.res.status === 404) {
    console.error("El módulo Campañas está apagado para esta organización: enciéndelo (CAMPAIGNS=on o /platform).");
    process.exit(1);
  }
  await api("/api/campaigns/settings", {
    method: "PUT",
    body: JSON.stringify({
      failRatePercent: 20,
      failRateWindow: 50,
      pauseOnQualityRed: true,
      usagePausePercent: 95,
      rates: {},
      currency: null,
      replyWindowHours: 72,
      // 038 (PR 6): las secciones 1–7c mandan varias campañas de marketing a
      // las mismas personas a propósito; el tope de frecuencia se prueba en 7d.
      marketingMinDays: 0,
    }),
  });
  const tplName = `cupon_${RUN}`;
  const tpl = await api("/api/templates", {
    method: "POST",
    body: JSON.stringify({ name: tplName, language: "es_MX", category: "MARKETING", body: "Hola {{1}}, tu cupón es {{2}}." }),
  });
  ok("plantilla creada", tpl.res.status === 201, tpl.text);
  const tplId = tpl.json?.template?.id;
  await api("/api/dev/wa-mock/template-status", {
    method: "POST",
    body: JSON.stringify({ wabaId: "WABA-E2E", name: tplName, language: "es_MX", event: "APPROVED", notify: false }),
  });
  ok("sincronizada y aprobada", (await api("/api/templates/sync", { method: "POST" })).res.ok);

  /* ------------------------------------------------------------ */
  console.log("\n== 1. Audiencias: archivo, columnas, vista previa ==");
  const ana = num(31, "10001");
  const beto = num(32, "10002");
  const rows = [
    ["Persona", "Móvil 1", "Mail", "Cupón"],
    ["Ana E2E", ana, "ana@e2e.mx", "A10"],
    ["Beto E2E", beto, "beto@e2e.mx", "B20"],
    ["=cmd|' /C calc'!A0", "123", "", ""],
    ["Ana repetida", ana, "", ""],
    ["Sin cupón", num(33, "10003"), "", ""],
  ];
  const bytes = xlsx(rows);
  const p1 = await api("/api/campaigns/audiences/preview", { method: "POST", body: fileForm(`base-${RUN}.xlsx`, bytes) });
  ok(
    "encabezados desconocidos: pide «¿qué es cada columna?»",
    p1.res.ok && JSON.stringify(p1.json?.preview?.missing) === JSON.stringify(["name", "phone"]) && p1.json?.preview?.summary === null,
    p1.text
  );
  const mapping = { name: 0, phone: 1, email: 2 };
  const p2 = await api("/api/campaigns/audiences/preview", { method: "POST", body: fileForm(`base-${RUN}.xlsx`, bytes, { mapping }) });
  const s2 = p2.json?.preview?.summary;
  ok("con columnas asignadas: 3 válidas, 1 inválida, 1 duplicada", s2?.valid === 3 && s2?.invalid === 1 && s2?.duplicate === 1, p2.text);
  ok("la fila inválida viene marcada con motivo", (p2.json?.preview?.sample ?? []).some((r) => r.line === 4 && /dígitos/.test(r.error ?? "")), p2.text);
  ok("«Cupón» queda como columna para variables", JSON.stringify(p2.json?.preview?.extraColumns) === JSON.stringify(["Cupón"]), p2.text);

  const macro = await api("/api/campaigns/audiences/preview", {
    method: "POST",
    body: fileForm("macro.xlsx", xlsx([["nombre", "numero"]], { "xl/vbaProject.bin": new Uint8Array([1, 2, 3]) })),
  });
  ok("un Excel con macros → 415", macro.res.status === 415 && macro.json?.error?.code === "macros", macro.text);
  const xlsm = await api("/api/campaigns/audiences/preview", { method: "POST", body: fileForm("base.xlsm", bytes) });
  ok(".xlsm → 415", xlsm.res.status === 415, xlsm.text);
  const pdf = await api("/api/campaigns/audiences/preview", { method: "POST", body: fileForm("base.pdf", strToU8("x")) });
  ok("otro formato → 415", pdf.res.status === 415, pdf.text);

  const noDecl = await api("/api/campaigns/audiences", {
    method: "POST",
    body: fileForm(`base-${RUN}.xlsx`, bytes, { mapping, consentAnswer: "" }),
  });
  ok("sin responder la pregunta de consentimiento → 422", noDecl.res.status === 422 && noDecl.json?.error?.code === "consent_required", noDecl.text);
  const imp = await api("/api/campaigns/audiences", {
    method: "POST",
    body: fileForm(`base-${RUN}.xlsx`, bytes, { mapping, name: `Base ${RUN}`, consentAnswer: "yes" }),
  });
  const aud = imp.json?.audience;
  ok("base importada → 201", imp.res.status === 201 && aud?.counts?.members === 3, imp.text);
  ok("3 pueden recibir campañas (opt_in por la declaración)", aud?.consent?.optIn === 3, JSON.stringify(aud?.consent));
  ok("resumen por estado al importar", imp.json?.summary?.consent?.optIn === 3 && aud?.counts?.consentOptIn === 3, imp.text);
  ok("la base registra «declarado al importar»", aud?.consentSource === "declarado al importar", aud?.consentSource);

  // Un miembro pide la baja: la vista previa lo muestra y el tratamiento se aplica a todos.
  const miembros = (await api(`/api/contacts?tag=${aud?.tag?.id}`)).json?.contacts ?? [];
  // «Sin cupón»: no es la fila que la prueba usa como muestra de variables (Ana).
  const dadoDeBaja = miembros.find((c) => c.name === "Sin cupón");
  await api(`/api/contacts/${dadoDeBaja?.id}`, { method: "PATCH", body: JSON.stringify({ waConsent: "opt_out" }) });
  const prevBaja = await api("/api/campaigns/audiences/preview", { method: "POST", body: fileForm(`base-${RUN}.xlsx`, bytes, { mapping }) });
  ok("vista previa: 1 con baja, con desde cuándo", prevBaja.json?.preview?.optOut?.count === 1 && !!prevBaja.json?.preview?.optOut?.rows?.[0]?.since, prevBaja.text);
  const respeta = await api("/api/campaigns/audiences", {
    method: "POST",
    body: fileForm(`base-${RUN}.xlsx`, bytes, { mapping, name: `Base ${RUN} b`, consentAnswer: "yes", optOutTreatment: "respect" }),
  });
  ok("respetar: 2 aceptan, 1 baja", respeta.json?.summary?.consent?.optIn === 2 && respeta.json?.summary?.consent?.optOut === 1, respeta.text);
  const limbo = await api("/api/campaigns/audiences", {
    method: "POST",
    body: fileForm(`base-${RUN}.xlsx`, bytes, { mapping, name: `Base ${RUN} c`, consentAnswer: "yes", optOutTreatment: "desconocido" }),
  });
  ok("a sin confirmar: 1 pasa a desconocido", limbo.json?.summary?.consent?.toUnknown === 1 && limbo.json?.summary?.consent?.unknown === 1, limbo.text);
  await api(`/api/contacts/${dadoDeBaja?.id}`, { method: "PATCH", body: JSON.stringify({ waConsent: "opt_in" }) });
  const fails = await api(`/api/campaigns/audiences/${aud?.id}/failures`);
  ok("descarga de filas con error (CSV)", fails.res.ok && /linea,nombre,numero,motivo/.test(fails.text ?? ""), fails.text);
  ok("protegida contra fórmulas", (fails.text ?? "").includes("'=cmd"), fails.text);
  const sx = await api("/api/campaigns/audiences/sample?format=xlsx");
  ok("archivo de ejemplo .xlsx", sx.res.ok && /spreadsheetml/.test(sx.res.headers.get("content-type") ?? ""));
  const sc = await api("/api/campaigns/audiences/sample?format=csv");
  ok("archivo de ejemplo .csv", sc.res.ok && /nombre,numero,correo,etiquetas/.test(sc.text ?? ""), sc.text);

  /* ------------------------------------------------------------ */
  console.log("\n== 2. Revisar: excluidos, costo estimado, margen ==");
  const variables = [{ kind: "contact_name" }, { kind: "column", column: "Cupón" }];
  const prev = await api("/api/campaigns/preview", {
    method: "POST",
    body: JSON.stringify({ audience: { importId: aud?.id }, templateId: tplId, variables }),
  });
  const pv = prev.json?.preview;
  ok(
    "2 recibirán; excluidos: 1 sin valor de variable, 1 inválido, 1 duplicado",
    pv?.eligible === 2 && pv?.excluded?.missingVariable === 1 && pv?.excluded?.invalid === 1 && pv?.excluded?.duplicate === 1,
    prev.text
  );
  ok("sin tarifa capturada no hay costo estimado", pv?.estimate === null, prev.text);
  await api("/api/campaigns/settings", {
    method: "PUT",
    body: JSON.stringify({
      failRatePercent: 20,
      failRateWindow: 50,
      pauseOnQualityRed: true,
      usagePausePercent: 95,
      rates: { marketing: 0.5 },
      currency: "MXN",
      replyWindowHours: 72,
    }),
  });
  const prev2 = (
    await api("/api/campaigns/preview", {
      method: "POST",
      body: JSON.stringify({ audience: { importId: aud?.id }, templateId: tplId, variables }),
    })
  ).json?.preview;
  ok("con tarifa: 2 × 0.5 = 1 MXN estimado", prev2?.estimate?.amount === 1 && prev2?.estimate?.currency === "MXN", JSON.stringify(prev2));
  ok("la zona horaria del negocio viaja para programar", typeof prev2?.timezone === "string" && prev2.timezone.length > 0);

  /* ------------------------------------------------------------ */
  console.log("\n== 3. Prueba a un número propio, enviar, variables desde columnas ==");
  await api("/api/dev/wa-mock/outbox", { method: "DELETE" });
  const c1 = await api("/api/campaigns", {
    method: "POST",
    body: JSON.stringify({ name: `Cupones ${RUN}`, templateId: tplId, variables, audience: { importId: aud?.id } }),
  });
  ok("borrador creado", c1.res.status === 201, c1.text);
  const id1 = c1.json?.campaign?.id;
  const mine = num(39, "19999");
  const test = await api(`/api/campaigns/${id1}/test`, { method: "POST", body: JSON.stringify({ phone: mine }) });
  ok("prueba enviada", test.res.ok, test.text);
  const test2 = await api(`/api/campaigns/${id1}/test`, { method: "POST", body: JSON.stringify({ phone: mine }) });
  ok("otra prueba seguida → 429", test2.res.status === 429, test2.text);
  const outTest = (await api("/api/dev/wa-mock/outbox")).json?.outbox ?? [];
  const testMsg = outTest.find((m) => m.to === mine && m.body?.template?.name === tplName);
  ok(
    "la prueba lleva las variables de un destinatario real",
    JSON.stringify(testMsg?.body?.template?.components?.[0]?.parameters?.map((x) => x.text)) === JSON.stringify(["Prueba", "A10"]),
    JSON.stringify(testMsg?.body?.template)
  );
  ok("la prueba no cuenta en la campaña", (await campaign(api, id1))?.total === 0);

  const send = await api(`/api/campaigns/${id1}/send`, { method: "POST" });
  ok("enviar → 202", send.res.status === 202, send.text);
  let final1;
  const done1 = await hasta(async () => {
    final1 = await campaign(api, id1);
    return final1?.status === "completed";
  });
  ok("terminó", done1, JSON.stringify(final1));
  ok("2 enviados; excluidos guardados; costo estimado", final1?.counts?.sent === 2 && final1?.excluded?.missingVariable === 1 && final1?.estimatedCost === 1, JSON.stringify(final1));
  const out1 = (await api("/api/dev/wa-mock/outbox")).json?.outbox ?? [];
  const anaMsg = out1.find((m) => m.to === ana && m.body?.template?.name === tplName);
  ok(
    "{{1}} = nombre, {{2}} = columna «Cupón»",
    JSON.stringify(anaMsg?.body?.template?.components?.[0]?.parameters?.map((x) => x.text)) === JSON.stringify(["Ana", "A10"]),
    JSON.stringify(anaMsg?.body?.template)
  );

  /* ------------------------------------------------------------ */
  console.log("\n== 4. Pausar a mitad, reanudar sin duplicar ==");
  const slow = Array.from({ length: 8 }, (_, i) => num(20 + i, "55500")); // wa-mock tarda 700 ms
  const slowImp = await api("/api/campaigns/audiences", {
    method: "POST",
    body: fileForm(`lentos-${RUN}.csv`, strToU8(["nombre,numero", ...slow.map((n, i) => `Lento ${i},${n}`)].join("\n")), {
      consentAnswer: "yes",
    }),
  });
  ok("base de 8 importada (csv, columnas reconocidas)", slowImp.json?.audience?.counts?.members === 8, slowImp.text);
  await api("/api/dev/wa-mock/outbox", { method: "DELETE" });
  const c2 = await api("/api/campaigns", {
    method: "POST",
    body: JSON.stringify({
      name: `Lenta ${RUN}`,
      templateId: tplId,
      variables: [{ kind: "contact_name" }, { kind: "fixed", value: "LENTO" }],
      audience: { importId: slowImp.json?.audience?.id },
    }),
  });
  const id2 = c2.json?.campaign?.id;
  await api(`/api/campaigns/${id2}/send`, { method: "POST" });
  await hasta(async () => ((await outboxTo(api, tplName)).length >= 2), 20000, 100);
  const pause = await api(`/api/campaigns/${id2}/state`, { method: "POST", body: JSON.stringify({ action: "pause" }) });
  ok("pausar → en pausa", pause.res.ok && pause.json?.campaign?.status === "paused", pause.text);
  await sleep(2500); // lo que estaba en vuelo termina; nada nuevo sale
  const afterPause = (await outboxTo(api, tplName)).length;
  await sleep(2000);
  const stillPaused = await campaign(api, id2);
  ok(
    "en pausa no sale nada más",
    (await outboxTo(api, tplName)).length === afterPause && stillPaused?.counts?.pending > 0,
    JSON.stringify({ afterPause, counts: stillPaused?.counts })
  );
  const again = await api(`/api/campaigns/${id2}/state`, { method: "POST", body: JSON.stringify({ action: "pause" }) });
  ok("pausar dos veces → 409", again.res.status === 409, again.text);
  const resume = await api(`/api/campaigns/${id2}/state`, { method: "POST", body: JSON.stringify({ action: "resume" }) });
  ok("reanudar → enviando", resume.res.ok && resume.json?.campaign?.status === "sending", resume.text);
  let final2;
  const done2 = await hasta(async () => {
    final2 = await campaign(api, id2);
    return final2?.status === "completed";
  }, 40000);
  const to2 = await outboxTo(api, tplName);
  ok("reanudada termina", done2 && final2?.counts?.sent === 8, JSON.stringify(final2?.counts));
  ok("cada número recibió exactamente UNA plantilla", to2.length === 8 && new Set(to2).size === 8, JSON.stringify(to2));

  /* ------------------------------------------------------------ */
  console.log("\n== 5. Programar, pausar, cancelar ==");
  const c3 = await api("/api/campaigns", {
    method: "POST",
    body: JSON.stringify({ name: `Programada ${RUN}`, templateId: tplId, variables, audience: { importId: aud?.id } }),
  });
  const id3 = c3.json?.campaign?.id;
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const sch = await api(`/api/campaigns/${id3}/send`, { method: "POST", body: JSON.stringify({ scheduledLocal: { date: tomorrow, time: "09:30" } }) });
  ok("programada → scheduled con hora", sch.res.status === 202 && sch.json?.campaign?.status === "scheduled" && !!sch.json?.campaign?.scheduledAt, sch.text);
  const past = await api("/api/campaigns", {
    method: "POST",
    body: JSON.stringify({ name: `Pasada ${RUN}`, templateId: tplId, variables, audience: { importId: aud?.id } }),
  });
  const pastSend = await api(`/api/campaigns/${past.json?.campaign?.id}/send`, {
    method: "POST",
    body: JSON.stringify({ scheduledLocal: { date: "2020-01-01", time: "09:30" } }),
  });
  ok("programar en el pasado → 422", pastSend.res.status === 422, pastSend.text);
  await api(`/api/campaigns/${past.json?.campaign?.id}`, { method: "DELETE" });
  const p3 = await api(`/api/campaigns/${id3}/state`, { method: "POST", body: JSON.stringify({ action: "pause" }) });
  ok("pausar una programada", p3.json?.campaign?.status === "paused", p3.text);
  const r3 = await api(`/api/campaigns/${id3}/state`, { method: "POST", body: JSON.stringify({ action: "resume" }) });
  ok("reanudar una programada → vuelve a esperar su hora", r3.json?.campaign?.status === "scheduled", r3.text);
  const x3 = await api(`/api/campaigns/${id3}/state`, { method: "POST", body: JSON.stringify({ action: "cancel" }) });
  ok("cancelar → cancelada, nadie pendiente", x3.json?.campaign?.status === "cancelled" && x3.json?.campaign?.counts?.skipped === 2, x3.text);

  /* ------------------------------------------------------------ */
  console.log("\n== 6. Pausa de seguridad automática y su aviso ==");
  await api("/api/campaigns/settings", {
    method: "PUT",
    body: JSON.stringify({
      failRatePercent: 50,
      failRateWindow: 10,
      pauseOnQualityRed: true,
      usagePausePercent: 95,
      rates: { marketing: 0.5 },
      currency: "MXN",
      replyWindowHours: 72,
    }),
  });
  const bad = Array.from({ length: 25 }, (_, i) => num(40 + i, "13100")); // wa-mock: 131000
  const badImp = await api("/api/campaigns/audiences", {
    method: "POST",
    body: fileForm(`fallan-${RUN}.csv`, strToU8(["nombre,numero", ...bad.map((n, i) => `Falla ${i},${n}`)].join("\n")), {
      consentAnswer: "yes",
    }),
  });
  const c4 = await api("/api/campaigns", {
    method: "POST",
    body: JSON.stringify({
      name: `Falla ${RUN}`,
      templateId: tplId,
      variables: [{ kind: "contact_name" }, { kind: "fixed", value: "X" }],
      audience: { importId: badImp.json?.audience?.id },
    }),
  });
  const id4 = c4.json?.campaign?.id;
  await api(`/api/campaigns/${id4}/send`, { method: "POST" });
  let final4;
  await hasta(async () => {
    final4 = await campaign(api, id4);
    return final4?.status === "paused";
  }, 30000);
  ok("se pausó sola por la tasa de fallos", final4?.status === "paused" && final4?.autoPaused === true, JSON.stringify(final4));
  ok("con el motivo en español", /fallaron \d+ de los últimos 10/.test(final4?.pauseReason ?? ""), final4?.pauseReason);
  ok("no quemó toda la base", (final4?.counts?.pending ?? 0) > 0, JSON.stringify(final4?.counts));
  const alerts = await api("/api/campaigns/alerts");
  ok("aparece en los avisos de la app", (alerts.json?.paused ?? []).some((p) => p.id === id4), alerts.text);

  /* ------------------------------------------------------------ */
  console.log("\n== 7. El Asesor no entra (403) ==");
  const advEmail = "asesor.campanas.e2e@vocero.test";
  const alta = await api("/api/settings/team", {
    method: "POST",
    body: JSON.stringify({ name: "Asesor Campañas E2E", email: advEmail, password, role: "asesor" }),
  });
  ok("alta del asesor", alta.res.status === 201 || alta.res.status === 409, alta.text);
  const adv = cliente();
  const login = await adv.api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify({ email: advEmail, password }) });
  ok("el asesor entra", login.res.ok, login.text);
  for (const [path, method] of [
    ["/api/campaigns", "GET"],
    ["/api/campaigns/audiences", "GET"],
    [`/api/campaigns/${id4}/state`, "POST"],
    ["/api/campaigns/settings", "GET"],
    ["/api/campaigns/audiences/sample", "GET"],
  ]) {
    const r = await adv.api(path, { method, ...(method === "POST" ? { body: JSON.stringify({ action: "resume" }) } : {}) });
    ok(`asesor ${method} ${path.replace(id4, ":id")} → 403`, r.res.status === 403, r.text);
  }

  /* ------------------------------------------------------------ */
  console.log("\n== 7b. Métricas (PR 3): base propia, analíticas de Meta y CSV ==");
  // Ana respondió a «Cupones»: cuenta como respuesta (dentro de 72 h).
  await api("/api/dev/wa-mock/inbound", {
    method: "POST",
    body: JSON.stringify({ phoneNumberId: "PN-E2E", from: ana, name: "Ana", text: "¡Gracias!", waMessageId: `wamid.e2e.metricas.${RUN}` }),
  });
  await api("/api/dev/wa-mock/analytics", { method: "POST", body: JSON.stringify({ templateAnalyticsDisabled: false, sync: true }) });
  let met;
  const metOk = await hasta(async () => {
    met = (await api("/api/campaigns/metrics")).json;
    return (met?.campaigns ?? []).find((c) => c.id === id1)?.replied >= 1;
  });
  const row1 = (met?.campaigns ?? []).find((c) => c.id === id1);
  ok("la campaña aparece en la tabla comparativa con su respuesta", metOk && row1?.sent === 2 && row1?.replied >= 1, JSON.stringify(row1));
  ok("costo por campaña = Estimado (2 × 0.5)", row1?.estimatedCost === 1, JSON.stringify(row1));
  ok("KPIs del periodo: enviados ≥ 10 y fallidos con motivo en español", met?.totals?.sent >= 10 && (met?.failureReasons ?? []).every((f) => typeof f.reason === "string" && f.reason.length > 0), JSON.stringify(met?.totals));
  ok("ventana de respuestas de campaign_settings (72 h)", met?.replyWindowHours === 72);
  ok("serie por día con todos los días del periodo", (met?.series ?? []).length === met?.period?.days, String(met?.series?.length));
  ok("reportado por Meta sincronizado (pricing_analytics)", met?.cost?.reported > 0 && met?.cost?.reportedCurrency === "MXN" && met?.sync?.pricing?.status === "ok", JSON.stringify(met?.cost));
  ok("estimado junto a reportado, con la diferencia", met?.cost?.estimated !== null && typeof met?.cost?.difference === "number", JSON.stringify(met?.cost));
  ok("analíticas de plantillas al día", met?.sync?.template?.status === "ok" && (met?.templates ?? []).some((t) => t.name === tplName), JSON.stringify(met?.sync));
  const otroNum = (await api("/api/campaigns/metrics?phone=PN-OTRO")).json;
  ok("filtro por número: otro número no ve las campañas", otroNum?.totals?.sent === 0, JSON.stringify(otroNum?.totals));
  const malPeriodo = await api("/api/campaigns/metrics?from=2026-02-31");
  ok("periodo inválido → 422", malPeriodo.res.status === 422, malPeriodo.text);
  const csv = await api("/api/campaigns/metrics/export");
  ok(
    "exportación CSV con la campaña y el total",
    csv.res.ok && (csv.res.headers.get("content-type") ?? "").includes("text/csv") && csv.text.includes(`Cupones ${RUN}`) && csv.text.includes("Total del periodo"),
    csv.text.slice(0, 200)
  );
  // Meta: «las analíticas de plantillas no están activas» → se dice, lo demás sigue.
  await api("/api/dev/wa-mock/analytics", { method: "POST", body: JSON.stringify({ templateAnalyticsDisabled: true, sync: true }) });
  const metOff = (await api("/api/campaigns/metrics")).json;
  ok("analíticas de plantillas no activas: se avisa", metOff?.sync?.template?.status === "not_enabled", JSON.stringify(metOff?.sync));
  ok("…y lo demás funciona (KPIs y costo reportado)", metOff?.totals?.sent >= 10 && metOff?.cost?.reported > 0 && metOff?.sync?.pricing?.status === "ok");

  /* ------------------------------------------------------------ */
  console.log("\n== 7c. Etiqueta para todos los contactos de la base ==");
  const refName = `Referido ${RUN}`;
  const tp = [num(74, "10074"), num(75, "10075")];
  const tagBase = (n) => xlsx([["Persona", "Móvil", "Etiquetas"], [`Tag A ${RUN}`, n[0], "Zona"], [`Tag B ${RUN}`, n[1], ""], ["Mal", "12", ""]]);
  const conNueva = await api("/api/campaigns/audiences", {
    method: "POST",
    body: fileForm(`tag-api-${RUN}.xlsx`, tagBase(tp), { mapping: { name: 0, phone: 1, tags: 2 }, consentAnswer: "yes", name: "ADMON REFERIDO", extraTagName: refName, extraTagColor: "verde" }),
  });
  ok("importar con etiqueta nueva → 201", conNueva.res.status === 201, conNueva.text);
  ok("la etiqueta automática de la base sigue ahí", conNueva.json?.audience?.tag?.name === `Import: tag-api-${RUN}.xlsx`, conNueva.text);
  ok("y la nueva viene en el resumen", conNueva.json?.summary?.extraTag?.name === refName, conNueva.text);
  const tagsList = (await api("/api/contact-tags")).json?.tags ?? [];
  const refTag = tagsList.find((t) => t.name === refName);
  ok("la etiqueta nueva existe con su color", refTag?.color === "verde" && refTag?.contactCount === 2, JSON.stringify(refTag));
  const dup = await api("/api/campaigns/audiences", {
    method: "POST",
    body: fileForm(`tag-dup-${RUN}.xlsx`, tagBase([num(76, "10076"), num(77, "10077")]), { mapping: { name: 0, phone: 1 }, consentAnswer: "yes", extraTagName: refName }),
  });
  ok("crear una etiqueta con nombre repetido → 409 y no importa", dup.res.status === 409, dup.text);
  const badColor = await api("/api/campaigns/audiences", {
    method: "POST",
    body: fileForm(`tag-color-${RUN}.xlsx`, tagBase(tp), { mapping: { name: 0, phone: 1 }, consentAnswer: "yes", extraTagName: `Otra ${RUN}`, extraTagColor: "fucsia" }),
  });
  ok("color fuera de la paleta → 422", badColor.res.status === 422, badColor.text);
  const sinTag = await api("/api/campaigns/audiences", {
    method: "POST",
    body: fileForm(`tag-ajena-${RUN}.xlsx`, tagBase(tp), { mapping: { name: 0, phone: 1 }, consentAnswer: "yes", extraTagId: "tag_no_existe" }),
  });
  ok("etiqueta inexistente o de otra organización → 404", sinTag.res.status === 404, sinTag.text);
  const conExistente = await api("/api/campaigns/audiences", {
    method: "POST",
    body: fileForm(`tag-exist-${RUN}.xlsx`, tagBase(tp), { mapping: { name: 0, phone: 1, tags: 2 }, consentAnswer: "yes", extraTagId: refTag?.id ?? "" }),
  });
  ok("reimportar con la etiqueta existente → 201", conExistente.res.status === 201, conExistente.text);
  const refDespues = ((await api("/api/contact-tags")).json?.tags ?? []).find((t) => t.name === refName);
  ok("sin duplicar: sigue en 2 contactos", refDespues?.contactCount === 2, JSON.stringify(refDespues));

  /* ------------------------------------------------------------ */
  console.log("\n== 7d. Marketing (038 PR 6): baja 131050 de Meta, frecuencia y plantilla pausada ==");
  const settingsMk = (extra) =>
    api("/api/campaigns/settings", {
      method: "PUT",
      body: JSON.stringify({
        failRatePercent: 20,
        failRateWindow: 50,
        pauseOnQualityRed: true,
        usagePausePercent: 95,
        rates: { marketing: 0.5 },
        currency: "MXN",
        replyWindowHours: 72,
        ...extra,
      }),
    });
  const s7 = await settingsMk({ marketingMinDays: 7 });
  ok("frecuencia de marketing: 7 días guardados", s7.json?.settings?.marketingMinDays === 7, s7.text);
  const s91 = await settingsMk({ marketingMinDays: 91 });
  ok("más de 90 días → 422", s91.res.status === 422, s91.text);
  const sKeep = await settingsMk({});
  ok("guardar sin el campo conserva los 7 días", sKeep.json?.settings?.marketingMinDays === 7, sKeep.text);

  // mk[2] termina en 31050: el wa-mock responde 131050 al enviarle (síncrono).
  const mk = [num(80, "10080"), num(81, "10081"), num(82, "31050")];
  const mkImp = await api("/api/campaigns/audiences", {
    method: "POST",
    body: fileForm(`marketing-${RUN}.csv`, strToU8(["nombre,numero", ...mk.map((n, i) => `Mk ${i} ${RUN},${n}`)].join("\n")), {
      consentAnswer: "yes",
    }),
  });
  const mkAud = mkImp.json?.audience;
  ok("base de marketing importada (3)", mkAud?.counts?.members === 3, mkImp.text);
  const mkContacts = (await api(`/api/contacts?tag=${mkAud?.tag?.id}`)).json?.contacts ?? [];
  const mkId = (phone) => mkContacts.find((c) => c.phone === phone)?.id;
  const mkVars = [{ kind: "contact_name" }, { kind: "fixed", value: "MK" }];
  await api("/api/dev/wa-mock/outbox", { method: "DELETE" });
  const c5 = await api("/api/campaigns", {
    method: "POST",
    body: JSON.stringify({ name: `Marketing ${RUN}`, templateId: tplId, variables: mkVars, audience: { importId: mkAud?.id } }),
  });
  const id5 = c5.json?.campaign?.id;
  await api(`/api/campaigns/${id5}/send`, { method: "POST" });
  let final5;
  await hasta(async () => {
    final5 = await campaign(api, id5);
    return final5?.status === "completed";
  });
  ok("campaña de marketing: 2 enviados, 1 fallido (131050)", final5?.counts?.sent === 2 && final5?.counts?.failed === 1, JSON.stringify(final5?.counts));
  const sync131050 = (await api(`/api/contacts/${mkId(mk[2])}`)).json?.contact;
  ok("131050 en la respuesta del envío: el contacto queda marcado", !!sync131050?.waMarketingOptOutAt, JSON.stringify(sync131050));
  ok("…sin tocar su consentimiento (sigue opt_in)", sync131050?.waConsent === "opt_in", sync131050?.waConsent);

  // El mismo aviso por el webhook (asíncrono): el mensaje de mk[0] llega `failed` con 131050.
  const out5 = (await api("/api/dev/wa-mock/outbox")).json?.outbox ?? [];
  const wamid0 = out5.find((m) => m.to === mk[0] && m.body?.template?.name === tplName)?.waMessageId;
  const st = await api("/api/dev/wa-mock/status", {
    method: "POST",
    body: JSON.stringify({ waMessageId: wamid0, status: "failed", errorCode: 131050, errorMessage: "User has stopped marketing messages" }),
  });
  ok("estado failed 131050 entregado al webhook", st.res.ok, st.text);
  const asyncOk = await hasta(async () => !!(await api(`/api/contacts/${mkId(mk[0])}`)).json?.contact?.waMarketingOptOutAt, 15000);
  ok("131050 por el webhook: el contacto queda marcado", asyncOk);
  const linea0 = (await api(`/api/contacts/${mkId(mk[0])}/timeline`)).json?.items ?? [];
  ok("la línea de tiempo lo dice", linea0.some((i) => i.kind === "marketing_opt_out" && i.detail?.action === "set"), JSON.stringify(linea0.slice(0, 5)));

  const prevMk = async () =>
    (
      await api("/api/campaigns/preview", {
        method: "POST",
        body: JSON.stringify({ audience: { importId: mkAud?.id }, templateId: tplId, variables: mkVars }),
      })
    ).json?.preview;
  const pm = await prevMk();
  ok(
    "otra de marketing: nadie; 2 bajas 131050 y 1 con marketing reciente",
    pm?.eligible === 0 && pm?.excluded?.marketingOptOut === 2 && pm?.excluded?.recentMarketing === 1,
    JSON.stringify(pm)
  );
  const c6 = await api("/api/campaigns", {
    method: "POST",
    body: JSON.stringify({ name: `Marketing otra ${RUN}`, templateId: tplId, variables: mkVars, audience: { importId: mkAud?.id } }),
  });
  const send6 = await api(`/api/campaigns/${c6.json?.campaign?.id}/send`, { method: "POST" });
  ok("lanzarla → 422 con el motivo de marketing", send6.res.status === 422 && /campaña de marketing/.test(send6.text ?? ""), send6.text);
  await api(`/api/campaigns/${c6.json?.campaign?.id}`, { method: "DELETE" });

  const utilName = `aviso_${RUN}`;
  const util = await api("/api/templates", {
    method: "POST",
    body: JSON.stringify({ name: utilName, language: "es_MX", category: "UTILITY", body: "Hola {{1}}, tu aviso es {{2}}." }),
  });
  await api("/api/dev/wa-mock/template-status", {
    method: "POST",
    body: JSON.stringify({ wabaId: "WABA-E2E", name: utilName, language: "es_MX", event: "APPROVED", notify: false }),
  });
  await api("/api/templates/sync", { method: "POST" });
  const pu = (
    await api("/api/campaigns/preview", {
      method: "POST",
      body: JSON.stringify({ audience: { importId: mkAud?.id }, templateId: util.json?.template?.id, variables: mkVars }),
    })
  ).json?.preview;
  ok("utilidad a la misma base: les llega a los 3 (ni frecuencia ni 131050 aplican)", pu?.eligible === 3 && pu?.excluded?.marketingOptOut === 0, JSON.stringify(pu));

  await settingsMk({ marketingMinDays: 0 });
  const pm0 = await prevMk();
  ok("tope en 0: el reciente entra; las bajas 131050 siguen fuera", pm0?.eligible === 1 && pm0?.excluded?.marketingOptOut === 2, JSON.stringify(pm0));
  const clr = await api(`/api/contacts/${mkId(mk[0])}`, { method: "PATCH", body: JSON.stringify({ clearMarketingOptOut: true }) });
  ok("una persona quita la marca", clr.res.ok && clr.json?.contact?.waMarketingOptOutAt === null, clr.text);
  ok("…y vuelve a entrar a marketing", (await prevMk())?.eligible === 2);

  // Meta pausa la plantilla por calidad: la campaña programada se pausa sola, con el motivo.
  const c7 = await api("/api/campaigns", {
    method: "POST",
    body: JSON.stringify({ name: `Marketing programada ${RUN}`, templateId: tplId, variables: mkVars, audience: { importId: mkAud?.id } }),
  });
  const id7 = c7.json?.campaign?.id;
  const sch7 = await api(`/api/campaigns/${id7}/send`, { method: "POST", body: JSON.stringify({ scheduledLocal: { date: tomorrow, time: "08:45" } }) });
  ok("programada para mañana", sch7.json?.campaign?.status === "scheduled", sch7.text);
  const paus = await api("/api/dev/wa-mock/template-status", {
    method: "POST",
    body: JSON.stringify({ wabaId: "WABA-E2E", name: tplName, language: "es_MX", event: "PAUSED", reason: "LOW_QUALITY" }),
  });
  ok("webhook: Meta pausó la plantilla", paus.res.ok, paus.text);
  let final7;
  const paused7 = await hasta(async () => {
    final7 = await campaign(api, id7);
    return final7?.status === "paused";
  }, 15000);
  ok("la campaña programada quedó en pausa automática", paused7 && final7?.autoPaused === true, JSON.stringify(final7));
  ok(
    "con el motivo: plantilla y calidad",
    (final7?.pauseReason ?? "").includes(`«${tplName}»`) && /pausó por calidad \(LOW_QUALITY\)/.test(final7?.pauseReason ?? ""),
    final7?.pauseReason
  );
  ok("aparece en los avisos de la app", ((await api("/api/campaigns/alerts")).json?.paused ?? []).some((p) => p.id === id7));
  const nueva = await api("/api/campaigns", {
    method: "POST",
    body: JSON.stringify({ name: `Con pausada ${RUN}`, templateId: tplId, variables: mkVars, audience: { importId: mkAud?.id } }),
  });
  ok("con la plantilla pausada no se crea otra campaña → 422", nueva.res.status === 422 && /pausó por calidad/.test(nueva.text ?? ""), nueva.text);
  await api("/api/dev/wa-mock/template-status", {
    method: "POST",
    body: JSON.stringify({ wabaId: "WABA-E2E", name: tplName, language: "es_MX", event: "APPROVED" }),
  });
  await hasta(async () => ((await api("/api/templates")).json?.templates ?? []).some((t) => t.id === tplId && t.sendable !== false), 15000);
  ok("Meta la reactiva: la campaña NO se reanuda sola", (await campaign(api, id7))?.status === "paused");
  const x7 = await api(`/api/campaigns/${id7}/state`, { method: "POST", body: JSON.stringify({ action: "cancel" }) });
  ok("se cancela a mano", x7.json?.campaign?.status === "cancelled", x7.text);
  await settingsMk({ marketingMinDays: 7 });

  /* ------------------------------------------------------------ */
  console.log("\n== 8. Interfaz (navegador real) ==");
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
  try {
    const ctx = await browser.newContext();
    const host = new URL(BASE).hostname;
    await ctx.addCookies(
      owner.cookie().split("; ").map((c) => {
        const [n, ...v] = c.split("=");
        return { name: n, value: v.join("="), domain: host, path: "/" };
      })
    );
    const page = await ctx.newPage();
    page.on("dialog", (d) => void d.accept());

    await page.goto(`${BASE}/campaigns`, { timeout: 180000 });
    ok("pestañas Campañas / Audiencias / Métricas", await page.getByRole("navigation", { name: "Secciones de Marketing" }).isVisible());
    const banner = page.getByTestId("campaign-pause-banner");
    ok("aviso de pausa de seguridad visible", await banner.waitFor({ timeout: 45000 }).then(() => true, () => false));

    await page.goto(`${BASE}/campaigns/metrics`, { timeout: 180000 });
    await page.getByTestId("kpi-sent").waitFor({ timeout: 45000 });
    ok("UI Métricas: KPIs con porcentajes", /%/.test(await page.getByTestId("kpi-delivered").innerText()));
    ok("UI Métricas: costo «Estimado» junto a «Reportado por Meta»", (await page.getByTestId("kpi-cost").innerText()).includes("Estimado") && /\d/.test(await page.getByTestId("cost-reported").innerText()));
    ok("UI Métricas: tabla comparativa de campañas", (await page.getByTestId("metrics-campaigns").innerText()).includes(`Cupones ${RUN}`));
    ok("UI Métricas: aviso de analíticas de plantillas no activas", await page.getByTestId("template-analytics-disabled").isVisible());
    ok("UI Métricas: tarjeta «Salud del número»", await page.getByTestId("phone-health-card").isVisible());
    const [descarga] = await Promise.all([page.waitForEvent("download"), page.getByTestId("metrics-export").click()]);
    ok("UI Métricas: descarga el CSV", /^metricas-campanas-.*\.csv$/.test(descarga.suggestedFilename()), descarga.suggestedFilename());
    await api("/api/dev/wa-mock/analytics", { method: "POST", body: JSON.stringify({ templateAnalyticsDisabled: false }) });

    // 038 (PR 6): el tope de frecuencia en Ajustes de envío.
    await page.goto(`${BASE}/campaigns/settings`, { timeout: 180000 });
    const dias = page.getByLabel("Días entre campañas de marketing");
    await dias.waitFor({ timeout: 45000 });
    ok("UI Ajustes: «Frecuencia de marketing» con 7 días", (await dias.inputValue()) === "7");
    // 038 (PR 6): el aviso 131050 en el panel del contacto, y quitarlo.
    await page.goto(`${BASE}/inbox?contact=${mkId(mk[2])}`, { timeout: 180000, waitUntil: "domcontentloaded" });
    // Paquete C: bajo 1536 px Detalles arranca cerrado; se abre con su botón.
    const abrirDetalles = page.getByRole("button", { name: "Mostrar detalles" });
    if (await abrirDetalles.first().waitFor({ timeout: 45000 }).then(() => true, () => false)) await abrirDetalles.first().click();
    const mas = page.getByRole("button", { name: "Más detalles" });
    if (await mas.first().waitFor({ timeout: 45000 }).then(() => true, () => false)) await mas.first().click();
    const aviso = page.getByText(/Dejó de recibir promociones de tu negocio desde WhatsApp/).first();
    ok("UI contacto: aviso de la baja de marketing (131050)", await aviso.waitFor({ timeout: 45000 }).then(() => true, () => false));
    await page.getByRole("button", { name: "Volvió a aceptar promociones" }).first().click();
    ok("UI contacto: «Volvió a aceptar promociones» quita el aviso", await aviso.waitFor({ state: "detached", timeout: 30000 }).then(() => true, () => false));
    ok("…y la marca en la BD", (await api(`/api/contacts/${mkId(mk[2])}`)).json?.contact?.waMarketingOptOutAt === null);

    // Audiencias: subir con columnas desconocidas, asignarlas, revisar e importar.
    await page.goto(`${BASE}/campaigns/audiences`, { timeout: 180000 });
    await page.getByTestId("audience-new").click();
    const uiPhones = [num(70, "10070"), num(71, "10071")];
    await page.getByTestId("audience-file").setInputFiles({
      name: `ui-${RUN}.xlsx`,
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(xlsx([["Persona", "Móvil 1", "Cupón"], ["Uri UI", uiPhones[0], "U1"], ["Vero UI", uiPhones[1], "V2"], ["Mal", "12", ""]])),
    });
    await page.getByTestId("consent-question").waitFor({ timeout: 45000 });
    ok("UI: la pregunta de consentimiento va antes de la vista previa", (await page.getByTestId("audience-mapping").count()) === 0);
    ok("UI: sin responder no se puede importar", (await page.getByTestId("audience-import").count()) === 0);
    await page.getByTestId("consent-yes").check();
    await page.getByTestId("audience-mapping").waitFor({ timeout: 45000 });
    ok("UI: pide «¿qué es cada columna?»", true);
    await page.getByTestId("map-name").selectOption("0");
    await page.getByTestId("map-phone").selectOption("1");
    await page.getByRole("button", { name: "Aplicar columnas" }).click();
    await page.getByTestId("audience-preview-table").waitFor({ timeout: 45000 });
    ok("UI: la fila inválida aparece en rojo", (await page.locator('[data-invalid="true"]').count()) === 1);
    await page.getByTestId("audience-import").click();
    await page.getByTestId("audience-result").waitFor({ timeout: 45000 });
    ok("UI: base importada con su resumen", await page.getByTestId("audience-result").getByText("Creados").isVisible());
    ok("UI: resumen por estado de consentimiento", /2\s+acepta mensajes/i.test(await page.getByTestId("consent-result").innerText()));
    const uiAud = ((await api("/api/campaigns/audiences")).json?.audiences ?? []).find((a) => a.fileName === `ui-${RUN}.xlsx`);

    // Asistente de 3 pasos desde la base recién subida.
    await page.goto(`${BASE}/campaigns/new?audience=${uiAud?.id}`, { timeout: 180000 });
    await page.getByTestId("wizard-step-audience").waitFor({ timeout: 45000 });
    await page.getByTestId("audience-preview").getByText("Le llegará a").waitFor({ timeout: 45000 });
    ok("UI paso 1: cuántos recibirán", (await page.getByTestId("audience-preview").innerText()).includes("2"));
    await page.getByTestId("wizard-next-1").click();
    await page.getByLabel("Nombre interno").fill(`UI ${RUN}`);
    await page.getByLabel("Plantilla").selectOption(tplId);
    await page.getByLabel("Tipo de {{1}}").selectOption("contact_name");
    await page.getByLabel("Tipo de {{2}}").selectOption("column");
    ok("UI paso 2: burbuja de WhatsApp con la vista previa", (await page.getByTestId("whatsapp-bubble").innerText()).includes("Hola Ana, tu cupón es [Cupón]"));
    await page.getByTestId("wizard-next-2").click();
    await page.getByTestId("review-summary").waitFor({ timeout: 45000 });
    ok("UI paso 3: costo marcado como Estimado", (await page.getByTestId("review-cost").innerText()).includes("Estimado"));
    ok("UI paso 3: margen del límite", await page.getByTestId("review-limit").isVisible());
    await page.getByTestId("test-phone").fill(num(79, "19979"));
    await page.getByTestId("test-send").click();
    await page.getByTestId("test-result").waitFor({ timeout: 45000 });
    ok("UI: prueba enviada", (await page.getByTestId("test-result").innerText()).includes("Prueba enviada"));
    await page.getByTestId("when-later").check();
    await page.getByTestId("schedule-date").fill(tomorrow);
    await page.getByTestId("schedule-time").fill("10:15");
    await page.getByTestId("wizard-confirm").click();
    await page.getByTestId("wizard-launch").click();
    await page.getByTestId("campaign-scheduled").waitFor({ timeout: 60000 });
    ok("UI: programada y en su detalle", true);
    await page.getByTestId("campaign-pause").click();
    await page.getByTestId("campaign-pause-reason").waitFor({ timeout: 45000 });
    ok("UI: pausada a mano con su motivo", (await page.getByTestId("campaign-pause-reason").innerText()).includes("Pausada a mano"));
    await page.getByTestId("campaign-cancel").click();
    await page.getByText("Cancelada", { exact: true }).waitFor({ timeout: 45000 });
    ok("UI: cancelada", true);

    // Contactos → Importar CSV: la misma pregunta antes de la vista previa y el panel de bajas.
    const [uiBaja, uiNueva] = [num(72, "10072"), num(73, "10073")];
    const bajaForm = new FormData();
    bajaForm.set("file", new Blob([`name,phone,waConsent\nBaja UI,${uiBaja},opt_out\n`]), `baja-${RUN}.csv`);
    bajaForm.set("consentAnswer", "unknown");
    await api("/api/contacts/import", { method: "POST", body: bajaForm });
    await page.goto(`${BASE}/contacts`, { timeout: 180000 });
    await page.getByRole("button", { name: "Importar" }).click();
    await page.locator("#import-file").setInputFiles({
      name: `contactos-${RUN}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(`name,phone\nBaja UI,${uiBaja}\nNueva UI,${uiNueva}\n`),
    });
    await page.getByTestId("consent-question").waitFor({ timeout: 45000 });
    ok("UI Contactos: pregunta antes de la vista previa", (await page.getByTestId("import-preview").count()) === 0);
    ok("UI Contactos: sin responder no se importa", await page.getByTestId("import-submit").isDisabled());
    await page.getByTestId("consent-yes").check();
    await page.getByTestId("opt-out-panel").waitFor({ timeout: 45000 });
    ok("UI Contactos: 1 con baja en la vista previa", (await page.getByTestId("opt-out-count").innerText()).trim() === "1");
    ok("UI Contactos: el Propietario ve los tres tratamientos", (await page.locator('[data-testid^="opt-out-"][type="radio"]').count()) === 3);
    ok("UI Contactos: sin elegir tratamiento no se importa", await page.getByTestId("import-submit").isDisabled());
    await page.getByTestId("opt-out-respect").check();
    const accepted = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === `${BASE}/api/contacts/import`
    );
    await page.getByTestId("import-submit").click();
    const status = (await accepted).status();
    ok("UI Contactos: se acepta el trabajo en segundo plano → 202", status === 202, status);
    const avisoImportacion = page.getByTestId("contact-import-status");
    await avisoImportacion.getByRole("button", { name: "Ver resumen", exact: true }).click({ timeout: 45000 });
    ok("UI Contactos: el aviso queda disponible al cerrar el importador", (await page.getByTestId("import-submit").count()) === 0);
    const res = await page.getByTestId("import-summary").innerText({ timeout: 45000 });
    ok("UI Contactos: resumen 1 acepta · 1 no quiere", /1\s+acepta mensajes/i.test(res) && /1\s+no quiere mensajes/i.test(res), res);

    // Etiqueta para todos los contactos de la base: elegirla/crearla en el
    // asistente y verla en la cápsula de etiquetas de la Bandeja.
    const uiTagPhone = num(78, "10078");
    const uiTagName = `Tag UI ${RUN}`;
    const uiTagLabel = `Referido UI ${RUN}`;
    await page.goto(`${BASE}/campaigns/audiences`, { timeout: 180000 });
    await page.getByTestId("audience-new").click();
    await page.getByTestId("audience-file").setInputFiles({
      name: `tagui-${RUN}.xlsx`,
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(xlsx([["Nombre", "Teléfono"], [uiTagName, uiTagPhone]])),
    });
    await page.getByTestId("consent-question").waitFor({ timeout: 45000 });
    await page.getByTestId("consent-yes").check();
    await page.getByTestId("audience-extra-tag").waitFor({ timeout: 45000 });
    await page.getByTestId("audience-extra-tag").selectOption("__new__");
    await page.getByTestId("audience-extra-tag-name").fill(uiTagLabel);
    await page.getByRole("radio", { name: "morado" }).click();
    await page.getByTestId("audience-import").click();
    await page.getByTestId("audience-result").waitFor({ timeout: 45000 });
    ok("UI: el resultado nombra la etiqueta elegida", (await page.getByTestId("audience-result").innerText()).includes(uiTagLabel));
    await api("/api/dev/wa-mock/inbound", {
      method: "POST",
      body: JSON.stringify({ phoneNumberId: "PN-E2E", from: uiTagPhone, name: uiTagName, text: "Hola", waMessageId: `wamid.e2e.tagui.${RUN}` }),
    });
    await page.goto(`${BASE}/inbox`, { timeout: 180000, waitUntil: "domcontentloaded" });
    const filaTag = page.locator("[data-conversation-row]", { hasText: uiTagName }).first();
    ok("UI Bandeja: aparece el chat del contacto importado", await filaTag.waitFor({ timeout: 120000 }).then(() => true, () => false));
    const capLabel = (await filaTag.getByRole("button", { name: /^Etiquetas:/ }).getAttribute("aria-label")) ?? "";
    ok("UI Bandeja: lleva la etiqueta elegida", capLabel.includes(uiTagLabel), capLabel);
    // Etiquetas limpias: la automática «Import: archivo» es de sistema y no sale en la cápsula.
    ok("UI Bandeja: la automática de la base NO sale (es de sistema)", !capLabel.includes("Import:"), capLabel);
  } catch (err) {
    ok("interfaz sin errores", false, err?.message ?? String(err));
  } finally {
    await browser.close();
  }

  console.log(`\n${checks - failures}/${checks} verificaciones OK`);
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
