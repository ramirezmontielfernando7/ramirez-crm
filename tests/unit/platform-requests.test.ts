import { describe, expect, it } from "vitest";
import { KIND_LABEL, REQUEST_KINDS, REQUEST_STATUSES, STATUS_LABEL, resolvedAtFor } from "@/lib/platform-requests";

describe("053 — solicitudes de la plataforma", () => {
  it("cada tipo y cada estado tiene nombre en español", () => {
    for (const k of REQUEST_KINDS) expect(KIND_LABEL[k]).toBeTruthy();
    for (const s of REQUEST_STATUSES) expect(STATUS_LABEL[s]).toBeTruthy();
  });
  it("resolver pone fecha y reabrir la limpia", () => {
    const now = new Date("2026-12-03T10:00:00Z");
    expect(resolvedAtFor("resolved", now)).toEqual(now);
    expect(resolvedAtFor("in_progress", now)).toBeNull();
    expect(resolvedAtFor("new", now)).toBeNull();
  });
});
