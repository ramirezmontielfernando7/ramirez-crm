import { describe, expect, it } from "vitest";
import { clarityProjectId, claritySnippet } from "@/lib/clarity";
import { enforcedCsp } from "@/lib/security/headers";

describe("Microsoft Clarity (conector opcional)", () => {
  it("apagado sin CLARITY_PROJECT_ID o con un valor que no es un ID", () => {
    expect(clarityProjectId({})).toBeNull();
    expect(clarityProjectId({ CLARITY_PROJECT_ID: "" })).toBeNull();
    expect(clarityProjectId({ CLARITY_PROJECT_ID: "REEMPLAZA_ID" })).toBeNull();
    expect(clarityProjectId({ CLARITY_PROJECT_ID: 'x");alert(1);("' })).toBeNull();
  });
  it("encendido con un ID válido", () => {
    expect(clarityProjectId({ CLARITY_PROJECT_ID: " Abc123xyz9 " })).toBe("abc123xyz9");
    expect(claritySnippet("abc123xyz9")).toContain('"abc123xyz9"');
    expect(() => claritySnippet('a"b')).toThrow();
  });
  it("la CSP deja cargar y reportar a Clarity", () => {
    const csp = enforcedCsp(false).value;
    expect(csp).toMatch(/script-src [^;]*https:\/\/\*\.clarity\.ms/);
    expect(csp).toMatch(/connect-src [^;]*https:\/\/\*\.clarity\.ms/);
  });
});
