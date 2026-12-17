import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { sessionContext, type SessionContext } from "@/lib/auth/session";
import { getDb, getSystemDb, schema, withTenant } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { runWithOrganization } from "@/lib/request-context";
import type { BulkOptions, BulkPreview, BulkRequest } from "@/lib/contact-bulk";
import { previewBulk } from "@/server/contacts-io/bulk";
import { importContacts } from "@/server/contacts-io/import";
import { audienceBreakdown, audienceContacts } from "@/server/campaigns/audience";
import { GET as options, POST } from "@/app/api/contacts/bulk/route";
import { GET as contacts } from "@/app/api/contacts/route";
import { GET as board } from "@/app/api/pipeline/board/route";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

const h = vi.hoisted(() => ({ session: null as SessionContext | null }));
vi.mock("@/lib/auth/session", async (original) => {
  const real = await original<typeof import("@/lib/auth/session")>();
  return {
    ...real,
    requireSession: async () => {
      if (!h.session) throw new real.UnauthorizedError();
      return h.session;
    },
  };
});

const orgs: string[] = [];
const owner = newId("user");
const sys = () => getSystemDb();
async function tenant() {
  const org = (await crearOrganizacion("QA gestión masiva")).id;
  orgs.push(org);
  h.session = sessionContext(owner, org, "owner");
  return org;
}
async function upload(org: string, text: string, leads = false, name = "Carga.csv") {
  return runWithOrganization(org, () => importContacts({
    organizationId: org, actorUserId: owner, fileName: name, text,
    createLeads: leads, consentAnswer: "unknown",
  }));
}
async function list(): Promise<BulkOptions> {
  const response = await options();
  expect(response.status).toBe(200);
  return response.json();
}
function post(data: unknown) {
  return POST(new Request("http://localhost/api/contacts/bulk", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data),
  }));
}
async function preview(request: BulkRequest): Promise<BulkPreview> {
  const response = await post({ ...request, step: "preview" });
  expect(response.status).toBe(200);
  return response.json();
}
function apply(request: BulkRequest, p: BulkPreview) {
  return post({ ...request, step: "apply", ticket: p.ticket, confirm: p.phrase });
}
async function run(r: BulkRequest, count: number) {
  const p = await preview(r);
  expect(p.eligible).toBe(count);
  const response = await apply(r, p);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ affected: count });
  return p.ticket.id;
}
async function visible() {
  const page = await contacts(new Request("http://localhost/api/contacts?archived=true"));
  const panel = await board(new Request("http://localhost/api/pipeline/board"));
  expect(page.status).toBe(200);
  expect(panel.status).toBe(200);
  const { leads, totals } = await panel.json();
  return {
    total: (await page.json()).total,
    leads: leads.length,
    count: Object.values(totals as Record<string, { count: number }>).reduce((a, b) => a + b.count, 0),
  };
}
beforeAll(async () => {
  await sys().insert(schema.user).values({ id: owner, name: "Dueña", email: `${owner}@example.test`, emailVerified: true });
});
afterAll(async () => {
  await borrarOrganizaciones(orgs);
  await sys().delete(schema.user).where(eq(schema.user.id, owner));
}, 120_000); // También se eliminan en cascada las 13,000 filas sintéticas.

