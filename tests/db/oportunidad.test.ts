import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSystemDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import type { Access } from "@/lib/db/tenant";
import { runWithOrganization } from "@/lib/request-context";
import { createLeadForContact } from "@/server/inbox/lead-activity";
import { openOpportunity } from "@/server/leads/opportunity";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

/** 0089 — «Crear oportunidad»: marca la ficha existente, es idempotente y solo cae en etapas abiertas. */
const sys = () => getSystemDb();

describe("0089 oportunidad en la ficha", () => {
  let A: Awaited<ReturnType<typeof crearOrganizacion>>;
  let access: Access;
  let userId: string;
  beforeAll(async () => {
    A = await crearOrganizacion("Oportunidad A");
    userId = newId("user");
    await sys().insert(schema.user).values({ id: userId, name: "Ana", email: `${userId}@op.test`, emailVerified: true });
    await sys().insert(schema.member).values({ id: newId("member"), organizationId: A.id, userId, role: "owner" });
    access = { organizationId: A.id, userId, seesAll: true } as unknown as Access;
  });
  afterAll(async () => {
    await borrarOrganizaciones([A.id]);
  });

  async function ficha(wa: string) {
    const ct = newId("contact");
    await sys().insert(schema.contact).values({ id: ct, organizationId: A.id, waIdentity: wa, phone: wa, name: wa } as never);
    const l = await runWithOrganization(A.id, () => createLeadForContact({ organizationId: A.id, contactId: ct }));
    return l!.id;
  }
  const stages = () => sys().select().from(schema.pipelineStage).where(eq(schema.pipelineStage.organizationId, A.id));
  const lead = async (id: string) => (await sys().select().from(schema.lead).where(eq(schema.lead.id, id)))[0]!;

  it("marca la ficha, mueve la etapa elegida y guarda concepto, importe y siguiente paso", async () => {
    const id = await ficha("5219981119001");
    const st = (await stages()).filter((s) => s.kind === "open").sort((a, b) => a.position - b.position);
    const res = await runWithOrganization(A.id, () =>
      openOpportunity({ organizationId: A.id, access, userId, leadId: id, title: "Instalación", stageId: st[1]!.id, amountCents: 1850000, nextStep: "Enviar propuesta", nextStepAt: new Date("2026-12-11T18:00:00Z") })
    );
    expect(res.ok && !res.already).toBe(true);
    const l = await lead(id);
    expect(l.stageId).toBe(st[1]!.id);
    expect(l.opportunityTitle).toBe("Instalación");
    expect(l.amountCents).toBe(1850000);
    expect(l.opportunityOpenedAt).not.toBeNull();
    expect(l.nextStep).toBe("Enviar propuesta");
  });

  it("es idempotente: un segundo intento devuelve la misma y no la toca", async () => {
    const id = await ficha("5219981119002");
    await runWithOrganization(A.id, () => openOpportunity({ organizationId: A.id, access, userId, leadId: id, title: "Primera" }));
    const antes = await lead(id);
    const otra = await runWithOrganization(A.id, () => openOpportunity({ organizationId: A.id, access, userId, leadId: id, title: "Segunda" }));
    expect(otra.ok && otra.already).toBe(true);
    const despues = await lead(id);
    expect(despues.opportunityTitle).toBe("Primera");
    expect(despues.opportunityOpenedAt!.getTime()).toBe(antes.opportunityOpenedAt!.getTime());
  });

  it("no abre una oportunidad en una etapa ganada o perdida", async () => {
    const id = await ficha("5219981119003");
    const won = (await stages()).find((s) => s.kind === "won")!;
    const res = await runWithOrganization(A.id, () => openOpportunity({ organizationId: A.id, access, userId, leadId: id, title: "X", stageId: won.id }));
    expect(res).toEqual({ ok: false, reason: "invalid_stage" });
    expect((await lead(id)).opportunityOpenedAt).toBeNull();
  });

  it("una ficha que no existe responde not_found", async () => {
    const res = await runWithOrganization(A.id, () => openOpportunity({ organizationId: A.id, access, userId, leadId: "lead_no_existe", title: "X" }));
    expect(res).toEqual({ ok: false, reason: "not_found" });
  });
});
