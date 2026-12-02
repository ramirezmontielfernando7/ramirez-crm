import { describe, expect, it } from "vitest";
import { buildWindows, messageLine, windowIsFull, WINDOW_MESSAGES, type IndexMessage } from "@/lib/chat-search";

const at = (n: number) => new Date(2026, 11, 1, 10, n);
const msg = (n: number, text: string | null, extra: Partial<IndexMessage> = {}): IndexMessage => ({
  createdAt: at(n),
  direction: "in",
  text,
  transcript: null,
  ...extra,
});

describe("chat-search (reglas puras)", () => {
  it("etiqueta quién habla y marca las notas de voz", () => {
    expect(messageLine(msg(0, "Hola"))).toBe("Cliente: Hola");
    expect(messageLine(msg(0, "Va", { direction: "out" }))).toBe("Equipo: Va");
    expect(messageLine(msg(0, null, { transcript: "necesito factura" }))).toBe("Cliente: (nota de voz) necesito factura");
  });

  it("salta mensajes sin texto ni transcripción", () => {
    expect(messageLine(msg(0, null))).toBeNull();
    expect(messageLine(msg(0, "   "))).toBeNull();
    expect(buildWindows([msg(0, null), msg(1, "  ")])).toEqual([]);
  });

  it("parte en ventanas de hasta 12 mensajes y conserva primer y último momento", () => {
    const all = Array.from({ length: 30 }, (_, i) => msg(i, `mensaje ${i}`));
    const w = buildWindows(all);
    expect(w.map((x) => x.messageCount)).toEqual([WINDOW_MESSAGES, WINDOW_MESSAGES, 6]);
    expect(w[0]!.firstAt).toEqual(at(0));
    expect(w[0]!.lastAt).toEqual(at(11));
    expect(windowIsFull(w[0]!)).toBe(true);
    expect(windowIsFull(w[2]!)).toBe(false);
  });

  it("una ventana nunca pasa del tope de caracteres", () => {
    const long = "x".repeat(550);
    const w = buildWindows(Array.from({ length: 10 }, (_, i) => msg(i, long)));
    for (const x of w) expect(x.content.length).toBeLessThanOrEqual(1800);
    expect(w.reduce((n, x) => n + x.messageCount, 0)).toBe(10);
  });

  it("es determinista: reconstruir con los mismos mensajes da lo mismo", () => {
    const all = Array.from({ length: 15 }, (_, i) => msg(i, `m${i}`));
    expect(buildWindows(all)).toEqual(buildWindows(all));
  });
});
