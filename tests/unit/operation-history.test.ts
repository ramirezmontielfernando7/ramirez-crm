import { describe, expect, it } from "vitest";
import { batchDate, operationDate } from "@/lib/operation-date";
import { refreshWindow } from "@/lib/message-window";

describe("las operaciones muestran zona y día sin depender del reloj del navegador", () => {
  it("las bases importadas y los cobros sin selector usan UTC", () => {
    const instant = "2026-04-01T05:15:00.000Z";
    expect(batchDate(instant)).toBe(operationDate("UTC")(instant));
    expect(batchDate(instant)).toContain("UTC");
    expect(batchDate("2026-04-01T00:15:00-05:00")).toBe(batchDate(instant));
  });

  it("el mismo instante puede corresponder al día anterior", () => {
    const instant = "2026-04-01T05:15:00.000Z";
    expect(operationDate("America/Mexico_City")(instant)).toContain("31 mar");
    expect(operationDate("America/Cancun")(instant)).toContain("1 abr");
    expect(operationDate("America/Cancun")(null)).toBe("—");
  });
});

describe("la ventana reciente de la bandeja", () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("conserva las páginas antiguas y da prioridad al mensaje corregido", () => {
    const next = [{ id: "c", seen: true }, { id: "b" }, { id: "d" }];
    expect(refreshWindow(rows, next)).toEqual([rows[0], ...next]);
  });
  it("sin solapamiento no inventa continuidad", () => {
    expect(refreshWindow(rows, [{ id: "z" }])).toEqual([{ id: "z" }]);
    expect(refreshWindow(rows, [])).toEqual([]);
  });
});
