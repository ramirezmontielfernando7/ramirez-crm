import { and, desc, eq, gt, lte, notInArray, or, sql } from "drizzle-orm";
import { can } from "@/lib/auth/permissions";
import type { ImportCounts, ImportProgress } from "@/lib/contact-import";
import { getDb, getSystemDb, schema, withTenant } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import type { ConsentAnswer, OptOutTreatment } from "@/lib/import-consent";
import { logger } from "@/lib/log";
import { runWithOrganization } from "@/lib/request-context";
import { openFromStorage, sealForStorage } from "@/server/credentials";
import { forgetInboxCounts } from "@/server/inbox/counts-memo";
import { createImportLeads } from "@/server/inbox/lead-activity";
import { beginTask, isShuttingDown, onShutdown } from "@/server/shutdown";
import { importValidated, type ImportSummary } from "./import";
import { ImportError, validateImport } from "./validate";

/**
 * Cola durable sobre Postgres, sin depender de la vida de la pestaña ni de
 * una promesa en memoria. Solo el avance se publica por separado. El resumen,
 * los contactos y el Pipeline se confirman juntos o se revierten juntos.
 */
type Owner = { organizationId: string; actorUserId: string };
type Input = {
  fileName: string;
  text: string;
  tagName: string | null;
  createLeads: boolean;
  consentAnswer: ConsentAnswer;
  optOutTreatment: OptOutTreatment;
};
type Job = typeof schema.contactImportJob.$inferSelect;
type Identity = Owner & { id: string };
type Envelope = { kind: "input"; value: Input } | { kind: "summary"; value: ImportSummary };
const j = schema.contactImportJob;
const progress = { id: j.id, status: j.status, counts: j.counts };
const log = logger("contact-import");
const MAX_ATTEMPTS = 3;
const LEASE_MS = 120_000;
const RETENTION_MS = 24 * 60 * 60_000;
const active = () => notInArray(j.status, ["done", "failed"]);

function seal({ id, organizationId, actorUserId }: Identity, data: Envelope) {
  return sealForStorage(JSON.stringify({ id, organizationId, actorUserId, ...data }));
}

function open(row: Identity & Pick<Job, "payload">): Envelope | null {
  if (!row.payload) return null;
  const { cipher, iv, tag, keyVersion } = row.payload;
  const opened = openFromStorage(cipher, iv, tag, keyVersion);
  if (!opened.ok) return null;
  const data = JSON.parse(opened.value) as Identity & Envelope;
  if (data.id !== row.id || data.organizationId !== row.organizationId || data.actorUserId !== row.actorUserId) return null;
  return data;
}

function initialCounts(total: number, omitted: number, pipeline: boolean): ImportCounts {
  return {
    total, omitted, processed: 0, pipelineTotal: pipeline ? total : null,
    pipelineProcessed: 0, created: 0, updated: 0,
  };
}

/** Un envío repetido recupera el mismo trabajo. Dos distintos no corren a la vez para la misma persona. */
export async function enqueueContactImport(owner: Owner, requestId: string, input: Input): Promise<ImportProgress | null> {
  const validation = validateImport(input.text);
  if (!validation.rows.length) throw new ImportError("empty", "No hay contactos válidos para importar");
  const id = newId("contactImportJob");
  const createdAt = new Date();
  const [inserted] = await getDb()
    .insert(j)
    .values({
      ...owner, id, requestId, createdAt, availableAt: createdAt,
      counts: initialCounts(validation.rows.length, validation.failures.length, input.createLeads),
      payload: seal({ ...owner, id }, { kind: "input", value: input }),
      expiresAt: new Date(createdAt.getTime() + RETENTION_MS),
    })
    .onConflictDoNothing()
    .returning(progress);
  if (inserted) return inserted;
  const [existing] = await getDb().select(progress).from(j)
    .where(scoped(j.organizationId, owner.organizationId, eq(j.actorUserId, owner.actorUserId), eq(j.requestId, requestId)));
  return existing ?? null;
}

export async function latestContactImport(owner: Owner): Promise<ImportProgress | null> {
  const [latest] = await getDb().select(progress).from(j)
    .where(scoped(j.organizationId, owner.organizationId, eq(j.actorUserId, owner.actorUserId), gt(j.expiresAt, new Date())))
    .orderBy(desc(active()), desc(j.createdAt)).limit(1);
  return latest ?? null;
}

/** Ni la lista ni el sondeo leen el CSV o las incidencias; solo este pedido explícito. */
export async function contactImportResult(owner: Owner, id: string): Promise<ImportSummary | null> {
  const [row] = await getDb().select({ payload: j.payload }).from(j)
    .where(scoped(j.organizationId, owner.organizationId, eq(j.actorUserId, owner.actorUserId),
      eq(j.id, id), eq(j.status, "done"), gt(j.expiresAt, new Date())));
  const result = row && open({ ...owner, id, payload: row.payload });
  return result?.kind === "summary" ? result.value : null;
}

class NoAccess extends Error {}
class LostLease extends Error {}

/** Rol y estado ACTUALES, no los que tenía la persona al subir el archivo. */
async function checkPermission(job: Job, input: Input) {
  const [member] = await getDb().select({ role: schema.member.role }).from(schema.member)
    .innerJoin(schema.organization, eq(schema.organization.id, schema.member.organizationId))
    .where(scoped(schema.member.organizationId, job.organizationId, eq(schema.member.userId, job.actorUserId),
      eq(schema.organization.status, "active"))).limit(1);
  if (!member || !can(member, "contacts.import") ||
      (input.optOutTreatment !== "respect" && !can(member, "contacts.consent_override"))) {
    throw new NoAccess();
  }
}

