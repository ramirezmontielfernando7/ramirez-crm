/* eslint-disable @typescript-eslint/no-explicit-any -- respuestas JSON-RPC sin tipar en la prueba */
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getSystemDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { sessionContext } from "@/lib/auth/session";
import { runWithOrganization } from "@/lib/request-context";
import { createPersonalKey } from "@/server/ai-connector/keys";
import { saveConnectorSettings } from "@/server/ai-connector/settings";
import { forgetOrgModules } from "@/server/modules/store";
import { saveChatView } from "@/server/chat-visibility";
import { POST } from "@/app/api/mcp/route";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

const auth = vi.hoisted(() => ({ session: null as unknown }));
vi.mock("@/lib/auth/session", async (original) => ({
  ...(await original<typeof import("@/lib/auth/session")>()),
  requireSession: async () => auth.session,
}));

/**
 * 047 — Ficha del contacto, embudo, tareas y notas de trabajo por la IA
 * conectada: lo mismo que la pantalla deja a cada rol, con la misma
 * visibilidad (el asesor solo lo suyo) y sin borrar nada.
 */

type Role = "owner" | "coordinador" | "asesor";
const sys = () => getSystemDb();

let A: Awaited<ReturnType<typeof crearOrganizacion>>;
const u = { owner: "", ana: "", beto: "" };
const k = { owner: "", ana: "" };
const deAna = { conversationId: "", contactId: "" };
const deBeto = { conversationId: "", contactId: "" };

async function persona(orgId: string, role: Role, name: string): Promise<string> {
  const id = newId("user");
  await sys().insert(schema.user).values({ id, name, email: `${id}@crm.test`, emailVerified: true });
  await sys().insert(schema.member).values({ id: newId("member"), organizationId: orgId, userId: id, role });
  return id;
}

async function chat(orgId: string, asignadoA: string, leadId = newId("lead")) {
  const contactId = newId("contact");
  const tel = `52155${Math.floor(Math.random() * 1e8).toString().padStart(8, "0")}`;
  await sys()
    .insert(schema.contact)
    .values({ id: contactId, organizationId: orgId, waIdentity: tel, phone: tel, name: `Cliente ${tel.slice(-4)}`, assignedUserId: asignadoA });
  const [stage] = await sys()
    .select()
    .from(schema.pipelineStage)
    .where(and(eq(schema.pipelineStage.organizationId, orgId), eq(schema.pipelineStage.position, 0)));
  await sys().insert(schema.lead).values({ id: leadId, organizationId: orgId, contactId, stageId: stage!.id, position: 0 });
  const conversationId = newId("conversation");
  await sys()
    .insert(schema.conversation)
    .values({ id: conversationId, organizationId: orgId, contactId, lastMessageAt: new Date(), lastInboundAt: new Date() });
  return { conversationId, contactId };
}

async function llave(userId: string, role: Role) {
  const made = await runWithOrganization(A.id, () =>
    createPersonalKey(sessionContext(userId, A.id, role), { name: "Claude de prueba", scopes: ["read", "write"] })
  );
  if (!made) throw new Error("no se pudo crear la llave");
  return made.key;
}

let seq = 0;
async function rpc(key: string, method: string, params?: Record<string, unknown>) {
  const res = await POST(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++seq, method, ...(params ? { params } : {}) }),
    })
  );
  return (await res.json()) as Record<string, any>;
}

async function herramienta(key: string, name: string, args: Record<string, unknown> = {}) {
  const r = await rpc(key, "tools/call", { name, arguments: args });
  return (r.result ?? { isError: true, structuredContent: r.error }) as { structuredContent: Record<string, any>; isError: boolean };
}

beforeAll(async () => {
  A = await crearOrganizacion("CRM A");
  u.owner = await persona(A.id, "owner", "Dueña");
  u.ana = await persona(A.id, "asesor", "Ana Pérez");
  u.beto = await persona(A.id, "asesor", "Beto Ruiz");
  // Empatan en la etapa y la posición, y se insertan en orden opuesto al ID.
  Object.assign(deAna, await chat(A.id, u.ana, `ld_z_${A.id}`));
  Object.assign(deBeto, await chat(A.id, u.beto, `ld_a_${A.id}`));
  await sys()
    .insert(schema.organizationModule)
    .values({ organizationId: A.id, conectorIa: true, trabajo: true })
    .onConflictDoUpdate({ target: [schema.organizationModule.organizationId], set: { conectorIa: true, trabajo: true } });
  forgetOrgModules(A.id);
  await runWithOrganization(A.id, () =>
    saveConnectorSettings(A.id, u.owner, { enabled: true, allowedRoles: ["coordinador", "asesor"], dailyMessageLimit: 50 })
  );
  k.owner = await llave(u.owner, "owner");
  k.ana = await llave(u.ana, "asesor");
});

