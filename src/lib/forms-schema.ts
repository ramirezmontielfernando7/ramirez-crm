import { z } from "zod";
import {
  BUTTON_MAX,
  CONSENT_MAX,
  DESCRIPTION_MAX,
  MESSAGE_MAX,
  NAME_MAX,
  parseFields,
  TITLE_MAX,
  type FormField,
} from "@/lib/forms";

/** 053 — El cuerpo de crear/editar un formulario (compartido por POST y PATCH). */
export const formBodySchema = z
  .object({
    name: z.string().trim().min(1).max(NAME_MAX),
    title: z.string().trim().min(1).max(TITLE_MAX),
    description: z.string().trim().max(DESCRIPTION_MAX).nullable().default(null),
    fields: z.array(z.unknown()).default([]),
    buttonText: z.string().trim().min(1).max(BUTTON_MAX).default("Enviar"),
    successMessage: z.string().trim().min(1).max(MESSAGE_MAX).default("¡Gracias! Te contactamos muy pronto."),
    consentText: z.string().trim().max(CONSENT_MAX).nullable().default(null),
    stageId: z.string().max(60).nullable().default(null),
    source: z.enum(["anuncio", "organico", "referido", "conocido", "otro"]).default("otro"),
    active: z.boolean().default(true),
  })
  .strict();

export type FormBody = z.infer<typeof formBodySchema>;

/** Valida las preguntas y devuelve el cuerpo listo para guardar, o el error en español. */
export function toFormInput(body: FormBody): { ok: true; input: Omit<FormBody, "fields"> & { fields: FormField[] } } | { ok: false; error: string } {
  const parsed = parseFields(body.fields);
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    input: {
      ...body,
      description: body.description || null,
      consentText: body.consentText || null,
      stageId: body.stageId || null,
      fields: parsed.fields,
    },
  };
}
