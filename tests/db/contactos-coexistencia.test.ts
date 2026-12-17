import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getSystemDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { sessionContext, type SessionContext } from "@/lib/auth/session";
import { GET, POST } from "@/app/api/contacts/route";
import { GET as exportar } from "@/app/api/contacts/export/route";
import { processWhatsAppPayload } from "@/server/inbox/process-payload";
import { processHistoryValue, processStateSyncValue } from "@/server/whatsapp/coexistence";
import { borrarOrganizaciones, contarDatosDeClientes, crearOrganizacion } from "./fixtures";

const h = vi.hoisted(() => ({ session: null as SessionContext | null }));
vi.mock("@/lib/auth/session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...real,
    requireSession: async () => {
      if (!h.session) throw new real.UnauthorizedError();
      return h.session;
    },
    getSessionOrNull: async () => h.session,
  };
});

const owner = newId("user"), asesor = newId("user"), privado = newId("directNumber");
type Org = Awaited<ReturnType<typeof crearOrganizacion>>;
let a: Org, b: Org;
const db = () => getSystemDb();
const agenda = "525515550001", historial = "525515550002", ambos = "525515550003";
const previo = "525515550004", oculto = "525515550005", archivado = "525515550006", normal = "525515550007";
const historyId = "wamid.historial." + newId("message");
const add = (phone: string, full_name = "En agenda") => ({ type: "contact", action: "add", contact: { phone_number: phone, full_name } });
const msg = (id: string, from: string) => ({ from, type: "text", id, timestamp: "1722800000", text: { body: "Historial de prueba" } });
const meta = (org: Org) => ({ phone_number_id: org.phoneNumberId, display_phone_number: "525512350000" });
const ficha = async (org: Org, identity: string) => (await db().select().from(schema.contact)
  .where(and(eq(schema.contact.organizationId, org.id), eq(schema.contact.waIdentity, identity))))[0]!;
async function lista(query: string, role: "owner" | "asesor" = "owner") {
  h.session = sessionContext(role === "owner" ? owner : asesor, a.id, role);
  const res = await GET(new Request("http://localhost/api/contacts?" + query));
  expect(res.status).toBe(200);
  return await res.json() as { total: number; contacts: { phone: string; coexistence?: string }[] };
}

beforeAll(async () => {
  a = await crearOrganizacion("Coexistencia A");
  b = await crearOrganizacion("Coexistencia B");
  await db().insert(schema.user).values([owner, asesor].map((id) => ({
    id, name: "Pruebas", email: `${id}@coexistencia.test`, emailVerified: true,
  })));
  await db().insert(schema.member).values([
    { id: newId("member"), organizationId: a.id, userId: owner, role: "owner" },
    { id: newId("member"), organizationId: a.id, userId: asesor, role: "asesor" },
  ]);
  await db().insert(schema.directNumber).values({ id: privado, organizationId: a.id, userId: asesor, noticeAcceptedAt: new Date() });
  for (const phone of [agenda, previo, oculto, archivado]) {
    await db().insert(schema.contact).values({
      id: newId("contact"), organizationId: a.id, name: "Manual " + phone, nameSource: "manual",
      phone, waIdentity: phone, source: "referido", waConsent: "opt_out",
      assignedUserId: phone === agenda ? asesor : null,
      privateToNumberId: phone === oculto ? privado : null,
      archivedAt: phone === archivado ? new Date() : null,
    });
  }
  // Rutas reales del webhook: los chats pueden llegar antes que la agenda.
  const history = [{ threads: [
    { id: historial, messages: [msg(historyId, historial)] },
    { id: ambos, messages: [msg("wamid." + newId("message"), ambos)] },
    { id: oculto, messages: [msg("wamid." + newId("message"), oculto)] },
    { id: previo, messages: [] },
  ] }];
  const state_sync = [add("+52 1 55 1555 0001"), add(ambos, "Dos vías"), add(oculto), add(archivado),
    { ...add(previo), action: "remove" }, add("sin número")];
  const metadata = meta(a);
  await processWhatsAppPayload({ entry: [{ changes: [
    { field: "history", value: { metadata, ...{ history } } },
    { field: "smb_app_state_sync", value: { metadata, ...{ state_sync } } },
    { field: "messages", value: { metadata, messages: [msg("wamid." + newId("message"), normal)] } },
  ] }] });
  // Mismos números en otro negocio, distinta procedencia.
  await processStateSyncValue({ metadata: meta(b), state_sync: [add(historial, "Otra empresa")] });
});