afterAll(async () => {
  await borrarOrganizaciones([A.id]);
  for (const id of Object.values(u)) await sys().delete(schema.user).where(eq(schema.user.id, id));
});

describe("047 — ficha, embudo, tareas y notas", () => {
  it("el asesor ve y corrige la ficha de SUS contactos, no la de otro", async () => {
    const r = await herramienta(k.ana, "read_contact", { conversation_id: deAna.conversationId });
    expect(r.isError).toBe(false);
    expect(r.structuredContent.contact_id).toBe(deAna.contactId);
    expect(r.structuredContent.stage).toBeTruthy();
    expect((await herramienta(k.ana, "read_contact", { contact_id: deBeto.contactId })).isError).toBe(true);

    const upd = await herramienta(k.ana, "update_contact", {
      contact_id: deAna.contactId,
      name: "Laura Gómez",
      ficha: { carrera: "Derecho", turno: "matutino" },
    });
    expect(upd.isError).toBe(false);
    const [c] = await sys().select().from(schema.contact).where(eq(schema.contact.id, deAna.contactId));
    expect(c?.name).toBe("Laura Gómez");
    expect(c?.nameSource).toBe("manual");
    expect(c?.ficha).toMatchObject({ carrera: "Derecho", turno: "matutino" });
    // El consentimiento no es un campo de esta herramienta.
    expect((await herramienta(k.ana, "update_contact", { contact_id: deAna.contactId, waConsent: "opt_out" })).isError).toBe(true);

    const otro = await herramienta(k.ana, "update_contact", { contact_id: deBeto.contactId, name: "Hackeado" });
    expect(otro.isError).toBe(true);
    const [b] = await sys().select().from(schema.contact).where(eq(schema.contact.id, deBeto.contactId));
    expect(b?.name).not.toBe("Hackeado");
  });

  it("el embudo: el asesor solo sus leads; monto y prioridad", async () => {
    const ana = await herramienta(k.ana, "list_pipeline");
    expect(ana.structuredContent.leads.map((l: any) => l.contact.id)).toEqual([deAna.contactId]);
    const owner = await herramienta(k.owner, "list_pipeline");
    const orden = [deBeto.contactId, deAna.contactId];
    expect(owner.structuredContent.leads.map((l: any) => l.contact.id)).toEqual(orden);
    expect(owner.structuredContent.stages[0].leads).toBe(2);
    expect((await herramienta(k.owner, "list_pipeline", { stage: "No existe" })).isError).toBe(true);
    // Paginación y etapa por id: total_leads / returned / next_offset.
    for (let i = 0; i < 3; i++) {
      const pag1 = await herramienta(k.owner, "list_pipeline", { limit: 1 });
      expect(pag1.structuredContent).toMatchObject({ total_leads: 2, returned: 1, next_offset: 1 });
      const pag2 = await herramienta(k.owner, "list_pipeline", { limit: 1, offset: 1 });
      expect(pag2.structuredContent).toMatchObject({ returned: 1, next_offset: null });
      expect([pag1.structuredContent.leads[0].contact.id, pag2.structuredContent.leads[0].contact.id]).toEqual(orden);
    }
    const [primera] = await sys().select().from(schema.pipelineStage).where(and(eq(schema.pipelineStage.organizationId, A.id), eq(schema.pipelineStage.position, 0)));
    expect((await herramienta(k.owner, "list_pipeline", { stage: primera!.id })).structuredContent.total_leads).toBe(2);

    const upd = await herramienta(k.ana, "update_lead", { conversation_id: deAna.conversationId, amount: 1500.5, priority: "alta" });
    expect(upd.isError).toBe(false);
    const [lead] = await sys().select().from(schema.lead).where(eq(schema.lead.contactId, deAna.contactId));
    expect(lead?.amountCents).toBe(150050);
    expect(lead?.priority).toBe("alta");
    expect(lead?.currency).toBeTruthy();
    expect((await herramienta(k.ana, "update_lead", { conversation_id: deBeto.conversationId, amount: 1 })).isError).toBe(true);
  });

  it("tareas: edita y completa las suyas", async () => {
    const t = await herramienta(k.ana, "create_task", { title: "Llamar a Laura", conversation_id: deAna.conversationId });
    const id = t.structuredContent.task_id;
    const done = await herramienta(k.ana, "update_task", { task_id: id, title: "Llamar a Laura (urgente)", done: true });
    expect(done.isError).toBe(false);
    expect(done.structuredContent.done).toBe(true);
    const [row] = await sys().select().from(schema.workTask).where(eq(schema.workTask.id, id));
    expect(row?.title).toBe("Llamar a Laura (urgente)");
    expect(row?.doneBy).toBe(u.ana);
    expect((await herramienta(k.ana, "update_task", { task_id: "wt_noexiste", done: true })).isError).toBe(true);
  });

  it("notas de trabajo: crea, lista y archiva; la de otro asesor no la ve", async () => {
    const own = await herramienta(k.ana, "create_work_note", { title: "Ideas", body: "Ofrecer beca" });
    expect(own.isError).toBe(false);
    const linked = await herramienta(k.ana, "create_work_note", { body: "Prefiere WhatsApp", conversation_id: deAna.conversationId });
    expect(linked.isError).toBe(false);

    const mine = await herramienta(k.ana, "list_work_notes");
    expect(mine.structuredContent.notes.map((n: any) => n.id)).toEqual(
      expect.arrayContaining([own.structuredContent.note_id, linked.structuredContent.note_id])
    );
    const ofContact = await herramienta(k.owner, "list_work_notes", { conversation_id: deAna.conversationId });
    expect(ofContact.structuredContent.notes.map((n: any) => n.id)).toEqual([linked.structuredContent.note_id]);

    const arch = await herramienta(k.ana, "update_work_note", { note_id: own.structuredContent.note_id, archived: true });
    expect(arch.isError).toBe(false);
    const archived = await herramienta(k.ana, "list_work_notes", { archived: true });
    expect(archived.structuredContent.notes.map((n: any) => n.id)).toContain(own.structuredContent.note_id);

    // La nota sin ligar de Ana es solo suya: ni la Dueña la toca.
    expect((await herramienta(k.owner, "update_work_note", { note_id: own.structuredContent.note_id, body: "x" })).isError).toBe(true);
  });
});

