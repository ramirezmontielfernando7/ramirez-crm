import { activeProspectContact } from "@/lib/db/contact-state";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { SessionContext } from "@/lib/auth/session";
import { toCsv } from "@/lib/csv";
import { getDb, schema } from "@/lib/db";
import { scopedContacts } from "@/lib/db/tenant";
import { contactFilterConditions, contactSearchCondition, type ContactFilter } from "@/server/contact-filter";
import { tagsForContacts } from "@/server/tags/tags";

/**
 * Cabecera del CSV. Las seis primeras son EXACTAMENTE las que entiende la
 * importación: un export se puede volver a importar (p. ej. en otra
 * instancia) sin renombrar columnas. Las demás son informativas y la
 * importación las ignora.
 */
const HEADER = [
  "name",
  "phone",
  "source",
  "waConsent",
  "waConsentSource",
  "tags",
  "stage",
  "archived",
  "createdAt",
];

/** Tope defensivo: más que esto no cabe en una hoja de cálculo útil. */
const EXPORT_MAX = 50_000;

type ExportQuery = { q?: string; stage?: string; includeArchived?: boolean; filter: ContactFilter };

/**
 * 021 — Los contactos que ve quien exporta (`scopedContacts`), en CSV, con
 * los mismos filtros de la lista. `max` = cuántos caben (de más: `too_many`).
 * La comparten la ruta de exportar y el conector de IA (047 PR 6).
 */
export async function exportContactsCsv(
  session: Pick<SessionContext, "organizationId" | "access">,
  query: ExportQuery,
  max = EXPORT_MAX
): Promise<{ ok: true; csv: string; count: number } | { ok: false; reason: "too_many"; max: number }> {
  const db = getDb();
  const q = query.q?.trim();
  const stage = query.stage?.trim();
  // Un único lead por contacto (lead_contact_uq). Resolver su etapa en SQL
  // evita traer todo el embudo y enviar un parámetro por ficha al filtrar,
  // incluso si al cruzar origen y etapa solo se exporta una fila.
  const c = schema.contact;
  const l = schema.lead;
  const ps = schema.pipelineStage;
  const rows = await db
    .select({
      id: c.id,
      name: c.name,
      phone: c.phone,
      source: c.source,
      waConsent: c.waConsent,
      waConsentSource: c.waConsentSource,
      archivedAt: c.archivedAt,
      createdAt: c.createdAt,
      stageName: ps.name,
    })
    .from(schema.contact)
    .leftJoin(l, and(eq(l.organizationId, c.organizationId), eq(l.contactId, c.id), activeProspectContact()))
    .leftJoin(ps, and(eq(ps.organizationId, l.organizationId), eq(ps.id, l.stageId)))
    .where(
      scopedContacts(
        c.organizationId,
        session.access,
        c.id,
        contactSearchCondition(q),
        stage ? eq(ps.name, stage) : undefined,
        isNull(c.trashedByAction),
        query.includeArchived ? undefined : isNull(c.archivedAt),
        ...contactFilterConditions(query.filter)
      )
    )
    .orderBy(asc(c.name), asc(c.id))
    .limit(max + 1);
  if (rows.length > max) return { ok: false, reason: "too_many", max };

  // Fuente deducida (018): un contacto sin fuente capturada que llegó por un
  // anuncio se exporta como "anuncio", igual que se ve en la pantalla.
  const ids = rows.map((r) => r.id);
  const tagsByContact = new Map<string, string[]>();
  const porAnuncio = new Set<string>();
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000);
    const tags = await tagsForContacts(session.organizationId, chunk, { includeSystem: true });
    for (const [id, list] of tags) tagsByContact.set(id, list.map((t) => t.name));
    const atts = await db
      .select({ contactId: schema.adAttribution.contactId })
      .from(schema.adAttribution)
      .where(
        scopedContacts(
          schema.adAttribution.organizationId,
          session.access,
          schema.adAttribution.contactId,
          inArray(schema.adAttribution.contactId, chunk),
          sql`coalesce(${schema.adAttribution.sourceType}, '') <> 'post'`
        )
      );
    for (const a of atts) if (a.contactId) porAnuncio.add(a.contactId);
  }

  const csv = toCsv(
    HEADER,
    rows.map((c) => [
      c.name,
      c.phone,
      c.source ?? (porAnuncio.has(c.id) ? "anuncio" : ""),
      c.waConsent,
      c.waConsentSource,
      (tagsByContact.get(c.id) ?? []).join(", "),
      c.stageName ?? "",
      c.archivedAt ? "si" : "",
      c.createdAt.toISOString(),
    ])
  );
  return { ok: true, csv, count: rows.length };
}
