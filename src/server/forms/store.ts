import { randomBytes } from "node:crypto";
import { and, asc, count, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/log";
import {
  parseFields,
  validateSubmission,
  type FormDto,
  type FormField,
  type PublicFormDto,
  type SubmissionDto,
} from "@/lib/forms";
import { logActivitySafe } from "@/server/activity/log";
import { getOrCreateContactByIdentity } from "@/server/inbox/identity";
import { createLeadForContact } from "@/server/inbox/lead-activity";
import { postSystemNotice } from "@/server/team-chat/messages";

/**
 * 053 — Formularios web: la puerta única de sus datos. Todo corre a nombre de
 * UNA organización (contexto de `withAuth` o `runWithOrganization`). Un envío
 * entra como contacto + lead sin tocar lo que el equipo ya escribió: no pisa
 * el nombre de un contacto que ya existe, ni quita un «No quiere mensajes».
 */

const log = logger("forms");

export class FormsError extends Error {
  constructor(
    public code: "not_found" | "invalid" | "inactive",
    message: string
  ) {
    super(message);
    this.name = "FormsError";
  }
}

export type SubmitResult =
  | { ok: true; message: string }
  | { ok: false; code: "invalid"; errors: Record<string, string> }
  | { ok: false; code: "not_found" | "inactive" };

export function formUrl(token: string): string {
  return `${getEnv().APP_BASE_URL.replace(/\/$/, "")}/f/${token}`;
}

type FormRow = typeof schema.webForm.$inferSelect;

function fieldsOf(row: FormRow): FormField[] {
  const parsed = parseFields(row.fields);
  return parsed.ok ? parsed.fields : [];
}

function toDto(row: FormRow, submissions: number): FormDto {
  return {
    id: row.id,
    name: row.name,
    title: row.title,
    description: row.description,
    fields: fieldsOf(row),
    buttonText: row.buttonText,
    successMessage: row.successMessage,
    consentText: row.consentText,
    stageId: row.stageId,
    source: row.source,
    active: row.active,
    url: formUrl(row.token),
    submissions,
    createdAt: row.createdAt.toISOString(),
  };
}

export type FormInput = {
  name: string;
  title: string;
  description: string | null;
  fields: FormField[];
  buttonText: string;
  successMessage: string;
  consentText: string | null;
  stageId: string | null;
  source: FormRow["source"];
  active: boolean;
};

export async function listForms(organizationId: string): Promise<FormDto[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.webForm)
    .where(scoped(schema.webForm.organizationId, organizationId))
    .orderBy(desc(schema.webForm.createdAt));
  const counts = await db
    .select({ formId: schema.formSubmission.formId, n: count() })
    .from(schema.formSubmission)
    .where(scoped(schema.formSubmission.organizationId, organizationId))
    .groupBy(schema.formSubmission.formId);
  const byForm = new Map(counts.map((c) => [c.formId, c.n]));
  return rows.map((r) => toDto(r, byForm.get(r.id) ?? 0));
}

/** La etapa debe ser de ESTA organización y abierta; si no, se usa la primera abierta. */
async function validStageId(organizationId: string, stageId: string | null): Promise<string | null> {
  if (!stageId) return null;
  const [stage] = await getDb()
    .select({ id: schema.pipelineStage.id })
    .from(schema.pipelineStage)
    .where(scoped(schema.pipelineStage.organizationId, organizationId, eq(schema.pipelineStage.id, stageId), eq(schema.pipelineStage.kind, "open")))
    .limit(1);
  return stage?.id ?? null;
}

export async function createForm(organizationId: string, userId: string, input: FormInput): Promise<FormDto> {
  const token = `${organizationId}~${randomBytes(15).toString("hex")}`;
  const stageId = await validStageId(organizationId, input.stageId);
  const [row] = await getDb()
    .insert(schema.webForm)
    .values({ id: newId("webForm"), organizationId, token, createdBy: userId || null, ...input, stageId })
    .returning();
  if (!row) throw new FormsError("invalid", "No se pudo crear el formulario.");
  return toDto(row, 0);
}

export async function updateForm(organizationId: string, id: string, input: FormInput): Promise<FormDto> {
  const stageId = await validStageId(organizationId, input.stageId);
  const [row] = await getDb()
    .update(schema.webForm)
    .set({ ...input, stageId, updatedAt: new Date() })
    .where(scoped(schema.webForm.organizationId, organizationId, eq(schema.webForm.id, id)))
    .returning();
  if (!row) throw new FormsError("not_found", "Ese formulario no existe.");
  const [n] = await getDb()
    .select({ n: count() })
    .from(schema.formSubmission)
    .where(scoped(schema.formSubmission.organizationId, organizationId, eq(schema.formSubmission.formId, id)));
  return toDto(row, n?.n ?? 0);
}

export async function setFormActive(organizationId: string, id: string, active: boolean): Promise<boolean> {
  const rows = await getDb()
    .update(schema.webForm)
    .set({ active, updatedAt: new Date() })
    .where(scoped(schema.webForm.organizationId, organizationId, eq(schema.webForm.id, id)))
    .returning({ id: schema.webForm.id });
  return rows.length > 0;
}

/** Borra el formulario y sus envíos; los contactos y leads que ya entraron se quedan. */
export async function deleteForm(organizationId: string, id: string): Promise<boolean> {
  const rows = await getDb()
    .delete(schema.webForm)
    .where(scoped(schema.webForm.organizationId, organizationId, eq(schema.webForm.id, id)))
    .returning({ id: schema.webForm.id });
  return rows.length > 0;
}

