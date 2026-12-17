export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 20_000;
export const IMPORT_MAX_NOTES = 4_000;

/** Contactos → Importar. Las consultas frecuentes no devuelven datos personales. */
export type ImportStatus = "queued" | "contacts" | "tags" | "pipeline" | "retry" | "done" | "failed";

export type ImportCounts = {
  total: number;
  processed: number;
  /** null si no se solicitó Pipeline; al principio se reserva una tarea por contacto. */
  pipelineTotal: number | null;
  pipelineProcessed: number;
  omitted: number;
  created: number;
  updated: number;
};

export type ImportProgress = {
  id: string;
  status: ImportStatus;
  counts: ImportCounts;
};

export function isImportActive(job: ImportProgress): boolean {
  return job.status !== "done" && job.status !== "failed";
}

/** El porcentaje cuenta trabajo hecho, no tiempo. El 100 % exige commit. */
export function importPercent(job: ImportProgress): number {
  if (job.status === "done") return 100;
  const { processed, total, pipelineTotal, pipelineProcessed } = job.counts;
  const ratio = (processed + pipelineProcessed) / Math.max(1, total + (pipelineTotal ?? 0));
  return Math.min(99, Math.floor(ratio * 100));
}

export const CONTACT_IMPORT_STARTED = "dashfort:import-started";
export const CONTACT_IMPORT_FINISHED = "dashfort:import-finished";