describe("gestión masiva por carga, etiqueta y selección", () => {
  it("sin sesión 401; sin permiso 403 aunque pueda ver todos los chats; no admite alcance vacío", async () => {
    const org = await tenant();
    h.session = null;
    expect((await options()).status).toBe(401);
    for (const role of ["asesor", "coordinador"]) {
      h.session = sessionContext(owner, org, role, [], "all");
      expect((await options()).status).toBe(403);
      expect((await post({})).status).toBe(403);
    }
    h.session = sessionContext(owner, org, "owner");
    expect((await post({ step: "preview", action: "trashContact", scope: { kind: "selection", ids: [] } })).status).toBe(422);
    expect((await post({ step: "preview", action: "trashContact", scope: { kind: "all" } })).status).toBe(422);
    expect((await post({ step: "apply", action: "pause", scope: { kind: "tag", id: "x" } })).status).toBe(422);
  });

  it("no mezcla empresas, ni usa una etiqueta automática como comprobante de origen", async () => {
    const org = await tenant();
    const first = await upload(org, "name,phone\nPrevio,524620000010");
    const [contact] = await sys().select().from(schema.contact).where(eq(schema.contact.organizationId, org));
    const id = (await list()).batches[0]!.id;
    expect((await post({ step: "preview", action: "pause", scope: { kind: "tag", id: first.tag.id } })).status).toBe(404);
    const other = await tenant();
    const own = newId("contact");
    await sys().insert(schema.contact).values({ id: own, organizationId: other, name: "Otro", waIdentity: "524620000010" });
    expect((await list()).batches).toHaveLength(0);
    for (const scope of [{ kind: "batch", id }, { kind: "selection", ids: [own, contact!.id] }]) {
      expect((await post({ step: "preview", action: "trashContact", scope })).status).toBe(404);
    }
    await expect(runWithOrganization(other, () => getDb().insert(schema.contactImportMember)
      .values({ organizationId: other, batchId: id, contactId: own, wasCreated: true }))).rejects.toThrow();
  });

  it("dos archivos con igual nombre no mezclan miembros; conserva preexistentes y altas compartidas", async () => {
    const org = await tenant();
    await upload(org, "name,phone\nPrevio,524620000010");
    await upload(org, "name,phone\nPrevio,524620000010\nNuevo,524620000011\nCompartido,524620000012\nDuplicado,524620000011");
    const id = (await list()).batches.find((b) => b.memberCount === 3)!.id;
    const request: BulkRequest = { action: "trashContact", scope: { kind: "batch", id } };
    const first = await preview(request);
    expect(first).toMatchObject({ eligible: 2, matched: 3, existing: 1, shared: 0 });
    await upload(org, "name,phone\nCompartido,524620000012");
    // Una ficha en varias cargas adicionales sigue contando como una compartida.
    await upload(org, "name,phone\nCompartido,524620000012", false, "Otra carga");
    expect((await apply(request, first)).status).toBe(409);
    const second = await preview(request);
    expect(second).toMatchObject({ eligible: 1, matched: 3, existing: 1, shared: 1 });
    expect((await apply(request, second)).status).toBe(200);
    const contacts = await sys().select().from(schema.contact).where(eq(schema.contact.organizationId, org));
    expect(contacts.filter((r) => r.trashedByAction).map((r) => r.name)).toEqual(["Nuevo"]);
    expect(contacts).toHaveLength(3);
  });

  it("respeta privados, grupos y laboratorio al consultar los miembros de una carga", async () => {
    const org = await tenant();
    await upload(org, "name,phone\nPrivado,524620000050\nGrupo,524620000051\nLaboratorio,524620000052\nMixto,524620000053\nNormal,524620000054");
    const db = sys();
    const rows = await db.select().from(schema.contact).where(eq(schema.contact.organizationId, org));
    const idOf = (name: string) => rows.find((row) => row.name === name)!.id;
    const numberId = newId("directNumber");
    await db.insert(schema.directNumber).values({ id: numberId, organizationId: org, userId: owner });
    await db.update(schema.contact).set({ privateToNumberId: numberId }).where(eq(schema.contact.id, idOf("Privado")));
    await db.update(schema.contact).set({ waGroupJid: "120363000000000001@g.us", phone: null }).where(eq(schema.contact.id, idOf("Grupo")));
    await db.insert(schema.conversation).values([
      { id: newId("conversation"), organizationId: org, contactId: idOf("Laboratorio"), isTest: true },
      { id: newId("conversation"), organizationId: org, contactId: idOf("Mixto"), isTest: true },
      { id: newId("conversation"), organizationId: org, contactId: idOf("Mixto"), isTest: false },
    ]);
    const scope = { kind: "batch", id: (await list()).batches[0]!.id } as const;
    expect(await preview({ action: "trashContact", scope })).toMatchObject({ matched: 2, eligible: 2 });
    const marker = await run({ action: "trashContact", scope }, 2);
    const affected = await db.select({ name: schema.contact.name }).from(schema.contact).where(and(
      eq(schema.contact.organizationId, org), eq(schema.contact.trashedByAction, marker)
    ));
    expect(affected.map((row) => row.name).sort()).toEqual(["Mixto", "Normal"]);
  });

  it("preserva opt_out, fichas y pausas previas; quita del embudo y campañas sin mover etapas", async () => {
    const org = await tenant();
    await upload(org, "name,phone,tags,waConsent\nUno,524620000020,Prueba,opt_in\nDos,524620000021,Prueba,opt_out", true);
    await upload(org, "name,phone,tags\nSin ficha,524620000023,Prueba");
    const id = (await list()).tags[0]!.id;
    const scope = { kind: "tag", id } as const;
    expect(await visible()).toEqual({ total: 3, leads: 2, count: 2 });
    expect(await preview({ action: "pause", scope })).toMatchObject({ matched: 3, eligible: 2, noLead: 1 });
    const paused = await run({ action: "pause", scope }, 2);
    expect(await visible()).toEqual({ total: 3, leads: 0, count: 0 });
    expect(await runWithOrganization(org, () => audienceContacts(org, {}))).toHaveLength(0);
    expect((await runWithOrganization(org, () => audienceBreakdown(org, {}))).excluded.archived).toBe(2);
    const trashedLead = await run({ action: "trashLead", scope }, 2);
    const trashed = await run({ action: "trashContact", scope }, 3);
    expect(await visible()).toEqual({ total: 0, leads: 0, count: 0 });
    expect((await list()).history).toHaveLength(3);
    await run({ action: "trashContact", scope: { kind: "history", id: trashed } }, 3);
    await run({ action: "trashLead", scope: { kind: "history", id: trashedLead } }, 2);
    expect(await visible()).toEqual({ total: 3, leads: 0, count: 0 });
    await run({ action: "pause", scope: { kind: "history", id: paused } }, 2);
    expect(await visible()).toEqual({ total: 3, leads: 2, count: 2 });
    expect((await list()).history).toHaveLength(0);
    expect((await runWithOrganization(org, () => audienceContacts(org, {}))).map((r) => r.name)).toEqual(["Uno"]);
    const [saved] = await sys().select().from(schema.contact).where(and(eq(schema.contact.organizationId, org), eq(schema.contact.name, "Dos")));
    expect(saved?.waConsent).toBe("opt_out");
    expect(await sys().select().from(schema.leadStageEvent).where(eq(schema.leadStageEvent.organizationId, org))).toHaveLength(2);
    expect(await sys().select().from(schema.message).where(eq(schema.message.organizationId, org))).toHaveLength(0);
  });

  it("deduplica selección; rechaza cantidad, identidad, firma y ticket repetido o de otro actor", async () => {
    const org = await tenant();
    await upload(org, "name,phone\nUno,524620000030\nDos,524620000031");
    const [a,b] = await sys().select().from(schema.contact).where(eq(schema.contact.organizationId, org));
    const request: BulkRequest = { action: "trashContact", scope: { kind: "selection", ids: [a!.id, a!.id] } };
    const p = await preview(request);
    expect(p.matched).toBe(1);
    expect((await apply(request, { ...p, phrase: "ELIMINAR 2" })).status).toBe(422);
    expect((await apply({ ...request, scope: { kind: "selection", ids: [b!.id] } }, p)).status).toBe(409);
    expect((await apply(request, { ...p, ticket: { ...p.ticket, expires: 1 } })).status).toBe(409);
    expect((await apply(request, { ...p, ticket: { ...p.ticket, signature: "0".repeat(64) } })).status).toBe(409);
    h.session = sessionContext("otro", org, "owner");
    expect((await apply(request, p)).status).toBe(409);
    h.session = sessionContext(owner, org, "owner");
    const results = await Promise.all([apply(request,p),apply(request,p)]);
    expect(results.map((r) => r.status).sort()).toEqual([200,409]);
    expect((await apply(request, p)).status).toBe(409);
    expect((await list()).history).toHaveLength(1);
  });

  it("no aplica una baja si otra carga se confirma mientras espera el bloqueo del contacto", async () => {
    const org = await tenant();
    await upload(org, "name,phone\nCompartido,524620000073");
    const request: BulkRequest = { action: "trashContact", scope: { kind: "batch", id: (await list()).batches[0]!.id } };
    const p = await preview(request);
    let pending!: ReturnType<typeof apply>;
    await sys().transaction(async (tx) => {
      // Simula la importación de un preexistente sin editar sus datos.
      const [c] = await tx.select().from(schema.contact).where(eq(schema.contact.organizationId, org)).for("update");
      const batchId = newId("contactImportBatch");
      await tx.insert(schema.contactImportBatch).values({
        id: batchId, organizationId: org, fileName: "Otro.csv", memberCount: 1, createdCount: 0,
      });
      await tx.insert(schema.contactImportMember).values({
        organizationId: org, batchId, contactId: c!.id, wasCreated: false,
      });
      pending = apply(request, p);
      // Espera al SELECT ... FOR UPDATE real, sin asumir cuánto tarda la API.
      await expect.poll(async () => {
        const [row] = await tx.execute(sql`select exists (select from pg_stat_activity
          where datname = current_database() and pg_backend_pid() = any(pg_blocking_pids(pid))) as waiting`);
        return row?.waiting;
      }, { timeout: 5000 }).toBe(true);
    });
    expect((await pending).status).toBe(409);
    expect(await preview(request)).toMatchObject({ shared: 1, eligible: 0 });
    expect((await list()).history).toHaveLength(0);
  });

  it("20,000 miembros con estadísticas de otras empresas: excluye los 10,000 compartidos y recupera el resto", async () => {
    const org = await tenant();
    const db = sys();
    const id = newId("contactImportBatch");
    const others = [newId("contactImportBatch"), newId("contactImportBatch")];
    await db.execute(sql`insert into contact (id, organization_id, name, wa_identity)
      select ${org} || '_' || i, ${org}, 'Demo ' || i, '5255' || (10000000 + i)
      from generate_series(1, 20000) as i`);
    await db.execute(sql`insert into lead (id, organization_id, contact_id, stage_id)
      select 'ld_' || c.id, c.organization_id, c.id, s.id from contact c
      join pipeline_stage s on s.organization_id=c.organization_id and s.position=0
      where c.organization_id=${org}`);
    await db.insert(schema.contactImportBatch).values([id, ...others].map((batchId) => ({
      id: batchId, organizationId: org, fileName: "Prueba.csv",
      memberCount: batchId === id ? 20000 : 10000, createdCount: batchId === id ? 20000 : 0,
    })));
    await db.execute(sql`insert into contact_import_member (organization_id, batch_id, contact_id, was_created)
      select c.organization_id, b.id, c.id, b.id = ${id} from contact c
      join contact_import_batch b on b.organization_id = c.organization_id
      where c.organization_id = ${org} and (b.id = ${id} or right(c.wa_identity, 1)::int % 2 = 0)`);
    const request: BulkRequest = { action: "pause", scope: { kind: "batch", id } };
    await withTenant(org, async (tx) => {
      const settings = () => tx.execute(sql`select current_setting('enable_nestloop'), current_setting('statement_timeout') as timeout`);
      const before = await settings();
      expect(await previewBulk(h.session!.access, request)).toMatchObject({ matched: 20000, eligible: 10000, shared: 10000 });
      expect(await settings()).toEqual(before);
    });
    const marker = await run(request, 10000);
    const [counts] = await db.execute(sql`select count(*)::int as n from contact
      where organization_id = ${org} and prospect_paused_by_action = ${marker} and right(wa_identity, 1)::int % 2 = 0`);
    expect(counts?.n).toBe(0);
    await run({ action: "pause", scope: { kind: "history", id: marker } }, 10000);
    expect((await list()).history).toHaveLength(0);
  }, 120_000);

  it("13,000 filas: acción y recuperación completas, no solo la primera página", async () => {
    const org = await tenant();
    const size = 13_000;
    const text = "name,phone\n" + Array.from({ length: size }, (_,i) => `Demo ${i},${525512340000+i}`).join("\n");
    const imported = await upload(org, text);
    expect(imported.created).toBe(size);
    await sys().execute(sql`insert into lead (id, organization_id, contact_id, stage_id)
      select 'ld_' || c.id, c.organization_id, c.id, s.id from contact c
      join pipeline_stage s on s.organization_id=c.organization_id and s.position=0
      where c.organization_id=${org}`);
    const id = (await list()).batches[0]!.id;
    const pause = await run({ action:"pause", scope: { kind:"batch", id } }, size);
    expect(await visible()).toEqual({ total:size, leads:0, count:0 });
    await run({ action:"pause", scope: { kind:"history", id:pause } }, size);
    expect(await visible()).toEqual({ total:size, leads:50, count:size });
  }, 120_000);
});
