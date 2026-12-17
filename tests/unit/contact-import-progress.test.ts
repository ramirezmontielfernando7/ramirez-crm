import { describe, expect, it } from "vitest";
import { importPercent, isImportActive, type ImportProgress } from "@/lib/contact-import";

describe("avance de la importación", () => {
  const job: ImportProgress = {
    id: "test", status: "contacts",
    counts: { total: 1000, processed: 500, omitted: 1, created: 0, updated: 0, pipelineTotal: 1000, pipelineProcessed: 0 },
  };
  it("mide los dos lotes de trabajo, no un temporizador", () => {
    expect(importPercent(job)).toBe(25);
    expect(importPercent({ ...job, counts: { ...job.counts, pipelineTotal: null } })).toBe(50);
    const counts = { ...job.counts, processed: 1000, pipelineTotal: 500, pipelineProcessed: 200 };
    expect(importPercent({ ...job, counts, status: "pipeline" })).toBe(80);
  });
  it("no muestra 100 % hasta confirmar los cambios", () => {
    const counts = { ...job.counts, processed: 1000, pipelineProcessed: 1000 };
    expect(importPercent({ ...job, counts })).toBe(99);
    expect(importPercent({ ...job, counts, status: "done" })).toBe(100);
    expect(isImportActive({ ...job, status: "done" })).toBe(false);
    expect(isImportActive({ ...job, status: "failed" })).toBe(false);
    expect(isImportActive({ ...job, status: "retry" })).toBe(true);
  });
});