it("DF-01: privados fuera del tablero y list_pipeline; compartidos y otra empresa aislados", async () => {
  const B = await crearOrganizacion("DF-01 otra empresa");
  const numberId = newId("directNumber");
  await sys().insert(schema.directNumber).values({ id: numberId, organizationId: A.id, userId: u.ana });
  const privado = await chat(A.id, u.ana);
  await sys().update(schema.contact).set({ privateToNumberId: numberId }).where(eq(schema.contact.id, privado.contactId));
  const ajeno = await chat(B.id, u.owner);
  await sys().insert(schema.contactParticipant).values({ organizationId: A.id, contactId: deBeto.contactId, userId: u.ana, addedByUserId: u.owner });
  try {
    const shared = await herramienta(k.ana, "list_pipeline");
    expect(shared.structuredContent.leads.map((l: any) => l.contact.id)).toContain(deBeto.contactId);
    const { GET } = await import("@/app/api/pipeline/board/route");
    for (const role of ["owner", "coordinador"] as const) {
      auth.session = sessionContext(u.owner, A.id, role);
      const board = await (await GET(new Request("http://localhost/api/pipeline/board"))).json();
      expect(board.leads.map((l: any) => l.contact.id)).toContain(deBeto.contactId);
      expect(board.leads.map((l: any) => l.contact.id)).not.toContain(privado.contactId);
      expect(board.leads.map((l: any) => l.contact.id)).not.toContain(ajeno.contactId);
      const key = await llave(u.owner, role);
      const result = await herramienta(key, "list_pipeline");
      const ids = result.structuredContent.leads.map((l: any) => l.contact.id);
      expect(ids).toContain(deBeto.contactId);
      expect(ids).not.toContain(privado.contactId);
      expect(ids).not.toContain(ajeno.contactId);
      expect(result.structuredContent.stages.reduce((n: number, s: any) => n + s.leads, 0)).toBe(2);
    }
  } finally {
    await sys().delete(schema.contactParticipant).where(and(eq(schema.contactParticipant.contactId, deBeto.contactId), eq(schema.contactParticipant.userId, u.ana)));
    await sys().delete(schema.contact).where(eq(schema.contact.id, privado.contactId));
    await sys().delete(schema.directNumber).where(eq(schema.directNumber.id, numberId));
    await borrarOrganizaciones([B.id]);
  }
});

