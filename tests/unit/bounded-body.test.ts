import { afterEach, expect, it, vi } from "vitest";
import { boundedJson, boundedText } from "@/lib/bounded-body";
import { browserOAuth, preflight } from "@/server/ai-connector/browser-oauth";

afterEach(() => vi.unstubAllEnvs());

function payload(length?: string) {
  const bytes = new TextEncoder().encode('"á"');
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 2));
      controller.enqueue(bytes.subarray(2));
      controller.close();
    },
  });
  return new Request("http://localhost", {
    method: "POST", body, duplex: "half",
    headers: length ? { "content-length": length } : {},
  } as RequestInit);
}

it.each([undefined, "1", "4"])("cuenta bytes sin depender del tamaño declarado %s", async length => {
  expect(await boundedJson(payload(length), 4)).toEqual({ ok: true, data: "á" });
  expect(await boundedText(payload(length), 3)).toMatchObject({ status: 413 });
});
it("rechaza antes de leer cuando se declara un exceso", async () => {
  const req = payload("5");
  expect(await boundedText(req, 4)).toMatchObject({ status: 413 });
  expect(req.bodyUsed).toBe(false);
});
it("el registro y los errores son legibles solo por orígenes autorizados sin cookies", async () => {
  vi.stubEnv("OAUTH_BROWSER_ORIGINS", "https://cliente.test");
  const post = vi.fn(async () => Response.json({ error: "invalid_request" }, { status: 400 }));
  const endpoint = browserOAuth(post);
  const request = (origin: string) => new Request("http://localhost", { headers: { origin } });
  for (const call of [preflight, endpoint]) {
    for (const origin of ["null", "https://cliente.test.invalid"]) {
      const res = await call(request(origin));
      expect(res.status).toBe(403);
      expect(res.headers.has("access-control-allow-origin")).toBe(false);
    }
    const res = await call(request("https://cliente.test"));
    expect(res.headers.get("access-control-allow-origin")).toBe("https://cliente.test");
    expect(res.headers.has("access-control-allow-credentials")).toBe(false);
  }
  expect(post).toHaveBeenCalledTimes(1);
});
