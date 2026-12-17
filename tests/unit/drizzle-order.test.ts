import { readdirSync } from "node:fs";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { expect, it } from "vitest";
import { entries } from "../../drizzle/meta/_journal.json";

it("registra cada SQL una vez y mantiene el orden efectivo de Drizzle", () => {
  const files = readdirSync("drizzle").filter((file) => file.endsWith(".sql")).sort();
  expect(entries.map(({ tag }) => tag + ".sql")).toEqual(files);
  const migrations = readMigrationFiles({ migrationsFolder: "drizzle" });
  expect(migrations).toHaveLength(entries.length);
  entries.forEach(({ idx, tag, when }, i) => {
    expect(migrations[i]?.folderMillis).toBe(when);
    expect(when).toBeGreaterThan(entries[i - 1]?.when ?? 0);
    expect(idx).toBeGreaterThan(entries[i - 1]?.idx ?? -1);
    // Respetar los huecos históricos (archivo 0054 e índice 62).
    if (idx >= 63) {
      expect(tag.startsWith(String(idx).padStart(4, "0") + "_")).toBe(true);
      if (idx > 63) expect(idx).toBe(entries[i - 1]!.idx + 1);
    }
  });
});

it("conserva los hitos de actualización y aplica SPEI después de Coexistencia", () => {
  expect(entries.filter(({ idx }) => idx >= 89 && idx <= 94).map(({ tag, when }) => [tag, when])).toEqual([
    ["0089_oportunidad_en_la_ficha", 1796169600000],
    ["0090_importacion_contactos", 1797465600000],
    ["0091_gestion_masiva_contactos", 1797638400000],
    ["0092_origen_coexistencia", 1797724800000],
    ["0093_spei", 1797811200000],
    ["0094_pagos_stripe_verificados", 1797897600000],
  ]);
});