async function processJob(organizationId: string, id: string, now: Date) {
  const db = getDb();
  const [job] = await db.update(j).set({
    status: "contacts", availableAt: new Date(now.getTime() + LEASE_MS), attempt: sql`${j.attempt} + 1`,
  }).where(scoped(j.organizationId, organizationId, eq(j.id, id), active(), lte(j.availableAt, now))).returning();
  if (!job) return;

  // El intento es un cerrojo: un proceso viejo que despierte tarde nunca
  // puede confirmar su transacción una vez que otro retomó el trabajo.
  const owned = scoped(j.organizationId, organizationId, eq(j.id, id), active(), eq(j.attempt, job.attempt));
  const { total, omitted, pipelineTotal } = job.counts;
  const counts = initialCounts(total, omitted, pipelineTotal !== null);
  const notices: (() => void)[] = [];
  try {
    if (job.attempt > MAX_ATTEMPTS) throw new NoAccess();
    const data = open(job);
    if (data?.kind !== "input") throw new NoAccess();
    const input = data.value;
    await checkPermission(job, input);
    const validation = validateImport(input.text);
    const publish = async (status: "contacts" | "tags" | "pipeline") => {
      // No solicitar una segunda conexión si el operador limitó el pool a una.
      if (Number(process.env.DB_POOL_MAX) === 1) return;
      // Este contexto tiene el MISMO tenant pero no hereda la transacción
      // exterior; los contadores se ven mientras los contactos siguen aislados.
      await runWithOrganization(organizationId, async () => {
        const [alive] = await getDb().update(j)
          .set({ status, counts, availableAt: new Date(Date.now() + LEASE_MS) })
          .where(owned).returning({ id: j.id });
        if (!alive) throw new LostLease();
      });
    };

    await withTenant(organizationId, async (tx) => {
      const actorUserId = job.actorUserId;
      const newContacts: string[] = [];
      const summary = await importValidated({
        organizationId, actorUserId, fileName: input.fileName, tagName: input.tagName, validation,
        consentAnswer: input.consentAnswer, optOutTreatment: input.optOutTreatment,
        onProgress: async (n, created) => {
          counts.processed = n;
          if (n === total && input.createLeads) counts.pipelineTotal = created;
          await publish(n === total ? "tags" : "contacts");
        },
        onMembers: async (_, members) => {
          if (input.createLeads) for (const m of members) if (m.created) newContacts.push(m.contactId);
        },
      });
      if (newContacts.length) {
        await publish("pipeline");
        summary.leadsCreated = await createImportLeads({
          organizationId, actorUserId, contactIds: newContacts,
          afterCommit: (notify) => notices.push(notify),
          onBatch: async (n) => { counts.pipelineProcessed = n; await publish("pipeline"); },
        });
      }
      await checkPermission(job, input);
      counts.created = summary.created;
      counts.updated = summary.updated;
      counts.omitted = summary.failed;
      const [finished] = await tx.update(j).set({
        status: "done", counts,
        payload: seal(job, { kind: "summary", value: summary }),
        expiresAt: new Date(Date.now() + RETENTION_MS),
      }).where(owned).returning({ id: j.id });
      if (!finished) throw new LostLease();
    });
  } catch (err) {
    if (err instanceof LostLease) return;
    const failed = job.attempt >= MAX_ATTEMPTS || err instanceof NoAccess || err instanceof ImportError;
    // Nunca registrar el SQL, el texto de las filas ni el nombre del archivo.
    log.warn("importación no confirmada", { id, intento: job.attempt, definitivo: failed });
    await db.update(j).set({
      status: failed ? "failed" : "retry",
      counts: initialCounts(total, omitted, pipelineTotal !== null),
      ...(failed ? { payload: null } : {}),
      availableAt: new Date(Date.now() + job.attempt * 10_000),
    }).where(owned);
    return;
  }
  forgetInboxCounts(organizationId);
  for (const notify of notices) notify();
}

/** Solo IDs globales, como en los otros trabajadores. Cada acción de datos usa el rol de la app y RLS. */
export async function contactImportTick(now = new Date()) {
  const due = await getSystemDb()
    .select({ id: schema.contactImportJob.id, organizationId: schema.contactImportJob.organizationId })
    .from(schema.contactImportJob)
    .where(or(lte(j.expiresAt, now), and(active(), lte(j.availableAt, now))))
    .orderBy(j.availableAt).limit(20);
  for (const { id, organizationId } of due) {
    if (isShuttingDown()) break;
    await runWithOrganization(organizationId, async () => {
      const expired = await getDb().delete(j)
        .where(scoped(j.organizationId, organizationId, eq(j.id, id), lte(j.expiresAt, now)))
        .returning({ id: j.id });
      if (!expired.length) await processJob(organizationId, id, new Date());
    });
  }
}

const worker = globalThis as typeof globalThis & {
  __contactImportTimer?: NodeJS.Timeout;
  __contactImportBusy?: boolean;
};

export async function runContactImportWorker() {
  if (worker.__contactImportBusy || isShuttingDown()) return;
  worker.__contactImportBusy = true;
  const task = beginTask("contacts:import");
  try {
    await contactImportTick();
  } catch {
    log.warn("no se pudo revisar la cola de contactos; se reintentará");
  } finally {
    worker.__contactImportBusy = false;
    task.end();
  }
}

export function startContactImportWorker() {
  if (worker.__contactImportTimer) return;
  worker.__contactImportTimer = setInterval(() => void runContactImportWorker(), 10_000);
  worker.__contactImportTimer.unref();
  onShutdown("importación de contactos", { stop: () => clearInterval(worker.__contactImportTimer) });
  void runContactImportWorker();
}
