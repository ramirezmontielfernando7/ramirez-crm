import { describe, expect, it } from "vitest";
import { digitsOnly, matchesQuery, normalizeText, phoneSearchDigits } from "@/lib/search";

describe("normalizeText", () => {
  it("baja a minúsculas y quita acentos", () => {
    expect(normalizeText("José Ñuñez")).toBe("jose nunez");
    expect(normalizeText("SESIÓN AGENDADA")).toBe("sesion agendada");
  });
});

describe("digitsOnly", () => {
  it("deja solo dígitos", () => {
    expect(digitsOnly("+52 462 134 9768")).toBe("524621349768");
    expect(digitsOnly("(477) 605-3008")).toBe("4776053008");
  });
});

describe("matchesQuery (bug reportado en producción)", () => {
  // La Bandeja pasa SOLO el nombre: incluir el último mensaje hacía que
  // buscar el nombre del dueño devolviera media bandeja (el agente lo escribe
  // en sus propios mensajes).
  const kevin = {
    text: ["Kevin Belier Sesión 🐏"],
    phone: "524621349768",
  };

  it("consulta vacía → no filtra", () => {
    expect(matchesQuery("", kevin)).toBe(true);
    expect(matchesQuery("   ", kevin)).toBe(true);
  });

  it("nombre parcial, sin importar mayúsculas", () => {
    expect(matchesQuery("Kevin", kevin)).toBe(true);
    expect(matchesQuery("kevin", kevin)).toBe(true);
    expect(matchesQuery("belier", kevin)).toBe(true);
  });

  it("encuentra por acentos ausentes en la consulta", () => {
    expect(matchesQuery("sesion", kevin)).toBe(true);
    expect(matchesQuery("Sesión", kevin)).toBe(true);
  });

  it("teléfono tal como se ve en pantalla, con formato", () => {
    expect(matchesQuery("+52 462 134 9768", kevin)).toBe(true);
    expect(matchesQuery("462 134", kevin)).toBe(true);
    expect(matchesQuery("462-134-9768", kevin)).toBe(true);
    expect(matchesQuery("4621349768", kevin)).toBe(true);
  });

  it("no empareja con quien no es", () => {
    expect(matchesQuery("Diego", kevin)).toBe(false);
    expect(matchesQuery("5559999999", kevin)).toBe(false);
  });

  it("no mira campos que no se le pasan (el mensaje ya no cuenta)", () => {
    const leonardo = { text: ["Leonardo García"], phone: "528999129209" };
    // Su último mensaje nombra a Kevin, pero el preview ya no viaja aquí.
    expect(matchesQuery("Kevin", leonardo)).toBe(false);
  });

  it("uno o dos dígitos sueltos no barren el directorio", () => {
    expect(matchesQuery("5", kevin)).toBe(false);
    expect(matchesQuery("52", kevin)).toBe(false);
  });

  it("contacto BSUID sin teléfono no revienta", () => {
    expect(matchesQuery("462134", { text: ["Anónimo"], phone: null })).toBe(false);
    expect(matchesQuery("anon", { text: ["Anónimo"], phone: null })).toBe(true);
  });

  it("ignora nulos en los campos de texto", () => {
    expect(matchesQuery("hola", { text: [null, undefined, "Hola mundo"] })).toBe(true);
  });
});

describe("phoneSearchDigits (V-INB-06 / V-CON-02)", () => {
  const conUno = { text: ["Ana"], phone: "5219981234567" };
  const sinUno = { text: ["Ana"], phone: "529981234567" };

  it("un número completo se compara por sus 10 dígitos nacionales", () => {
    expect(phoneSearchDigits("+52 1 998 123 4567")).toBe("9981234567");
    expect(phoneSearchDigits("+52 998-123-4567")).toBe("9981234567");
    expect(phoneSearchDigits("(998) 123 4567")).toBe("9981234567");
  });

  it("los equivalentes encuentran la ficha con y sin el 1 histórico", () => {
    for (const q of ["+52 998 123 4567", "+52 1 998 123 4567", "9981234567", "529981234567", "5219981234567"]) {
      expect(matchesQuery(q, conUno)).toBe(true);
      expect(matchesQuery(q, sinUno)).toBe(true);
    }
  });

  it("los fragmentos se siguen buscando tal cual", () => {
    expect(phoneSearchDigits("123 45")).toBe("12345");
    expect(matchesQuery("1234", sinUno)).toBe(true);
    expect(matchesQuery("Juan 5512345678", sinUno)).toBe(false);
  });
});
