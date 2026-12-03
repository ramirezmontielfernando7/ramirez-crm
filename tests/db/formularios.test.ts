import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, getSystemDb, schema } from "@/lib/db";
import { runWithOrganization } from "@/lib/request-context";
import { createForm, deleteForm, listForms, listSubmissions, publicFormOf, submitForm } from "@/server/forms/store";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

/**
 * 053 — Formularios web contra Postgres real (la app como `vocero_app`, con RLS):
 * un envío crea contacto + lead + envío; no pisa lo que el equipo ya tenía;
 * el consentimiento solo sube con la casilla y nunca revierte una baja; lo de
 * una organización no se ve desde otra.
 */
let A: { id: string };
let B: { id: string };
let token = "";
let formId = "";
let stage2 = "";

const enA = <T,>(fn: () => Promise<T>) => runWithOrganization(A.id, fn);

beforeAll(async () => {
  A = await crearOrganizacion("Forms A");
  B = await crearOrganizacion("Forms B");
  const stages = await getSystemDb().select().from(schema.pipelineStage).where(eq(schema.pipelineStage.organizationId, A.id));
  stage2 = stages.find((s) => s.position === 1)!.id;
  const form = await enA(() =>
    createForm(A.id, "", {
      name: "Inicio",
      title: "Déjanos tus datos",
      description: null,
      fields: [
        { key: "p1", label: "Servicio", type: "select", required: true, options: ["Cotización", "Informes"] },
        { key: "p2", label: "Correo", type: "email", required: false },
      ],
      buttonText: "Enviar",
      successMessage: "¡Listo!",
      consentText: "Acepto mensajes por WhatsApp",
      stageId: stage2,
      source: "organico",
      active: true,
    })
  );
  formId = form.id;
  token = form.url.split("/f/")[1]!;
});

afterAll(async () => {
  await borrarOrganizaciones([A.id, B.id]);
});

describe("053 — formularios web", () => {
  it("la página pública solo ve formularios activos de SU organización", async () => {
    expect((await enA(() => publicFormOf(A.id, token)))?.title).toBe("Déjanos tus datos");
    expect(await runWithOrganization(B.id, () => publicFormOf(B.id, token))).toBeNull();
    expect((await runWithOrganization(B.id, () => listForms(B.id))).length).toBe(0);
  });

  it("un envío válido crea contacto, lead en la etapa del formulario, respuestas y consentimiento", async () => {
    const r = await enA(() => submitForm(A.id, token, { name: "Ana López", phone: "998 353 6313", p1: "Informes", p2: "Ana@Mail.com", consent: true }));
    expect(r).toEqual({ ok: true, message: "¡Listo!" });
    const [c] = await getSystemDb().select().from(schema.contact).where(eq(schema.contact.organizationId, A.id));
    expect(c).toMatchObject({ name: "Ana López", phone: "529983536313", waIdentity: "529983536313", source: "organico", email: "ana@mail.com", waConsent: "opt_in", nameSource: "manual" });
    expect(c?.waConsentSource).toMatch(/Formulario web: Inicio/);
    expect(c?.ficha).toMatchObject({ Servicio: "Informes" });
    const [lead] = await getSystemDb().select().from(schema.lead).where(eq(schema.lead.contactId, c!.id));
    expect(lead?.stageId).toBe(stage2);
    const subs = await enA(() => listSubmissions(A.id, formId));
    expect(subs).toHaveLength(1);
    expect(subs[0]?.answers).toMatchObject({ Nombre: "Ana López", Servicio: "Informes" });
    expect(subs[0]?.contactName).toBe("Ana López");
  });

  it("el mismo WhatsApp otra vez: no duplica contacto ni lead, no pisa el nombre; suma un envío", async () => {
    await enA(() => submitForm(A.id, token, { name: "Ana L.", phone: "9983536313", p1: "Cotización" }));
    const contactos = await getSystemDb().select().from(schema.contact).where(eq(schema.contact.organizationId, A.id));
    expect(contactos).toHaveLength(1);
    expect(contactos[0]?.name).toBe("Ana López");
    const leads = await getSystemDb().select().from(schema.lead).where(eq(schema.lead.organizationId, A.id));
    expect(leads).toHaveLength(1);
    expect(await enA(() => listSubmissions(A.id, formId))).toHaveLength(2);
  });

  it("una baja («No quiere mensajes») no se revierte aunque marquen la casilla", async () => {
    await getSystemDb().update(schema.contact).set({ waConsent: "opt_out" }).where(eq(schema.contact.organizationId, A.id));
    await enA(() => submitForm(A.id, token, { name: "Ana", phone: "9983536313", p1: "Informes", consent: true }));
    const [c] = await getSystemDb().select().from(schema.contact).where(eq(schema.contact.organizationId, A.id));
    expect(c?.waConsent).toBe("opt_out");
  });

  it("sin la casilla, el contacto nuevo entra «sin confirmar»", async () => {
    await enA(() => submitForm(A.id, token, { name: "Beto", phone: "9981112233", p1: "Informes" }));
    const [c] = await getSystemDb().select().from(schema.contact).where(eq(schema.contact.phone, "529981112233"));
    expect(c?.waConsent).toBe("desconocido");
  });

  it("datos malos: errores por campo y nada se guarda", async () => {
    const antes = (await enA(() => listSubmissions(A.id, formId))).length;
    const r = await enA(() => submitForm(A.id, token, { name: "", phone: "12", p1: "Otra" }));
    expect(r.ok).toBe(false);
    if (!r.ok && r.code === "invalid") expect(Object.keys(r.errors).sort()).toEqual(["name", "p1", "phone"]);
    expect((await enA(() => listSubmissions(A.id, formId))).length).toBe(antes);
  });

  it("apagado o de otra organización: no se puede enviar; un token ajeno no entra", async () => {
    await getSystemDb().update(schema.webForm).set({ active: false }).where(eq(schema.webForm.id, formId));
    expect(await enA(() => submitForm(A.id, token, { name: "Z", phone: "9981110000", p1: "Informes" }))).toEqual({ ok: false, code: "inactive" });
    await getSystemDb().update(schema.webForm).set({ active: true }).where(eq(schema.webForm.id, formId));
    expect(await runWithOrganization(B.id, () => submitForm(B.id, token, { name: "Z", phone: "9981110000", p1: "Informes" }))).toEqual({ ok: false, code: "not_found" });
  });

  it("RLS: B no ve los envíos de A; borrar el formulario borra sus envíos y deja los contactos", async () => {
    const vistos = await runWithOrganization(B.id, () => getDb().select().from(schema.formSubmission));
    expect(vistos).toHaveLength(0);
    expect(await runWithOrganization(B.id, () => deleteForm(B.id, formId))).toBe(false);
    expect(await enA(() => deleteForm(A.id, formId))).toBe(true);
    expect(await getSystemDb().select().from(schema.formSubmission).where(eq(schema.formSubmission.organizationId, A.id))).toHaveLength(0);
    expect((await getSystemDb().select().from(schema.contact).where(eq(schema.contact.organizationId, A.id))).length).toBeGreaterThan(0);
  });
});