afterAll(async () => {
  await borrarOrganizaciones([a.id, b.id]);
  for (const id of [owner, asesor]) await db().delete(schema.user).where(eq(schema.user.id, id));
});

describe("Origen confirmado de WhatsApp por Coexistencia", () => {
  it("no adivina por canal/nombre, no convierte bajas en altas ni toca la fuente", async () => {
    const row = await ficha(a, agenda);
    expect(row.waAgendaSyncedAt).toBeInstanceOf(Date);
    expect(row).toMatchObject({ name: "Manual " + agenda, source: "referido", waConsent: "opt_out", waHistorySyncedAt: null });
    for (const phone of [previo, normal]) {
      expect(await ficha(a, phone)).toMatchObject({ waAgendaSyncedAt: null, waHistorySyncedAt: null });
    }
    expect((await contarDatosDeClientes(a.id)).contact).toBe(7);
  });

  it("distingue agenda, historial y ambos sin duplicar; permite combinar fuente y etiquetas", async () => {
    const all = await lista("origin=coexistence&untagged=true");
    expect(all.total).toBe(3);
    expect(Object.fromEntries(all.contacts.map((c) => [c.phone, c.coexistence]))).toEqual({
      [agenda]: "agenda", [historial]: "historial", [ambos]: "ambos",
    });
    expect((await lista("origin=agenda")).contacts.map((r) => r.phone).sort()).toEqual([agenda, ambos]);
    expect((await lista("origin=historial")).contacts.map((r) => r.phone).sort()).toEqual([historial, ambos]);
    expect(await lista("origin=ambos&untagged=true")).toMatchObject({
      total: 1, contacts: [{ phone: ambos, coexistence: "ambos" }],
    });
    expect((await lista("origin=ambos", "asesor")).total).toBe(0);
    const pages = await Promise.all([1, 2, 3].map((page) => lista('origin=coexistence&pageSize=1&page=' + page)));
    expect(pages.flatMap((p) => p.contacts.map((c) => c.phone)).sort()).toEqual([agenda, historial, ambos]);
    expect(await lista("origin=agenda&source=referido&consent=opt_out")).toMatchObject({ total: 1, contacts: [{ phone: agenda }] });
    expect((await lista("origin=coexistence&pageSize=1&page=2")).total).toBe(3);
  });

  it("no revela fichas privadas, respeta permisos de asesor, archivados y organización", async () => {
    expect(await ficha(a, oculto)).toMatchObject({ privateToNumberId: privado, waAgendaSyncedAt: null, waHistorySyncedAt: null });
    expect((await ficha(a, archivado)).archivedAt).toBeInstanceOf(Date);
    expect((await lista("origin=coexistence&archived=true")).total).toBe(4);
    expect(await lista("origin=coexistence", "asesor")).toMatchObject({ total: 1, contacts: [{ phone: agenda }] });
    expect((await ficha(a, historial)).waAgendaSyncedAt).toBeNull();
    expect((await ficha(b, historial)).waAgendaSyncedAt).toBeInstanceOf(Date);
  });

  it("los reintentos no duplican mensajes, no cambian la primera fecha ni cruzan negocios", async () => {
    const before = await ficha(a, historial);
    const sync = { history: [{ threads: [{ id: historial, messages: [msg(historyId, historial)] }] }] };
    await processHistoryValue({ metadata: meta(a), ...sync });
    await processHistoryValue({ metadata: meta(b), ...sync });
    expect((await ficha(a, historial)).waHistorySyncedAt).toEqual(before.waHistorySyncedAt);
    expect((await ficha(b, historial)).waHistorySyncedAt).toBeNull();
    expect((await contarDatosDeClientes(a.id)).message).toBe(3);
    const old = (await ficha(a, agenda)).waAgendaSyncedAt;
    await processStateSyncValue({ metadata: meta(a), state_sync: [add(agenda), add(agenda)] });
    expect((await ficha(a, agenda)).waAgendaSyncedAt).toEqual(old);
  });

  it("exporta el mismo subconjunto y rechaza valores inválidos o repetidos", async () => {
    h.session = sessionContext(owner, a.id, "owner");
    const csv = await exportar(new Request("http://localhost/api/contacts/export?origin=historial&untagged=true"));
    expect(csv.status).toBe(200);
    const content = await csv.text();
    expect(content).toContain(historial);
    expect(content).toContain(ambos);
    for (const phone of [agenda, previo, archivado, oculto, normal]) expect(content).not.toContain(phone);
    const both = await exportar(new Request("http://localhost/api/contacts/export?origin=ambos&untagged=true"));
    expect(both.status).toBe(200);
    const subset = await both.text();
    expect(subset).toContain(ambos);
    for (const phone of [historial, agenda]) expect(subset).not.toContain(phone);
    for (const q of ["origin=todo", "origin=agenda&origin=historial"]) {
      expect((await GET(new Request("http://localhost/api/contacts?" + q))).status).toBe(422);
      expect((await exportar(new Request("http://localhost/api/contacts/export?" + q))).status).toBe(422);
    }
  });

  it("la agenda conserva el nombre de un alta manual y otro anterior sin procedencia fiable", async () => {
    const created = "525515550008", legacy = "525515550009";
    h.session = sessionContext(owner, a.id, "owner");
    const response = await POST(new Request("http://localhost/api/contacts", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Nombre del CRM", phone: created, source: "referido" }),
    }));
    expect(response.status).toBe(201);
    await db().insert(schema.contact).values({
      id: newId("contact"), organizationId: a.id, phone: legacy, waIdentity: legacy,
      name: "Nombre histórico", nameSource: "perfil", waConsent: "opt_out",
    });
    try {
      await processStateSyncValue({ metadata: meta(a), state_sync: [add(created), add(legacy)] });
      expect(await ficha(a, created)).toMatchObject({ name: "Nombre del CRM", nameSource: "manual", source: "referido" });
      expect(await ficha(a, legacy)).toMatchObject({ name: "Nombre histórico", waConsent: "opt_out" });
    } finally {
      for (const phone of [created, legacy]) {
        await db().delete(schema.contact).where(and(eq(schema.contact.organizationId, a.id), eq(schema.contact.waIdentity, phone)));
      }
    }
  });

  it("agenda e historial simultáneos completan un único contacto y un único mensaje, sin prospectos", async () => {
    const phone = "525515550010";
    const metadata = meta(a);
    const before = await contarDatosDeClientes(a.id);
    const history = [{ threads: [{ id: phone, messages: [msg("wamid." + newId("message"), phone)] }] }];
    const state_sync = [add(phone, "Nombre de la agenda")];
    try {
      await Promise.all([
        processHistoryValue({ metadata, history }), processStateSyncValue({ metadata, state_sync }),
        processHistoryValue({ metadata, history }),
      ]);
      expect(await ficha(a, phone)).toMatchObject({
        name: "Nombre de la agenda", waHistorySyncedAt: expect.any(Date), waAgendaSyncedAt: expect.any(Date),
      });
      expect(await contarDatosDeClientes(a.id)).toEqual({
        contact: before.contact + 1, conversation: before.conversation + 1, message: before.message + 1, lead: before.lead,
      });
    } finally {
      await db().delete(schema.contact).where(and(eq(schema.contact.organizationId, a.id), eq(schema.contact.waIdentity, phone)));
    }
  });
});