export async function listSubmissions(organizationId: string, formId: string, limit = 100): Promise<SubmissionDto[]> {
  const rows = await getDb()
    .select({
      id: schema.formSubmission.id,
      contactId: schema.formSubmission.contactId,
      contactName: schema.contact.name,
      answers: schema.formSubmission.answers,
      createdAt: schema.formSubmission.createdAt,
    })
    .from(schema.formSubmission)
    .leftJoin(
      schema.contact,
      and(eq(schema.contact.organizationId, schema.formSubmission.organizationId), eq(schema.contact.id, schema.formSubmission.contactId))
    )
    .where(scoped(schema.formSubmission.organizationId, organizationId, eq(schema.formSubmission.formId, formId)))
    .orderBy(desc(schema.formSubmission.createdAt))
    .limit(Math.min(limit, 500));
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

export async function listOpenStages(organizationId: string): Promise<{ id: string; name: string }[]> {
  return getDb()
    .select({ id: schema.pipelineStage.id, name: schema.pipelineStage.name })
    .from(schema.pipelineStage)
    .where(scoped(schema.pipelineStage.organizationId, organizationId, eq(schema.pipelineStage.kind, "open")))
    .orderBy(asc(schema.pipelineStage.position));
}

/** Lo que enseña la página pública: nada del CRM, solo el formulario y el nombre del negocio. */
export async function publicFormOf(organizationId: string, token: string): Promise<PublicFormDto | null> {
  const [row] = await getDb()
    .select()
    .from(schema.webForm)
    .where(scoped(schema.webForm.organizationId, organizationId, eq(schema.webForm.token, token)))
    .limit(1);
  if (!row || !row.active) return null;
  const [org] = await getDb()
    .select({ name: schema.organization.name })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);
  return {
    businessName: org?.name ?? "",
    title: row.title,
    description: row.description,
    fields: fieldsOf(row),
    buttonText: row.buttonText,
    consentText: row.consentText,
  };
}

/**
 * Un envío del formulario público. Crea (o encuentra) el contacto por su
 * WhatsApp, le da lead en la etapa del formulario y guarda las respuestas. Si
 * algo de apoyo falla (aviso al equipo, bitácora), el envío NO se pierde.
 */
export async function submitForm(organizationId: string, token: string, body: unknown): Promise<SubmitResult> {
  const db = getDb();
  const [form] = await db
    .select()
    .from(schema.webForm)
    .where(scoped(schema.webForm.organizationId, organizationId, eq(schema.webForm.token, token)))
    .limit(1);
  if (!form) return { ok: false, code: "not_found" };
  if (!form.active) return { ok: false, code: "inactive" };

  const fields = fieldsOf(form);
  const checked = validateSubmission(fields, body, { hasConsent: !!form.consentText });
  if (!checked.ok) return { ok: false, code: "invalid", errors: checked.errors };
  const a = checked.answers;

  const { contact, isNew } = await getOrCreateContactByIdentity(organizationId, {
    identity: a.phone,
    phone: a.phone,
    waUserId: null,
    profileName: a.name,
  });

  const now = new Date();
  const set: Partial<typeof schema.contact.$inferInsert> = {};
  if (isNew) set.nameSource = "manual";
  if (!contact.source) set.source = form.source;
  const email = fields.find((f) => f.type === "email" && a.extras[f.key]);
  if (!contact.email && email) set.email = a.extras[email.key]!.toLowerCase();

  // Respuestas → ficha (la lee el equipo y el agente): sin pisar lo que ya había con otra clave.
  const ficha: Record<string, unknown> = { ...(contact.ficha ?? {}) };
  for (const f of fields) {
    const v = a.extras[f.key];
    if (v) ficha[f.label] = v;
  }
  if (fields.some((f) => a.extras[f.key])) set.ficha = ficha;

  // Consentimiento: solo si marcó la casilla, y nunca revierte un «No quiere mensajes».
  const consentSource = `Formulario web: ${form.name}`;
  let consentChangedFrom: string | null = null;
  if (a.consent && contact.waConsent === "desconocido") {
    consentChangedFrom = contact.waConsent;
    set.waConsent = "opt_in";
    set.waConsentSource = consentSource;
    set.waConsentAt = now;
  }
  if (Object.keys(set).length > 0) {
    set.updatedAt = now;
    await db
      .update(schema.contact)
      .set(set)
      .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contact.id)));
  }
  if (consentChangedFrom) {
    await logActivitySafe({
      organizationId,
      contactId: contact.id,
      kind: "consent_changed",
      source: "sistema",
      detail: { from: consentChangedFrom, to: "opt_in", source: consentSource },
      occurredAt: now,
    });
  }

  // Lead: etapa del formulario (si sigue siendo válida) o la primera abierta. Si ya tenía lead, se queda donde está.
  const stageId = await validStageId(organizationId, form.stageId);
  await createLeadForContact({ organizationId, contactId: contact.id, ...(stageId ? { stageId } : {}), at: now, source: "sistema" });

  await db.insert(schema.formSubmission).values({
    id: newId("formSubmission"),
    organizationId,
    formId: form.id,
    contactId: contact.id,
    answers: { Nombre: a.name, WhatsApp: a.phone, ...Object.fromEntries(fields.filter((f) => a.extras[f.key]).map((f) => [f.label, a.extras[f.key]!])) },
  });

  try {
    await postSystemNotice(organizationId, `📝 Nuevo contacto por el formulario «${form.name}»: ${a.name} (${a.phone}).`);
  } catch (err) {
    log.warn("no se pudo avisar el envío del formulario", { form: form.id, err });
  }
  return { ok: true, message: form.successMessage };
}
