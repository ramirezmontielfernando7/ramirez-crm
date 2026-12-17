import { IMPORT_MAX_NOTES } from "@/lib/contact-import";
import { notLabContact } from "@/server/analytics/shared";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { normalizeTagName, type WaConsent } from "@/lib/tags";
import { collectImportTagNames, tagIdsForMember, type ImportExtraTag } from "@/lib/import-tag";
import { TagError } from "@/server/tags/tags";
import {
  DECLARED_CONSENT_SOURCE,
  OPT_OUT_PREVIEW_MAX,
  type ConsentAnswer,
  type ImportConsentResult,
  type OptOutConflict,
  type OptOutPreview,
  type OptOutTreatment,
} from "@/lib/import-consent";
import { logActivities, type ActivityInput } from "@/server/activity/log";
import { createLeadForContact } from "@/server/inbox/lead-activity";
import {
  ImportError,
  validateImport,
  type RowFailure,
  type ValidationResult,
  type ValidRow,
} from "@/server/contacts-io/validate";
import { forgetInboxCounts } from "@/server/inbox/counts-memo";

/**
 * 021 — Importación de contactos desde CSV.
 *
 * Reglas (spec 021, decisiones del dueño):
 * - Dedupe por (organización, canal whatsapp, wa_identity) — la llave única
 *   de `contact` —, con el teléfono normalizado por `normalizeMx`.
 * - Consentimiento: el de la columna del archivo si la fila lo trae; si no,
 *   la DECLARACIÓN de quien importa ("Sí, todos aceptaron" → `opt_in`;
 *   "No lo sé" → `desconocido`, que en un contacto existente no cambia nada).
 * - Contacto existente: solo se llenan los campos VACÍOS (teléfono, fuente);
 *   solo se sustituye un nombre provisional. Un `opt_out` se respeta salvo que quien importa
 *   (con `contacts.consent_override`) elija otro tratamiento; cada cambio de
 *   consentimiento queda en la línea de tiempo con quién, cuándo y por qué.
 * - Todos los contactos del archivo (nuevos y existentes) reciben la etiqueta
 *   del import, para saber después de qué base vino cada uno.
 * - Todo o nada: si la BD falla a la mitad, no queda una importación parcial.
 */

export type ImportSummary = {
  totalRows: number;
  created: number;
  /** Contrato histórico: número de existentes. */
  updated: number;
  /** Existentes cuya ficha o consentimiento cambió, sin contar etiquetas. */
  changed?: number;
  header?: string[];
  batchId?: string;
  fileName?: string;
  failed: number;
  emptyRows: number;
  tag: { id: string; name: string };
  /** La etiqueta extra «para todos los contactos de esta base», si se eligió una. */
  extraTag: { id: string; name: string } | null;
  /** Detalle por fila de lo que NO se importó (para el CSV descargable). */
  failures: RowFailure[];
  /** Filas importadas con una salvedad (p. ej. opt_out conservado). */
  warnings: RowFailure[];
  leadsCreated: number;
  /** Cómo quedó el consentimiento de los contactos del archivo. */
  consent: ImportConsentResult;
};

/** Nombre de la etiqueta del import: la que eligió el usuario o "Import: archivo.csv". */
export function importTagName(fileName: string, chosen?: string | null): string {
  const fromUser = chosen ? normalizeTagName(chosen) : null;
  if (fromUser) return fromUser;
  const base = fileName.replace(/[\\/]/g, " ").trim() || "archivo.csv";
  return normalizeTagName(`Import: ${base}`.slice(0, 60)) ?? "Import";
}

/** La etiqueta que eligió la persona, normalizada; null = usa la automática. */
function normalizeChosen(chosen?: string | null): string | null {
  return chosen ? normalizeTagName(chosen) : null;
}

const CHUNK = 500;

