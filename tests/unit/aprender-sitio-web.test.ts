import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCacheForTests } from "@/lib/env";
import { htmlToText, sameSiteLinks, websiteSystemPrompt, WEBSITE_MARKER } from "@/lib/learning";
import { parseSiteUrl, readSite } from "@/server/learning/website";

/**
 * 050 PR B — «Aprender de mi sitio web»: solo el texto visible, nunca otro
 * dominio, y la salida a Internet no llega a direcciones internas (SSRF).
 */

function baseEnv() {
  vi.stubEnv("APP_BASE_URL", "http://localhost:3000");
  vi.stubEnv("DATABASE_URL", "postgresql://x:y@localhost:5432/z");
  vi.stubEnv("BETTER_AUTH_SECRET", "secreto-de-prueba-123456");
  vi.stubEnv("ENCRYPTION_KEY", Buffer.alloc(32, 1).toString("base64"));
  vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", "tok-de-prueba");
  vi.stubEnv("WA_MOCK_ENABLED", "false");
}
beforeEach(() => {
  baseEnv();
  resetEnvCacheForTests();
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCacheForTests();
});

describe("el texto de una página", () => {
  it("quita scripts, estilos y etiquetas, y decodifica acentos", () => {
    const html = `<html><head><style>.a{}</style><script>alert("x")</script></head><body>
      <h1>Pasteles&nbsp;Luna</h1><p>Env&iacute;os &amp; m&aacute;s</p><!-- oculto --><p>&#191;Hola?</p></body></html>`;
    const t = htmlToText(html);
    expect(t).toContain("Pasteles Luna");
    expect(t).toContain("Envíos & más");
    expect(t).toContain("¿Hola?");
    expect(t).not.toMatch(/alert|oculto|\.a\{\}/);
  });
});

describe("enlaces del mismo sitio", () => {
  it("solo el mismo host, sin repetir, sin archivos ni la propia página", () => {
    const base = new URL("https://pasteles.mx/");
    const html = `<a href="/envios">a</a><a href="https://pasteles.mx/envios#x">b</a><a href="https://otro.com/precios">c</a>
      <a href="/menu.pdf">d</a><a href="mailto:a@b.c">e</a><a href="/">f</a><a href="contacto">g</a>`;
    expect(sameSiteLinks(html, base).map((u) => u.toString())).toEqual(["https://pasteles.mx/envios", "https://pasteles.mx/contacto"]);
  });
});

describe("la dirección que escribe el dueño", () => {
  it("acepta «misitio.com» y le pone https", () => {
    expect(parseSiteUrl("misitio.com")?.toString()).toBe("https://misitio.com/");
    expect(parseSiteUrl(" https://misitio.com/servicios#top ")?.toString()).toBe("https://misitio.com/servicios");
  });

  it("rechaza lo que no es una página web", () => {
    for (const bad of ["", "ftp://misitio.com", "javascript:alert(1)", "https://user:pw@misitio.com", "intranet", "file:///etc/passwd"]) {
      expect(parseSiteUrl(bad), bad).toBeNull();
    }
  });

  it("sin mocks, localhost no es un sitio válido", () => {
    expect(parseSiteUrl("http://localhost:3000")).toBeNull();
  });
});

describe("SSRF: nunca a direcciones internas", () => {
  it.each(["http://127.0.0.1/", "http://10.0.0.5/", "http://169.254.169.254/latest/meta-data/", "http://[::1]/", "http://192.168.1.1/"])(
    "%s se rechaza antes de conectar",
    async (url) => {
      await expect(readSite(new URL(url))).rejects.toThrow(/no permitida/);
    }
  );

  it("un puerto que no es 80/443 se rechaza", async () => {
    await expect(readSite(new URL("https://8.8.8.8:5432/"))).rejects.toThrow(/puerto/);
  });
});

describe("el prompt", () => {
  it("lleva la marca y la cuarentena con el nonce", () => {
    const p = websiteSystemPrompt("abc123");
    expect(p).toContain(WEBSITE_MARKER);
    expect(p).toContain("<<PAGINA pN · abc123>>");
  });
});
