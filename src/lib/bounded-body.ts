/** Cuenta bytes reales antes de decodificar, incluso sin Content-Length. */
export async function boundedText(req: Request, limit = 2 * 1024 * 1024): Promise<string | Response> {
  const reject = () => Response.json(
    { error: { code: "too_large", message: "El contenido supera el tamaño permitido." } },
    { status: 413 }
  );
  if (Number(req.headers.get("content-length")) > limit) return reject();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > limit) {
        void reader.cancel().catch(() => {});
        return reject();
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function boundedJson(req: Request, limit?: number) {
  const text = await boundedText(req, limit);
  if (typeof text !== "string") return { ok: false as const, response: text };
  return { ok: true as const, data: JSON.parse(text) as unknown };
}