function chunks<T>(list: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export async function importContacts(input: {
  organizationId: string;
  actorUserId: string;
  fileName: string;
  text: string;
  tagName?: string | null;
  createLeads?: boolean;
  consentAnswer?: ConsentAnswer;
  optOutTreatment?: OptOutTreatment;
}): Promise<ImportSummary> {
  return importValidated({ ...input, validation: validateImport(input.text) });
}

/** Se excluyen fichas ajenas al CRM. Nunca devolver su nombre, datos o consentimiento. */
function matchingContacts(db: Db | Tx, organizationId: string, phones: string[]) {
  const c = schema.contact;
  // scoped-ok: contacts.import exige acceso global. Las coincidencias protegidas
  // solo sirven para omitir la fila sin desprivatizarla ni volver a crearla.
  return db.select({
    id: c.id, waIdentity: c.waIdentity, phone: c.phone, name: c.name,
    nameSource: c.nameSource, notes: c.notes, source: c.source, email: c.email,
    waConsent: c.waConsent, waConsentAt: c.waConsentAt, waConsentSource: c.waConsentSource,
    allowed: sql<boolean>`(${c.privateToNumberId} is null and ${c.waGroupJid} is null
      and ${c.trashedByAction} is null and ${notLabContact(c.id)})`,
  }).from(schema.contact)
    .where(scoped(c.organizationId, organizationId, eq(c.channel, "whatsapp"), inArray(c.waIdentity, phones)))
    .orderBy(asc(c.id));
}

type Existing = Awaited<ReturnType<typeof matchingContacts>>[number];
type Change = Partial<typeof schema.contact.$inferInsert>;

function rejected(row: ValidRow, reason: string): RowFailure {
  return { line: row.line, phone: row.phone, name: row.name, cells: row.cells, kind: "invalid", reason };
}

/** La vista previa y la escritura (con bloqueo) aplican las mismas reglas. */
function changesFor(row: ValidRow, current: Existing): { set: Change } | { failure: RowFailure } {
  if (!current.allowed) return { failure: rejected(row, "Número no disponible para importar en el CRM") };
  const set: Change = {};
  if (!current.phone) set.phone = row.phone;
  if (!current.source && row.source) set.source = row.source;
  if (!current.email && row.email) set.email = row.email;
  if (!row.provisional && current.nameSource === "perfil" && current.name === row.phone) {
    set.name = row.name;
    set.nameSource = "manual";
  }
  if (row.notes && !(`\n${current.notes ?? ""}\n`).includes(`\n${row.notes}\n`)) {
    const notes = [current.notes, row.notes].filter(Boolean).join("\n");
    if (notes.length > IMPORT_MAX_NOTES) {
      return { failure: rejected(row, `Las notas existentes y los datos nuevos superan ${IMPORT_MAX_NOTES} caracteres`) };
    }
    set.notes = notes;
  }
  return { set };
}

/** Lectura por lotes. La muestra usa exclusivamente los datos del archivo. */
export async function inspectImportRows(organizationId: string, rows: ValidRow[]) {
  const found: OptOutConflict[] = [];
  const failures: RowFailure[] = [];
  const sample: { line: number; name: string; phone: string; state: string }[] = [];
  let existing = 0, changed = 0, provisional = 0;
  for (const batch of chunks(rows)) {
    const hits = await matchingContacts(getDb(), organizationId, batch.map((r) => r.phone));
    const byIdentity = new Map(hits.map((h) => [h.waIdentity, h]));
    for (const row of batch) {
      const h = byIdentity.get(row.phone);
      let state = "Nuevo";
      if (h) {
        const patch = changesFor(row, h);
        if ("failure" in patch) {
          failures.push(patch.failure);
          continue;
        }
        existing++;
        state = "Existente";
        if (Object.keys(patch.set).length) { changed++; state = "Completar ficha"; }
        if (h.waConsent === "opt_out") {
          found.push({
            line: row.line, name: h.name, phone: h.phone ?? h.waIdentity,
            since: h.waConsentAt?.toISOString() ?? null, source: h.waConsentSource,
          });
        }
      } else if (row.provisional) {
        provisional++;
        state = "Nuevo · sin nombre";
      }
      if (sample.length < 6) sample.push({ line: row.line, name: row.name, phone: row.phone, state });
    }
  }
  const optOut: OptOutPreview = { count: found.length, rows: found.slice(0, OPT_OUT_PREVIEW_MAX) };
  return { optOut, existing, changed, provisional, sample, failures };
}

export async function findOptOutConflicts(organizationId: string, rows: ValidRow[]): Promise<OptOutPreview> {
  return (await inspectImportRows(organizationId, rows)).optOut;
}

/** Un contacto de la importación (nuevo o existente) y su fila del archivo. */
type ImportedMember = { contactId: string; row: ValidRow; created: boolean };

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * El núcleo de la importación, sobre filas YA validadas (de CSV o de Excel).
 *
 * - `consentAnswer`: la declaración de quien importa. "yes" deja `opt_in`
 *   (origen "declarado al importar") a las filas sin consentimiento propio;
 *   "unknown" (o sin declarar) las deja `desconocido` si son nuevas y no
 *   toca a las existentes.
 * - `optOutTreatment`: qué hacer con quien YA tiene `opt_out` ("respect" por
 *   defecto). La ruta valida el permiso `contacts.consent_override` antes de
 *   pasar otro valor. Una fila cuya columna dice `opt_out` nunca se reactiva.
 * - `onMembers`: corre DENTRO de la misma transacción con cada contacto y su
 *   fila (la base guardada de Audiencias se escribe todo o nada).
 * - El correo solo llena un correo vacío.
 */
export async function importValidated(input: {
  organizationId: string;
  actorUserId: string;
  fileName: string;
  validation: ValidationResult;
  tagName?: string | null;
  /**
   * Etiqueta opcional para TODOS los contactos importados (nuevos y
   * existentes), además de la automática y las de cada fila. Una nueva exige
   * `tags.manage`: la ruta lo valida antes de llegar aquí.
   */
  extraTag?: ImportExtraTag | null;
  createLeads?: boolean;
  consentAnswer?: ConsentAnswer;
  optOutTreatment?: OptOutTreatment;
  /** Avance de lotes procesados, todavía sin confirmar la transacción. */
  onProgress?: (processed: number, created: number) => Promise<void>;
  onMembers?: (
    tx: Tx,
    members: ImportedMember[],
    tag: { id: string; name: string },
    consent: ImportConsentResult
  ) => Promise<void>;
}): Promise<ImportSummary> {
  const { organizationId, validation } = input;
  const tagName = importTagName(input.fileName, input.tagName);
  const declared = input.consentAnswer === "yes";
  const treatment: OptOutTreatment = input.optOutTreatment ?? "respect";
  const file = input.fileName.slice(0, 120);
  /** El consentimiento que se aplica a una fila: el del archivo, o el declarado. */
  const consentOf = (row: ValidRow): WaConsent | null => row.waConsent ?? (declared ? "opt_in" : null);
  const sourceOf = (row: ValidRow): string =>
    row.waConsentSource ?? (!row.waConsent && declared ? DECLARED_CONSENT_SOURCE : consentSource(row, input.fileName));
  const treatmentSource =
    treatment === "opt_in" ? `Reactivado al importar (${file})` : `Pasado a sin confirmar al importar (${file})`;
  if (validation.rows.length === 0 && validation.failures.length === 0) {
    throw new ImportError("empty", "El archivo solo tiene la cabecera: no hay contactos que importar");
  }

  const warnings: RowFailure[] = [...validation.warnings];
  const createdIds: string[] = [];
  const members: ImportedMember[] = [];
  /** Consentimiento final de cada contacto del archivo (para el resumen). */
  const finalConsent = new Map<string, WaConsent>();
  const consentEvents: ActivityInput[] = [];
  let reactivated = 0;
  let toUnknown = 0;
  let updated = 0;
  let changed = 0;
  const failures = [...validation.failures];
  const db = getDb();

  const imported = await db.transaction(async (tx) => {
    // La etiqueta extra primero: si es inválida o ya existe, nada se escribe.
    const extra = await resolveExtraTag(tx, organizationId, input.extraTag ?? null);

    // La automática «Import: archivo» es de SISTEMA (no sale en selectores,
    // filtros ni cápsulas; Audiencias la lee por `tag_id`). Se marca solo si
    // la crea ESTA importación: una etiqueta de una persona con ese mismo
    // nombre, o la que se eligió a mano, queda como estaba.
    if (!normalizeChosen(input.tagName)) {
      await tx
        .insert(schema.contactTag)
        .values({ id: newId("contactTag"), organizationId, name: tagName, systemOrigin: "import" })
        .onConflictDoNothing({ target: [schema.contactTag.organizationId, schema.contactTag.name] });
    }

    // Etiquetas: la del import + las que traiga cada fila, creadas si faltan.
    const tagNames = collectImportTagNames(
      tagName,
      validation.rows.map((r) => r.tags)
    );
    for (const names of chunks(tagNames)) {
      await tx
        .insert(schema.contactTag)
        .values(names.map((name) => ({ id: newId("contactTag"), organizationId, name })))
        .onConflictDoNothing({ target: [schema.contactTag.organizationId, schema.contactTag.name] });
    }
    const tagIdByName = new Map<string, string>();
    for (const names of chunks(tagNames)) {
      const found = await tx
        .select({ id: schema.contactTag.id, name: schema.contactTag.name })
        .from(schema.contactTag)
        .where(scoped(schema.contactTag.organizationId, organizationId, inArray(schema.contactTag.name, names)));
      for (const t of found) tagIdByName.set(t.name, t.id);
    }
    const importTagId = tagIdByName.get(tagName);
    if (!importTagId) throw new Error(`importContacts: la etiqueta "${tagName}" no quedó creada`);

    const assignments: { contactId: string; tagId: string }[] = [];
    const now = new Date();

    let processed = 0;
    for (const batch of chunks(validation.rows)) {
      // FOR UPDATE evita pisar una baja recibida durante la carga.
      const existing = await matchingContacts(tx, organizationId, batch.map((r) => r.phone)).for("update");
      const updates: (Change & { id: string })[] = [];
      const byIdentity = new Map(existing.map((c) => [c.waIdentity, c]));

      const toInsert: (ValidRow & { id: string })[] = [];
      for (const row of batch) {
        const current = byIdentity.get(row.phone);
        if (!current) {
          toInsert.push({ ...row, id: newId("contact") });
          continue;
        }
        const patch = changesFor(row, current);
        if ("failure" in patch) {
          failures.push(patch.failure);
          continue;
        }
        const { set } = patch;
        let next: WaConsent = current.waConsent;
        let nextSource: string | null = null;
        if (current.waConsent === "opt_out") {
          if (treatment !== "respect" && row.waConsent !== "opt_out") {
            next = treatment;
            nextSource = treatmentSource;
            if (treatment === "opt_in") reactivated++;
            else toUnknown++;
          } else if (treatment === "respect") {
            const consent = consentOf(row);
            if (consent && consent !== "opt_out") {
              warnings.push({
                line: row.line,
                name: row.name,
                phone: row.phone,
                reason: `Se respetó "No quiere mensajes": el archivo o la declaración decían ${consent}`,
              });
            }
          }
        } else {
          const consent = consentOf(row);
          if (consent && consent !== current.waConsent) {
            next = consent;
            nextSource = sourceOf(row);
          }
        }
        if (next !== current.waConsent && nextSource) {
          set.waConsent = next;
          set.waConsentAt = now;
          set.waConsentSource = nextSource;
          consentEvents.push({
            organizationId,
            contactId: current.id,
            kind: "consent_changed",
            actorUserId: input.actorUserId,
            source: "usuario",
            detail: { from: current.waConsent, to: next, source: nextSource, file },
            occurredAt: now,
          });
        }
        finalConsent.set(current.id, next);
        if (Object.keys(set).length > 0) {
          updates.push({ ...set, id: current.id });
          changed++;
        }
        updated++;
        members.push({ contactId: current.id, row, created: false });
        pushAssignments(assignments, current.id, importTagId, row.tags, tagIdByName, extra?.id ?? null);
      }

      if (updates.length) {
        // Una escritura por lote sobre las filas bloqueadas. Los campos
        // ausentes se conservan, incluida la fecha precisa del consentimiento.
        const c = schema.contact;
        await tx.update(schema.contact).set({
          name: sql`coalesce(p.name, ${c.name})`,
          nameSource: sql`coalesce(p."nameSource", ${c.nameSource})`,
          notes: sql`coalesce(p.notes, ${c.notes})`,
          source: sql`coalesce(p.source, ${c.source})`,
          phone: sql`coalesce(p.phone, ${c.phone})`,
          email: sql`coalesce(p.email, ${c.email})`,
          waConsent: sql`coalesce(p."waConsent", ${c.waConsent})`,
          waConsentAt: sql`coalesce(p."waConsentAt", ${c.waConsentAt})`,
          waConsentSource: sql`coalesce(p."waConsentSource", ${c.waConsentSource})`,
          updatedAt: now,
        }).from(sql`jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) as p(
          id text, name text, "nameSource" text, notes text, source text, phone text, email text,
          "waConsent" text, "waConsentAt" timestamp, "waConsentSource" text)`)
          .where(scoped(c.organizationId, organizationId, sql`${c.id} = p.id`));
      }

      if (toInsert.length > 0) {
        const inserted = await tx
          .insert(schema.contact)
          .values(
            toInsert.map((r) => ({
              id: r.id,
              organizationId,
              channel: "whatsapp" as const,
              waIdentity: r.phone,
              phone: r.phone,
              name: r.name,
              nameSource: r.provisional ? "perfil" as const : "manual" as const,
              notes: r.notes || null,
              source: r.source,
              email: r.email,
              waConsent: (consentOf(r) ?? "desconocido") as WaConsent,
              waConsentSource: sourceOf(r),
              waConsentAt: consentOf(r) ? now : null,
            }))
          )
          // Una carrera con el webhook (el cliente escribió justo ahora) no
          // tumba la importación: esa fila ya existe y se cuenta como tal.
          .onConflictDoNothing({
            target: [schema.contact.organizationId, schema.contact.channel, schema.contact.waIdentity],
          })
          .returning({ id: schema.contact.id, waIdentity: schema.contact.waIdentity });
        const insertedIds = new Set(inserted.map((c) => c.id));
        for (const r of toInsert) {
          if (insertedIds.has(r.id)) {
            createdIds.push(r.id);
            finalConsent.set(r.id, consentOf(r) ?? "desconocido");
            members.push({ contactId: r.id, row: r, created: true });
            pushAssignments(assignments, r.id, importTagId, r.tags, tagIdByName, extra?.id ?? null);
          } else {
            failures.push(rejected(r, "El contacto se creó en paralelo. Vuelve a revisar esta fila"));
          }
        }
      }
      processed += batch.length;
      await input.onProgress?.(processed, createdIds.length);
    }

    for (const batch of chunks(assignments)) {
      await tx
        .insert(schema.contactTagAssignment)
        .values(batch.map((a) => ({ organizationId, ...a })))
        .onConflictDoNothing();
    }
    // La bitácora va en la MISMA transacción: un cambio de consentimiento
    // sin su registro de quién y por qué no debe quedar.
    await logActivities(consentEvents, tx);
    const tag = { id: importTagId, name: tagName };
    // Es parte de la misma transacción que las altas. Si una fila ya existía
    // o aparece en varias cargas, limpiar una base no puede llevársela.
    const batchId = members.length ? newId("contactImportBatch") : undefined;
    if (batchId) {
      await tx.insert(schema.contactImportBatch).values({
        id: batchId, organizationId, fileName: file, memberCount: members.length,
        createdCount: createdIds.length,
      });
      for (const part of chunks(members)) {
        await tx.insert(schema.contactImportMember).values(part.map((member) => ({
          organizationId, batchId, contactId: member.contactId, wasCreated: member.created,
        })));
      }
    }
    // Audiencias necesita contar también los descartes detectados al escribir.
    validation.failures = failures;
    if (input.onMembers) await input.onMembers(tx, members, tag, tallyConsent());
    return { tag, extra, batchId };
  });

  function tallyConsent(): ImportConsentResult {
    const out: ImportConsentResult = { optIn: 0, optOut: 0, unknown: 0, reactivated, toUnknown };
    for (const c of finalConsent.values()) {
      if (c === "opt_in") out.optIn++;
      else if (c === "opt_out") out.optOut++;
      else out.unknown++;
    }
    return out;
  }

  // Leads fuera de la transacción: son opcionales y cada uno es independiente.
  let leadsCreated = 0;
  if (input.createLeads) {
    for (const contactId of createdIds) {
      const lead = await createLeadForContact({
        organizationId,
        contactId,
        source: "dueno",
        actorUserId: input.actorUserId,
      });
      if (!lead) break; // sin etapas abiertas: ninguno más podrá crearse
      leadsCreated++;
    }
  }

  forgetInboxCounts(input.organizationId);
  return {
    totalRows: validation.totalRows,
    created: createdIds.length,
    updated, changed, header: validation.header, batchId: imported.batchId, fileName: file,
    failed: failures.length,
    emptyRows: validation.emptyRows,
    tag: imported.tag,
    extraTag: imported.extra,
    failures,
    warnings,
    leadsCreated,
    consent: tallyConsent(),
  };
}

function pushAssignments(
  out: { contactId: string; tagId: string }[],
  contactId: string,
  importTagId: string,
  rowTags: string[],
  tagIdByName: Map<string, string>,
  extraId: string | null
) {
  const rowIds = rowTags.map((t) => tagIdByName.get(t)!);
  for (const tagId of tagIdsForMember(importTagId, rowIds, extraId)) out.push({ contactId, tagId });
}

/**
 * La etiqueta extra dentro de la transacción. Existente: debe ser de ESTA
 * organización (404 si no). Nueva: mismas reglas que `createTag`; si el nombre
 * ya existe, 409 `duplicate` y no se importa nada.
 */
async function resolveExtraTag(
  tx: Tx,
  organizationId: string,
  extra: ImportExtraTag | null
): Promise<{ id: string; name: string } | null> {
  if (!extra) return null;
  if (extra.kind === "existing") {
    const rows = await tx
      .select({ id: schema.contactTag.id, name: schema.contactTag.name })
      .from(schema.contactTag)
      .where(scoped(schema.contactTag.organizationId, organizationId, eq(schema.contactTag.id, extra.id)))
      .limit(1);
    if (!rows[0]) throw new TagError("not_found", "Etiqueta no encontrada");
    return rows[0];
  }
  const name = normalizeTagName(extra.name);
  if (!name) throw new TagError("invalid", "El nombre de la etiqueta es obligatorio (máx. 60 caracteres)");
  const inserted = await tx
    .insert(schema.contactTag)
    .values({ id: newId("contactTag"), organizationId, name, color: extra.color })
    .onConflictDoNothing({ target: [schema.contactTag.organizationId, schema.contactTag.name] })
    .returning({ id: schema.contactTag.id, name: schema.contactTag.name });
  if (!inserted[0]) throw new TagError("duplicate", `Ya existe una etiqueta llamada "${name}"`);
  return inserted[0];
}

function consentSource(row: ValidRow, fileName: string): string {
  if (row.waConsentSource) return row.waConsentSource;
  return row.waConsent ? `Importado de ${fileName}` : `Importado sin verificar (${fileName})`.slice(0, 200);
}
