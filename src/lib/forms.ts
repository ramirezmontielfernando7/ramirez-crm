import { normalizeMx } from "@/lib/meta/mx";

/**
 * 053 — Formularios web: reglas PURAS (sin servidor ni React).
 *
 * Un formulario siempre pide «Nombre» y «WhatsApp»; el negocio agrega
 * preguntas extra (texto, correo, texto largo o lista). Cada envío entra al
 * CRM como contacto + lead. El link público lleva la organización y azar
 * (`/f/<org>~<azar>`), como el de Pagos: la página abre la base a nombre de
 * esa organización sin usar el pool de sistema.
 */

export const FIELD_TYPES = ["text", "email", "textarea", "select"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const FIELD_TYPE_LABEL: Record<FieldType, string> = {
  text: "Texto corto",
  email: "Correo",
  textarea: "Texto largo",
  select: "Lista de opciones",
};

export type FormField = {
  /** Clave estable (la guarda el envío); la genera el editor, no se muestra. */
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  /** Solo `select`. */
  options?: string[];
};

export const MAX_FIELDS = 12;
export const MAX_OPTIONS = 12;
export const LABEL_MAX = 80;
export const OPTION_MAX = 60;
export const NAME_MAX = 80;
export const TITLE_MAX = 100;
export const DESCRIPTION_MAX = 400;
export const BUTTON_MAX = 30;
export const MESSAGE_MAX = 200;
export const CONSENT_MAX = 300;
export const ANSWER_MAX = 1000;
export const PERSON_NAME_MAX = 100;

/** Claves reservadas: son los campos fijos del formulario. */
export const RESERVED_KEYS = ["name", "phone", "consent", "website"] as const;

const KEY_RE = /^[a-z][a-z0-9_]{0,29}$/;

export function splitFormToken(token: string): { organizationId: string; random: string } | null {
  const i = token.indexOf("~");
  if (i <= 0) return null;
  const organizationId = token.slice(0, i);
  const random = token.slice(i + 1);
  if (!/^org_[a-z0-9]{10,40}$/.test(organizationId)) return null;
  if (!/^[a-z0-9]{16,40}$/.test(random)) return null;
  return { organizationId, random };
}

/** Normaliza y valida las preguntas extra que manda el editor. */
export function parseFields(input: unknown): { ok: true; fields: FormField[] } | { ok: false; error: string } {
  if (!Array.isArray(input)) return { ok: false, error: "Las preguntas no tienen el formato correcto." };
  if (input.length > MAX_FIELDS) return { ok: false, error: `Máximo ${MAX_FIELDS} preguntas extra.` };
  const seen = new Set<string>();
  const fields: FormField[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") return { ok: false, error: "Hay una pregunta con formato incorrecto." };
    const f = raw as Record<string, unknown>;
    const key = typeof f.key === "string" ? f.key : "";
    const label = typeof f.label === "string" ? f.label.trim() : "";
    const type = f.type as FieldType;
    if (!KEY_RE.test(key) || (RESERVED_KEYS as readonly string[]).includes(key)) return { ok: false, error: "Una pregunta tiene una clave no válida." };
    if (seen.has(key)) return { ok: false, error: "Hay preguntas repetidas." };
    seen.add(key);
    if (!label || label.length > LABEL_MAX) return { ok: false, error: `Cada pregunta necesita un texto (máx. ${LABEL_MAX} letras).` };
    if (!FIELD_TYPES.includes(type)) return { ok: false, error: "Tipo de pregunta no válido." };
    const field: FormField = { key, label, type, required: f.required === true };
    if (type === "select") {
      const options = Array.isArray(f.options)
        ? [...new Set(f.options.filter((o): o is string => typeof o === "string").map((o) => o.trim()).filter(Boolean))]
        : [];
      if (options.length < 2) return { ok: false, error: `«${label}» necesita al menos 2 opciones.` };
      if (options.length > MAX_OPTIONS || options.some((o) => o.length > OPTION_MAX)) {
        return { ok: false, error: `«${label}»: máximo ${MAX_OPTIONS} opciones de ${OPTION_MAX} letras.` };
      }
      field.options = options;
    }
    fields.push(field);
  }
  return { ok: true, fields };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * WhatsApp como lo escribe la gente. Diez dígitos = México (el negocio y su
 * gente están en México; sin lada internacional nadie sabe ponerla): se le
 * antepone 52. Con lada: 7 a 15 dígitos. Misma normalización 521→52 que todo
 * el sistema.
 */
export function parseFormPhone(raw: string): string | null {
  const digits = raw.trim().replace(/[\s().\-]/g, "").replace(/^\+/, "").replace(/^00/, "");
  if (!/^\d+$/.test(digits)) return null;
  if (digits.length === 10) return normalizeMx(`52${digits}`);
  if (digits.length < 7 || digits.length > 15) return null;
  return normalizeMx(digits);
}

export type FormAnswers = {
  name: string;
  phone: string;
  consent: boolean;
  extras: Record<string, string>;
};

/** Valida lo que mandó la persona contra el formulario. Mensajes en español, para mostrarlos. */
export function validateSubmission(
  fields: FormField[],
  body: unknown,
  opts: { hasConsent: boolean }
): { ok: true; answers: FormAnswers } | { ok: false; errors: Record<string, string> } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const str = (k: string) => (typeof b[k] === "string" ? (b[k] as string).trim() : "");
  const errors: Record<string, string> = {};

  const name = str("name");
  if (!name) errors.name = "Escribe tu nombre.";
  else if (name.length > PERSON_NAME_MAX) errors.name = "El nombre es muy largo.";

  const phoneRaw = str("phone");
  const phone = parseFormPhone(phoneRaw);
  if (!phoneRaw) errors.phone = "Escribe tu número de WhatsApp.";
  else if (!phone) errors.phone = "Revisa tu número de WhatsApp (10 dígitos, o con lada del país).";

  const extras: Record<string, string> = {};
  for (const f of fields) {
    const v = str(f.key);
    if (!v) {
      if (f.required) errors[f.key] = "Este dato es obligatorio.";
      continue;
    }
    if (v.length > ANSWER_MAX) errors[f.key] = "La respuesta es muy larga.";
    else if (f.type === "email" && !EMAIL_RE.test(v)) errors[f.key] = "Revisa tu correo.";
    else if (f.type === "select" && !(f.options ?? []).includes(v)) errors[f.key] = "Elige una de las opciones.";
    else extras[f.key] = v;
  }
  if (Object.keys(errors).length > 0 || !phone) return { ok: false, errors };
  return { ok: true, answers: { name, phone, consent: opts.hasConsent && b.consent === true, extras } };
}

/** De dónde sale el contacto (los mismos valores de `contact.source`). */
export const SOURCE_OPTIONS: { value: "anuncio" | "organico" | "referido" | "conocido" | "otro"; label: string }[] = [
  { value: "organico", label: "Contenido orgánico" },
  { value: "anuncio", label: "Anuncio" },
  { value: "referido", label: "Referido" },
  { value: "conocido", label: "Conocido" },
  { value: "otro", label: "Otro" },
];

export type PublicFormDto = {
  businessName: string;
  title: string;
  description: string | null;
  fields: FormField[];
  buttonText: string;
  consentText: string | null;
};

export type FormDto = {
  id: string;
  name: string;
  title: string;
  description: string | null;
  fields: FormField[];
  buttonText: string;
  successMessage: string;
  consentText: string | null;
  stageId: string | null;
  source: "anuncio" | "organico" | "referido" | "conocido" | "otro";
  active: boolean;
  url: string;
  submissions: number;
  createdAt: string;
};

export type SubmissionDto = {
  id: string;
  contactId: string | null;
  contactName: string | null;
  answers: Record<string, string>;
  createdAt: string;
};
