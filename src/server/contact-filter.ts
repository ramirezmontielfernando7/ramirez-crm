import { and, eq, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { schema } from "@/lib/db";
import { normalizeText, phoneSearchDigits } from "@/lib/search";
import { WA_CONSENT_VALUES, type WaConsent } from "@/lib/tags";
import type { SourceValue } from "@/lib/types";

/**
 * 021 — EL filtro de contactos por etiqueta, fuente y consentimiento.
 *
 * Una sola definición para la lista de Contactos, la exportación a CSV y el
 * público de una campaña: si el usuario filtra "VIP + Anuncio" y exporta, el
 * CSV trae exactamente los que vio; si arma una campaña con ese filtro, el
 * conteo del resumen es exactamente a quién se le envía.
 *
 * Devuelve condiciones SQL sueltas; el scope de tenant/asignación lo pone
 * quien llama (`scopedContacts` o, en campañas, `scoped`).
 */

export const SOURCE_FILTER_VALUES = [
  "anuncio",
  "organico",
  "referido",
  "conocido",
  "otro",
  "desconocida",
] as const;
export type SourceFilter = (typeof SOURCE_FILTER_VALUES)[number];

export type ContactFilter = {
  /** El contacto lleva AL MENOS UNA de estas etiquetas. */
  tagIds?: string[];
  /** Sin etiquetas visibles; las marcas automáticas de carga no cuentan. */
  untagged?: boolean;
  source?: SourceFilter;
  /** Cómo se sincronizó, independiente de la fuente de captación. */
  origin?: "coexistence" | "agenda" | "historial" | "ambos";
  consent?: WaConsent;
  /** Quién lo atiende: un `user.id`, o `"none"` = sin asignar. */
  assignee?: string;
};

/** Lee el filtro de la query string (`?tag=a&tag=b&source=…&consent=…`). */
export function filterFromSearchParams(params: URLSearchParams): ContactFilter | { error: string } {
  const tagIds = params
    .getAll("tag")
    .flatMap((t) => t.split(","))
    .map((t) => t.trim())
    .filter(Boolean);
  const untagged = params.get("untagged");
  if (params.getAll("untagged").length > 1 || (untagged !== null && untagged !== "true" && untagged !== "false")) {
    return { error: "Filtro de etiquetas no válido" };
  }
  if (untagged === "true" && tagIds.length) {
    return { error: "Elige una etiqueta o Sin etiquetas, no ambas" };
  }
  const source = params.get("source")?.trim() || undefined;
  const origin = params.get("origin");
  if (
    params.getAll("origin").length > 1 ||
    (origin !== null && origin !== "coexistence" && origin !== "agenda" && origin !== "historial" && origin !== "ambos")
  ) {
    return { error: "Origen de sincronización no válido" };
  }
  const consent = params.get("consent")?.trim() || undefined;
  const assignee = params.get("assignee")?.trim() || undefined;
  if (assignee && assignee.length > 100) return { error: "Asesor no válido" };
  if (source && !(SOURCE_FILTER_VALUES as readonly string[]).includes(source)) {
    return { error: `Fuente no válida: ${source}` };
  }
  if (consent && !(WA_CONSENT_VALUES as readonly string[]).includes(consent)) {
    return { error: `Consentimiento no válido: ${consent}` };
  }
  return {
    tagIds: tagIds.length ? tagIds.slice(0, 50) : undefined,
    ...(untagged === "true" ? { untagged: true } : {}),
    source: source as SourceFilter | undefined,
    ...(origin ? { origin } : {}),
    consent: consent as WaConsent | undefined,
    assignee,
  };
}


/**
 * "Llegó por un anuncio" igual que lo deduce la ficha (018): hay atribución
 * de un anuncio (no de una publicación orgánica) y nadie capturó otra fuente.
 */
function llegoPorAnuncio(): SQL {
  return sql`exists (
    select 1 from "ad_attribution" f_att
    where f_att."contact_id" = ${schema.contact.id}
      and coalesce(f_att."source_type", '') <> 'post'
  )`;
}

export function contactFilterConditions(filter: ContactFilter): SQL[] {
  const out: SQL[] = [];
  if (filter.untagged) {
    // Igual que tagsForContacts: solo cuentan las etiquetas visibles y de la
    // misma organización. El nombre «Import: …» no implica que sea de sistema.
    out.push(sql`not exists (
      select 1 from "contact_tag_assignment" a
      join "contact_tag" t on t."organization_id" = a."organization_id" and t."id" = a."tag_id"
      where a."organization_id" = "contact"."organization_id"
        and a."contact_id" = "contact"."id"
        and t."system_origin" is null
    )`);
  }
  if (filter.tagIds && filter.tagIds.length > 0) {
    out.push(sql`exists (
      select 1 from "contact_tag_assignment" f_tag
      where f_tag."contact_id" = ${schema.contact.id}
        and f_tag."tag_id" in (${sql.join(
          filter.tagIds.map((id) => sql`${id}`),
          sql`, `
        )})
    )`);
  }
  if (filter.origin) {
    const agenda = isNotNull(schema.contact.waAgendaSyncedAt);
    const historial = isNotNull(schema.contact.waHistorySyncedAt);
    out.push(eq(schema.contact.channel, "whatsapp"));
    // Agenda e historial mantienen su alcance inclusivo aunque se hayan
    // recibido los dos eventos. «Ambos» exige la intersección explícita.
    const origins = { agenda, historial, ambos: and(agenda, historial)!, coexistence: or(agenda, historial)! };
    out.push(origins[filter.origin]);
  }
  if (filter.source) {
    if (filter.source === "anuncio") {
      out.push(
        or(eq(schema.contact.source, "anuncio"), and(isNull(schema.contact.source), llegoPorAnuncio()))!
      );
    } else if (filter.source === "desconocida") {
      out.push(and(isNull(schema.contact.source), sql`not ${llegoPorAnuncio()}`)!);
    } else {
      out.push(eq(schema.contact.source, filter.source as SourceValue));
    }
  }
  if (filter.consent) out.push(eq(schema.contact.waConsent, filter.consent));
  if (filter.assignee === "none") out.push(isNull(schema.contact.assignedUserId));
  else if (filter.assignee) out.push(eq(schema.contact.assignedUserId, filter.assignee));
  return out;
}

/**
 * Búsqueda tolerante en SQL, espejo de `matchesQuery` del cliente:
 * - nombre sin acentos ni mayúsculas (`translate`, sin depender de la
 *   extensión `unaccent`, que exigiría privilegios en la BD);
 * - teléfono por DÍGITOS, para poder teclearlo como se ve ("+52 462 134…").
 */
const UNACCENT_FROM = "áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ";
const UNACCENT_TO = "aaaaaeeeeiiiiooooouuuuncAAAAAEEEEIIIIOOOOOUUUUNC";

/** Búsqueda por nombre o teléfono (movida aquí desde `GET /api/contacts`). */
export function contactSearchCondition(q: string | undefined): SQL | undefined {
  if (!q || q.length === 0) return undefined;
  const qDigits = phoneSearchDigits(q);
  // El patrón viaja normalizado igual que la columna, y con los comodines de
  // LIKE escapados para que un "%" tecleado no liste todo.
  const qLike = normalizeText(q).replace(/[\\%_]/g, "\\$&");
  return or(
    // Los dígitos no cambian al quitar acentos o convertir a minúsculas.
    /^[0-9]+$/.test(qLike)
      ? sql`${schema.contact.name} like ${`%${qLike}%`}`
      : sql`lower(translate(${schema.contact.name}, ${UNACCENT_FROM}, ${UNACCENT_TO}))
        like ${`%${qLike}%`}`,
    // Un dígito suelto barrería el directorio entero: mínimo 3.
    qDigits.length >= 3
      ? sql`regexp_replace(coalesce(${schema.contact.phone}, ''), '\\D', '', 'g')
            like ${`%${qDigits}%`}`
      : undefined
  );
}
