import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, getSystemDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { runWithOrganization } from "@/lib/request-context";
import { setAssignmentMode } from "@/server/assignment/settings";
import {
  contactImportResult, contactImportTick, enqueueContactImport, latestContactImport,
} from "@/server/contacts-io/jobs";
import { inspectImportRows } from "@/server/contacts-io/import";
import { validateImport } from "@/server/contacts-io/validate";
import * as leads from "@/server/inbox/lead-activity";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

const file = {
  fileName: "ejemplo-privado.csv", text: "nombre,telefono\nSintético,524620000101\n",
  tagName: "Prueba", createLeads: true, consentAnswer: "unknown", optOutTreatment: "respect",
} as const;

describe("importación de contactos en segundo plano", () => {
  const actorUserId = newId("user");
  const advisors = [newId("user"), newId("user")];
  const ids = [actorUserId, ...advisors];
  let org: string;
  let other: string;
  const owner = () => ({ organizationId: org, actorUserId });
  const within = <T>(fn: () => Promise<T>) => runWithOrganization(org, fn);
  const submit = (requestId = randomUUID(), opts: Partial<Parameters<typeof enqueueContactImport>[2]> = {}) =>
    within(() => enqueueContactImport(owner(), requestId, { ...file, ...opts }));
  const latest = () => within(() => latestContactImport(owner()));
  const result = (id: string) => within(() => contactImportResult(owner(), id));
  const j = schema.contactImportJob;
  const row = async (id: string) => {
    const [job] = await within(() => getDb().select().from(j).where(eq(j.id, id)));
    return job;
  };
  const resume = (id: string) => within(() =>
    getDb().update(j).set({ availableAt: new Date(0) }).where(eq(j.id, id))
  );

  beforeEach(async () => {
    org = (await crearOrganizacion("Carga A")).id;
    other = (await crearOrganizacion("Carga B")).id;
    const db = getSystemDb();
    for (const [i, id] of ids.entries()) {
      await db.insert(schema.user).values({ id, name: "Prueba", email: id + "@x.test", emailVerified: true });
      await db.insert(schema.member).values({
        id: newId("member"), organizationId: org, userId: id,
        role: i === 0 ? "owner" : "asesor", createdAt: new Date(Date.now() + i * 1000),
      });
    }
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await borrarOrganizaciones([org, other]);
    await getSystemDb().delete(schema.user).where(inArray(schema.user.id, ids));
  });

  it("conserva el límite y rechaza archivos sin filas válidas antes de encolar", async () => {
    await expect(submit(randomUUID(), { text: "nombre,telefono\nX,abc\n" })).rejects.toMatchObject({ code: "empty" });
    await expect(submit(randomUUID(), { text: "nombre,telefono\n" + "X,524620000101\n".repeat(20001) }))
      .rejects.toMatchObject({ code: "too_many_rows" });
    expect(await latest()).toBeNull();
  });

  it("resiste reenvíos y dos workers; aísla usuario y empresa, borra CSV y caduca a las 24 h", async () => {
    const key = randomUUID();
    const queued = (await submit(key))!;
    expect(queued).toMatchObject({ status: "queued", counts: { total: 1, processed: 0 } });
    const before = (await row(queued.id))!;
    expect(before.payload).not.toBeNull();
    expect(JSON.stringify(before)).not.toMatch(/ejemplo-privado|524620000101|Sintético/);
    expect(await result(queued.id)).toBeNull();
    expect(await submit(key)).toEqual(queued);
    expect(await submit()).toBeNull();
    await Promise.all([contactImportTick(), contactImportTick()]);
    expect(await submit(key)).toMatchObject({ id: queued.id, status: "done" });
    expect(await result(queued.id)).toMatchObject({ created: 1, leadsCreated: 1 });
    const after = (await row(queued.id))!;
    expect(after.attempt).toBe(1);
    expect(after.payload).not.toEqual(before.payload);
    expect(after.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(86400000);
    expect(await within(() => latestContactImport({ organizationId: org, actorUserId: advisors[0]! }))).toBeNull();
    expect(await within(() => contactImportResult({ organizationId: org, actorUserId: advisors[0]! }, queued.id))).toBeNull();
    await runWithOrganization(other, async () => {
      const outsider = { organizationId: other, actorUserId };
      expect(await latestContactImport(outsider)).toBeNull();
      expect(await contactImportResult(outsider, queued.id)).toBeNull();
      expect(await getDb().select().from(j).where(eq(j.id, queued.id))).toHaveLength(0);
    });
    await within(() => getDb().update(j).set({ expiresAt: new Date(0) }).where(eq(j.id, queued.id)));
    expect(await result(queued.id)).toBeNull();
    await contactImportTick();
    expect(await row(queued.id)).toBeUndefined();
  });

  it("reclama un trabajo abandonado y reparte en lotes solo los nuevos, sin alterar bajas ni enviar mensajes", async () => {
    await within(async () => {
      await setAssignmentMode(org, "round_robin");
      await getDb().insert(schema.contact).values({
        id: newId("contact"), organizationId: org, waIdentity: "524620000101", name: "Previo", waConsent: "opt_out",
      });
    });
    const text = file.text + "Repetido,524620000101\nOtro,abc\n" +
      Array.from({ length: 502 }, (_, i) => "Nuevo " + i + "," + (524630000000 + i)).join("\n");
    const job = (await submit(randomUUID(), { text }))!;
    await within(() => getDb().update(j).set({
      status: "pipeline", attempt: 1, availableAt: new Date(0),
    }).where(eq(j.id, job.id)));
    await contactImportTick();
    expect(await latest()).toMatchObject({
      status: "done",
      counts: { processed: 503, pipelineTotal: 502, pipelineProcessed: 502, created: 502, updated: 1, omitted: 2 },
    });
    expect(await result(job.id)).toMatchObject({ created: 502, updated: 1, failed: 2, leadsCreated: 502 });
    expect((await row(job.id))!.attempt).toBe(2);
    await within(async () => {
      const db = getDb();
      const contacts = await db.select().from(schema.contact).where(eq(schema.contact.organizationId, org));
      const prior = contacts.find((c) => c.name === "Previo")!;
      expect(prior.waConsent).toBe("opt_out");
      expect(prior.assignedUserId).toBeNull();
      for (const id of advisors) expect(contacts.filter((c) => c.assignedUserId === id)).toHaveLength(251);
      expect(await db.$count(schema.lead, eq(schema.lead.organizationId, org))).toBe(502);
      expect(await db.$count(schema.leadStageEvent, eq(schema.leadStageEvent.organizationId, org))).toBe(502);
      expect(await db.$count(schema.message, eq(schema.message.organizationId, org))).toBe(0);
      expect(await db.$count(schema.campaign, eq(schema.campaign.organizationId, org))).toBe(0);
    });
  });

  it("publica el avance sin confirmar datos parciales, revierte un fallo y reintenta sin duplicar", async () => {
    const job = (await submit())!;
    let progress;
    let visible;
    vi.spyOn(leads, "createImportLeads").mockImplementationOnce(async () => {
      progress = await latest();
      visible = await within(() => getDb().select().from(schema.contact).where(eq(schema.contact.organizationId, org)));
      throw new Error("Fallo simulado del lote");
    });
    await contactImportTick();
    expect(progress).toMatchObject({ status: "pipeline", counts: { processed: 1, pipelineProcessed: 0 } });
    expect(visible).toEqual([]);
    expect(await latest()).toMatchObject({ status: "retry", counts: { processed: 0 } });
    expect(await within(() => getDb().select().from(schema.contact).where(eq(schema.contact.organizationId, org)))).toEqual([]);
    await resume(job.id);
    await contactImportTick();
    expect(await result(job.id)).toMatchObject({ created: 1, updated: 0, leadsCreated: 1 });
  });

  it("no importa sin permiso al procesar ni deja el archivo en un error definitivo", async () => {
    const job = (await submit())!;
    await getSystemDb().update(schema.member).set({ role: "asesor" }).where(
      and(eq(schema.member.organizationId, org), eq(schema.member.userId, actorUserId))
    );
    await contactImportTick();
    expect(await row(job.id)).toMatchObject({ status: "failed", payload: null });
    expect(await within(() => getDb().select().from(schema.contact).where(eq(schema.contact.organizationId, org)))).toEqual([]);
  });

  it("sin Pipeline confirma solo contactos y cuenta los rechazos en el detalle", async () => {
    const job = (await submit(randomUUID(), { createLeads: false, text: file.text + "Mal,12\n" }))!;
    await contactImportTick();
    expect(await result(job.id)).toMatchObject({ created: 1, failed: 1, leadsCreated: 0 });
    expect(await latest()).toMatchObject({ status: "done", counts: { pipelineTotal: null, omitted: 1 } });
  });

  it("si se pierde el permiso después del primer lote, revierte también las etiquetas ya escritas", async () => {
    const job = (await submit())!;
    vi.spyOn(leads, "createImportLeads").mockImplementationOnce(async () => {
      await getSystemDb().update(schema.member).set({ role: "asesor" }).where(
        and(eq(schema.member.organizationId, org), eq(schema.member.userId, actorUserId))
      );
      return 0;
    });
    await contactImportTick();
    expect(await row(job.id)).toMatchObject({ status: "failed", payload: null });
    expect(await within(() => getDb().$count(schema.contactTagAssignment, eq(schema.contactTagAssignment.organizationId, org)))).toBe(0);
    expect(await within(() => getDb().$count(schema.contact, eq(schema.contact.organizationId, org)))).toBe(0);
  });

  it("completa nombres provisionales y notas una vez sin modificar nombres manuales ni duplicar prospectos", async () => {
    const first = (await submit(randomUUID(), {
      text: "nombre,telefono,observaciones\n,524620000101,Inicial\nNombre manual,524620000102,",
    }))!;
    await contactImportTick();
    expect(await result(first.id)).toMatchObject({ created: 2, leadsCreated: 2 });
    const read = () => within(() => getDb().select().from(schema.contact)
      .where(eq(schema.contact.organizationId, org)).orderBy(schema.contact.waIdentity));
    expect((await read())[0]).toMatchObject({ name: "524620000101", nameSource: "perfil" });
    const text = "teléfono,nombre,Alternativo,Empresa\n524620000101,Inés,+45 12 34 56 78,Ejemplo\n524620000102,,,";
    const preview = await within(() => inspectImportRows(org, validateImport(text).rows));
    expect(preview).toMatchObject({ existing: 2, changed: 1, provisional: 0 });
    for (const changed of [1, 0]) {
      const job = (await submit(randomUUID(), { text }))!;
      await contactImportTick();
      expect(await result(job.id)).toMatchObject({
        created: 0, updated: 2, changed, leadsCreated: 0, failed: 0, batchId: expect.any(String),
      });
    }
    const [a, b] = await read();
    expect(a).toMatchObject({ name: "Inés", nameSource: "manual",
      notes: "observaciones: Inicial\nAlternativo: +45 12 34 56 78\nEmpresa: Ejemplo" });
    expect(b).toMatchObject({ name: "Nombre manual", nameSource: "manual" });
    expect(await within(() => getDb().$count(schema.lead, eq(schema.lead.organizationId, org)))).toBe(2);
  });

  it("no expone bajas privadas ni recorta notas al reimportar", async () => {
    const direct = newId("directNumber");
    const names = ["Privado", "Notas"];
    await within(async () => {
      await getDb().insert(schema.directNumber).values({ id: direct, organizationId: org, userId: advisors[0]! });
      await getDb().insert(schema.contact).values(names.map((name, i) => ({
        id: newId("contact"), name, organizationId: org, waIdentity: String(524620000101 + i),
        privateToNumberId: i === 0 ? direct : null, notes: i ? "x".repeat(4000) : null, waConsent: "opt_out" as const,
      })));
    });
    const text = "telefono,nota\n524620000101,foo\n524620000102,bar\n524620000103,ejemplo";
    const preview = await within(() => inspectImportRows(org, validateImport(text).rows));
    expect(preview).toMatchObject({ existing: 0, provisional: 1, optOut: { count: 0 } });
    expect(preview.failures).toHaveLength(2);
    const job = (await submit(randomUUID(), { text, optOutTreatment: "opt_in" }))!;
    await contactImportTick();
    const summary = await result(job.id);
    expect(summary).toMatchObject({ created: 1, updated: 0, failed: 2, leadsCreated: 1 });
    expect(summary?.failures[1]?.cells).toEqual(["524620000102", "bar"]);
    expect(JSON.stringify([summary, preview])).not.toContain("Privado");
    await within(async () => {
      const [privateContact, full] = await getDb().select().from(schema.contact)
        .where(eq(schema.contact.organizationId, org)).orderBy(schema.contact.waIdentity);
      expect(privateContact).toMatchObject({ privateToNumberId: direct, waConsent: "opt_out" });
      expect(full).toMatchObject({ notes: "x".repeat(4000), waConsent: "opt_out" });
      expect(await getDb().$count(schema.contactImportMember, eq(schema.contactImportMember.organizationId, org))).toBe(1);
    });
  });

  it("al agotar tres intentos borra la carga y deja pasar una nueva", async () => {
    const job = (await submit())!;
    vi.spyOn(leads, "createImportLeads").mockRejectedValue(new Error("Fallo temporal"));
    for (let n = 1; n <= 3; n++) {
      await resume(job.id);
      await contactImportTick();
      expect(await row(job.id)).toMatchObject({ status: n === 3 ? "failed" : "retry", attempt: n });
    }
    expect((await row(job.id))!.payload).toBeNull();
    expect(await submit()).toMatchObject({ status: "queued" });
  });

  it("sin etapas abiertas, no simula haber creado prospectos", async () => {
    await within(() => getDb().delete(schema.pipelineStage).where(eq(schema.pipelineStage.organizationId, org)));
    const job = (await submit())!;
    await contactImportTick();
    expect(await result(job.id)).toMatchObject({ created: 1, leadsCreated: 0 });
    expect(await latest()).toMatchObject({ status: "done", counts: { pipelineTotal: 1 } });
  });

  it("una segunda organización puede terminar mientras la primera sigue en transacción", async () => {
    vi.stubEnv("DB_POOL_MAX", "5");
    const otherOwner = { organizationId: other, actorUserId };
    await getSystemDb().insert(schema.member).values({
      id: newId("member"), organizationId: other, userId: actorUserId, role: "owner",
    });
    const started = Promise.withResolvers<void>();
    const resumeFirst = Promise.withResolvers<void>();
    vi.spyOn(leads, "createImportLeads").mockImplementationOnce(async () => {
      started.resolve();
      await resumeFirst.promise;
      throw new Error("Fallo simulado después de importar");
    });
    await submit();
    const first = contactImportTick();
    try {
      await Promise.race([started.promise, first.then(() => { throw Error("La primera carga no arrancó"); })]);
      await runWithOrganization(other, () => enqueueContactImport(otherOwner, randomUUID(), { ...file, createLeads: false }));
      await contactImportTick();
      expect(await runWithOrganization(other, () => latestContactImport(otherOwner))).toMatchObject({ status: "done" });
      expect(await latest()).toMatchObject({ status: "pipeline" });
    } finally {
      resumeFirst.resolve();
      await first;
      vi.unstubAllEnvs();
    }
    expect(await latest()).toMatchObject({ status: "retry" });
    expect(await within(() => getDb().$count(schema.contact, eq(schema.contact.organizationId, org)))).toBe(0);
  });
});