describe("047 — la IA del asesor ve los mismos chats que él en la Bandeja", () => {
  it("con «ver también los sin asignar», list_chats trae los chats sin asignar", async () => {
    const libre = await chat(A.id, u.ana);
    await sys().update(schema.contact).set({ assignedUserId: null }).where(eq(schema.contact.id, libre.contactId));
    const ids = async () =>
      ((await herramienta(k.ana, "list_chats", { limit: 50 })).structuredContent.chats as { conversation_id: string }[]).map((c) => c.conversation_id);
    try {
      expect(await ids()).not.toContain(libre.conversationId);
      await runWithOrganization(A.id, () => saveChatView(A.id, "unassigned"));
      expect(await ids()).toContain(libre.conversationId);
      expect(await ids()).not.toContain(deBeto.conversationId);
    } finally {
      await runWithOrganization(A.id, () => saveChatView(A.id, "own"));
      await sys().delete(schema.contact).where(eq(schema.contact.id, libre.contactId));
    }
  });
});

it("recorre el mismo orden que Ventas con empates, altas en orden inverso y última página incompleta", async () => {
  const { GET } = await import("@/app/api/pipeline/board/route");
  const stages = await sys().select().from(schema.pipelineStage)
    .where(eq(schema.pipelineStage.organizationId, A.id))
    .orderBy(schema.pipelineStage.position);
  // Dos etapas, varias fichas en cada posición y altas sin conversación.
  const extras = Array.from({ length: 21 }, (_, n) => ({
    id: newId("contact"), organizationId: A.id, name: "Prueba", waIdentity: "5255111100" + String(n).padStart(2, "0"),
    assignedUserId: n % 3 ? u.ana : u.beto,
  }));
  await sys().insert(schema.contact).values(extras);
  await sys().insert(schema.lead).values(extras.map((c, i) => ({
    organizationId: A.id, id: `ld_p_${99 - i}_${A.id}`, contactId: c.id,
    stageId: stages[i % 2]!.id, position: i % 3, amountCents: i * 100, currency: "MXN",
  })));
  try {
    for (const role of ["owner", "asesor"] as const) {
      auth.session = sessionContext(role === "owner" ? u.owner : u.ana, A.id, role);
      const key = role === "owner" ? k.owner : k.ana;
      const board = await (await GET(new Request("http://localhost/api/pipeline/board"))).json();
      const expected = stages.flatMap((s) => board.leads.filter((r: any) => r.stageId === s.id).map((r: any) => r.contact.id));
      const complete = (await herramienta(key, "list_pipeline")).structuredContent;
      expect(complete.total_leads).toBe(role === "owner" ? 23 : 15);
      expect(complete.leads.map((r: any) => r.contact.id)).toEqual(expected);
      for (const limit of [6, 7]) {
        const seen: string[] = [];
        for (let offset = 0; offset < expected.length; offset += limit) {
          const page = (await herramienta(key, "list_pipeline", { limit, offset })).structuredContent;
          expect(page.total_leads).toBe(expected.length);
          expect(page.leads).toEqual(complete.leads.slice(offset, offset + limit));
          seen.push(...page.leads.map((r: any) => r.contact.id));
          expect(page.next_offset).toBe(seen.length < expected.length ? seen.length : null);
        }
        expect(new Set(seen).size).toBe(expected.length);
        expect(seen).toEqual(expected);
      }
      const end = await herramienta(key, "list_pipeline", { offset: 100_050 });
      expect(end.structuredContent).toMatchObject({ returned: 0, next_offset: null, total_leads: expected.length });
    }
  } finally {
    await sys().delete(schema.contact).where(inArray(schema.contact.id, extras.map((c) => c.id)));
  }
});
