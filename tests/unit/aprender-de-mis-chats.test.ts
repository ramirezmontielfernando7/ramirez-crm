import { describe, expect, it } from "vitest";
import {
  foldText,
  hasPersonalData,
  isPriceTopic,
  learningBatchSchema,
  mergeLearned,
  mergeStyles,
  styleBlock,
  STYLE_TITLE,
  textSimilar,
  type LearnedItem,
} from "@/lib/learning";
import { teaches } from "@/server/learning";

/** 050 — Reglas de «Aprender de mis chats». */

describe("qué espera la confirmación del dueño", () => {
  it("precios, promociones y descuentos", () => {
    for (const t of ["¿Cuánto cuesta?", "El precio es 499", "Son $350", "Tenemos promo 2x1", "10% de descuento", "a 6 meses sin intereses"]) {
      expect(isPriceTopic(t), t).toBe(true);
    }
  });
  it("lo demás no", () => {
    for (const t of ["¿A qué hora abren?", "Sí hacemos envíos a todo México", "Estamos en Av. Tulum"]) {
      expect(isPriceTopic(t), t).toBe(false);
    }
  });
});

describe("nunca se aprenden datos personales", () => {
  it("fichas del enmascarado, teléfonos y correos", () => {
    expect(hasPersonalData("Hola [CONTACTO 1]")).toBe(true);
    expect(hasPersonalData("Llámame al 9981234567")).toBe(true);
    expect(hasPersonalData("escribe a ana@negocio.mx")).toBe(true);
    expect(hasPersonalData("Abrimos de 9 a 6")).toBe(false);
  });
});

describe("juntar lo que significa lo mismo", () => {
  const items: LearnedItem[] = [
    { kind: "faq", question: "¿Hacen envíos a Mérida?", answer: "Sí", count: 1 },
    { kind: "faq", question: "hacen envios a merida", answer: "Sí, enviamos por paquetería en 2 días", count: 1 },
    { kind: "faq", question: "¿A qué hora abren?", answer: "De 9 a 6", count: 1 },
  ];
  it("suma veces, se queda con la respuesta más completa y ordena por frecuencia", () => {
    const out = mergeLearned(items, (a, b) => textSimilar(items[a]!.question, items[b]!.question));
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ count: 2, answer: "Sí, enviamos por paquetería en 2 días" });
  });
  it("una objeción no se mezcla con una pregunta", () => {
    const mixed: LearnedItem[] = [items[0]!, { ...items[0]!, kind: "objection" }];
    expect(mergeLearned(mixed, () => true)).toHaveLength(2);
  });
  it("texto: sin acentos ni signos", () => {
    expect(foldText("¿Cuánto CUESTA?")).toBe("cuanto cuesta");
  });
});

describe("estilo", () => {
  it("gana lo que más se repite y el bloque empieza con su título", () => {
    const s = mergeStyles([
      { trato: "tu", emojis: "pocos", saludo: "¡Hola!", despedida: "", notas: "" },
      { trato: "tu", emojis: "muchos", saludo: "", despedida: "Saludos", notas: "" },
      { trato: "usted", emojis: "pocos", saludo: "", despedida: "", notas: "" },
    ])!;
    expect(s).toMatchObject({ trato: "tu", emojis: "pocos", saludo: "¡Hola!", despedida: "Saludos" });
    const block = styleBlock(s);
    expect(block.startsWith(STYLE_TITLE)).toBe(true);
    expect(block).toContain("de tú, con pocos emojis");
  });
  it("sin lotes no hay estilo", () => {
    expect(mergeStyles([])).toBeNull();
  });
});

describe("la salida del modelo nunca rompe el lote", () => {
  it("campos raros se descartan o caen a un valor por defecto", () => {
    const r = learningBatchSchema.parse({ preguntas: "no", estilo: { trato: "vos", emojis: 3 } });
    expect(r.preguntas).toEqual([]);
    expect(r.objeciones).toEqual([]);
    expect(r.estilo).toMatchObject({ trato: "mixto", emojis: "pocos" });
  });
});

describe("qué chat enseña", () => {
  const cliente = { direction: "in" as const, type: "text", text: "Hola, ¿hacen envíos a Mérida?", origin: "operator" as const, aiGenerated: false };
  it("uno donde una PERSONA del negocio contestó", () => {
    expect(teaches([cliente, { direction: "out", type: "text", text: "Sí, por paquetería", origin: "operator", aiGenerated: false }])).toBe(true);
  });
  it("no uno que solo contestó la IA o una plantilla", () => {
    expect(teaches([cliente, { direction: "out", type: "text", text: "Sí, por paquetería", origin: "ai", aiGenerated: true }])).toBe(false);
    expect(teaches([cliente, { direction: "out", type: "text", text: "Hola, gracias", origin: "template", aiGenerated: false }])).toBe(false);
  });
});
