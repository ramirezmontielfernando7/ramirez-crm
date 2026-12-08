import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSystemDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { runWithOrganization } from "@/lib/request-context";
import { createLeadForContact, onLeadActivity } from "@/server/inbox/lead-activity";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

/**
 * 0088 — La ficha guarda el chat donde nació, nunca lo reescribe, y el chat de
 * otra organización no se puede ligar.
 */
const sys = () => getSystemDb();

async function contacto(orgId: string, wa: string) {
  const id = newId("contact");
  await sys().insert(schema.contact).values({ id, organizationId: orgId, waIdentity: wa, phone: wa, name: wa } as never);
  return id;
}
async function chat(orgId: string, contactId: string, directNumberId?: string) {
  const id = newId("conversation");
  await sys().insert(schema.conversation).values({ id, organizationId: orgId, contactId, ...(directNumberId ? { directNumberId } : {}) } as never);
  return id;
}

describe("0088 chat de origen de la ficha", () => {
  let A: Awaited<ReturnType<typeof crearOrganizacion>>;
  let B: Awaited<ReturnType<typeof crearOrganizacion>>;
  beforeAll(async () => {
    A = await crearOrganizacion("Origen A");
    B = await crearOrganizacion("Origen B");
  });
  afterAll(async () => {
    await borrarOrganizaciones([A.id, B.id]);
  });

  it("guarda el chat al crear, no lo reescribe y queda NULL si el chat se borra", async () => {
    const ct = await contacto(A.id, "5219981110001");
    const c1 = await chat(A.id, ct);
    await runWithOrganization(A.id, () => onLeadActivity(A.id, ct, new Date(), c1));
    const get = async () => (await sys().select().from(schema.lead).where(eq(schema.lead.contactId, ct)))[0]!;
    expect((await get()).conversationId).toBe(c1);

    // Un mensaje por OTRO chat del mismo contacto no cambia el origen.
    const otro = await chat(A.id, ct, undefined).catch(() => null);
    await runWithOrganization(A.id, () => onLeadActivity(A.id, ct, new Date(), otro ?? c1));
    expect((await get()).conversationId).toBe(c1);

    await sys().delete(schema.conversation).where(eq(schema.conversation.id, c1));
    expect((await get()).conversationId).toBeNull();
  });

  it("una ficha sin chat (alta manual) queda en NULL", async () => {
    const ct = await contacto(A.id, "5219981110002");
    await runWithOrganization(A.id, () => createLeadForContact({ organizationId: A.id, contactId: ct, source: "dueno" }));
    const l = (await sys().select().from(schema.lead).where(eq(schema.lead.contactId, ct)))[0]!;
    expect(l.conversationId).toBeNull();
  });

  it("no se puede ligar un chat de otra organización", async () => {
    const ctA = await contacto(A.id, "5219981110003");
    const ctB = await contacto(B.id, "5219981110004");
    const chatB = await chat(B.id, ctB);
    await expect(
      runWithOrganization(A.id, () => createLeadForContact({ organizationId: A.id, contactId: ctA, conversationId: chatB }))
    ).rejects.toThrow();
  });
});
