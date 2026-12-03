import { describe, expect, it } from "vitest";
import { parseFields, parseFormPhone, splitFormToken, validateSubmission, type FormField } from "@/lib/forms";

describe("053 — reglas puras de los formularios web", () => {
  it("el token lleva la organización y azar; lo demás se rechaza", () => {
    expect(splitFormToken("org_abcdefghij12~0123456789abcdef0123456789abcd")).toEqual({
      organizationId: "org_abcdefghij12",
      random: "0123456789abcdef0123456789abcd",
    });
    expect(splitFormToken("nada")).toBeNull();
    expect(splitFormToken("org_abc~xyz")).toBeNull();
    expect(splitFormToken("../../etc~0123456789abcdef0123456789abcd")).toBeNull();
  });

  it("el WhatsApp: 10 dígitos es México; con lada se respeta; basura se rechaza", () => {
    expect(parseFormPhone("998 353 6313")).toBe("529983536313");
    expect(parseFormPhone("(998) 353-6313")).toBe("529983536313");
    expect(parseFormPhone("+52 1 998 353 6313")).toBe("529983536313");
    expect(parseFormPhone("+1 415 555 0132")).toBe("14155550132");
    expect(parseFormPhone("123")).toBeNull();
    expect(parseFormPhone("hola")).toBeNull();
    expect(parseFormPhone("")).toBeNull();
  });

  it("las preguntas: lista con 2+ opciones, claves únicas y sin las reservadas", () => {
    const ok = parseFields([
      { key: "p1", label: "¿Qué necesitas?", type: "select", required: true, options: ["Cotización", "Informes", "Cotización"] },
      { key: "p2", label: "Correo", type: "email", required: false },
    ]);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.fields[0]?.options).toEqual(["Cotización", "Informes"]);
    expect(parseFields([{ key: "p1", label: "x", type: "select", required: false, options: ["a"] }]).ok).toBe(false);
    expect(parseFields([{ key: "name", label: "x", type: "text", required: false }]).ok).toBe(false);
    expect(parseFields([{ key: "p1", label: "a", type: "text" }, { key: "p1", label: "b", type: "text" }]).ok).toBe(false);
    expect(parseFields([{ key: "p1", label: "", type: "text" }]).ok).toBe(false);
    expect(parseFields(Array.from({ length: 13 }, (_, i) => ({ key: `p${i}`, label: "x", type: "text" }))).ok).toBe(false);
    expect(parseFields("no es lista").ok).toBe(false);
  });

  const fields: FormField[] = [
    { key: "p1", label: "Servicio", type: "select", required: true, options: ["A", "B"] },
    { key: "p2", label: "Correo", type: "email", required: false },
  ];

  it("un envío válido separa lo fijo de lo extra; la casilla solo cuenta si el formulario la tiene", () => {
    const r = validateSubmission(fields, { name: " Ana ", phone: "9983536313", p1: "A", p2: "ana@x.com", consent: true }, { hasConsent: true });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.answers).toEqual({ name: "Ana", phone: "529983536313", consent: true, extras: { p1: "A", p2: "ana@x.com" } });
    }
    const sin = validateSubmission(fields, { name: "Ana", phone: "9983536313", p1: "A", consent: true }, { hasConsent: false });
    expect(sin.ok && sin.answers.consent).toBe(false);
  });

  it("los errores salen por campo y en español", () => {
    const r = validateSubmission(fields, { name: "", phone: "12", p1: "Z", p2: "no-correo" }, { hasConsent: false });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.errors).sort()).toEqual(["name", "p1", "p2", "phone"]);
      expect(r.errors.name).toMatch(/nombre/i);
    }
    const falta = validateSubmission(fields, { name: "Ana", phone: "9983536313" }, { hasConsent: false });
    expect(falta.ok).toBe(false);
    if (!falta.ok) expect(falta.errors.p1).toBeTruthy();
  });
});
