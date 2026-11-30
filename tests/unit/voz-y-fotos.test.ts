import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCacheForTests } from "@/lib/env";
import { forModel, supportsVision, type ChatMessage } from "@/lib/ai";
import { toMessagesBody } from "@/lib/ai/anthropic-messages";
import { audioFileName, transcribeAudio, transcriptionConfig, type TranscriptionConfig } from "@/lib/ai/transcription";
import { describeInboundMedia, transcriptOf } from "@/server/media-understanding";

/**
 * La IA entiende fotos y notas de voz. Lo que se verifica aquí:
 * - la foto viaja al modelo en el formato de cada proveedor, y a un modelo
 *   que no ve se le quita (mandársela haría fallar el turno entero);
 * - la transcripción sale con el formato OpenAI-compatible y jamás lanza;
 * - lo que lee el modelo de cada adjunto (texto, aviso o pedir que lo escriban).
 */

const FOTO = { mediaType: "image/jpeg", dataBase64: "AAEC" };

function baseEnv() {
  vi.stubEnv("APP_BASE_URL", "http://localhost:3000");
  vi.stubEnv("DATABASE_URL", "postgresql://x:y@localhost:5432/z");
  vi.stubEnv("BETTER_AUTH_SECRET", "secreto-de-prueba-123456");
  vi.stubEnv("ENCRYPTION_KEY", Buffer.alloc(32, 1).toString("base64"));
  vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", "tok-de-prueba");
}

beforeEach(() => {
  baseEnv();
  resetEnvCacheForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetEnvCacheForTests();
});

describe("qué modelos ven fotos", () => {
  it("Claude (Bedrock y OpenRouter), GPT-4o/5/6 y Gemini sí", () => {
    for (const m of ["global.anthropic.claude-haiku-5-5", "anthropic/claude-sonnet-4.5", "openai/gpt-4o-mini", "global.openai.gpt-6-luna", "google/gemini-2.5-flash"]) {
      expect(supportsVision(m), m).toBe(true);
    }
  });
  it("gpt-oss, el mock y lo desconocido no: ante la duda, no", () => {
    for (const m of ["openai.gpt-oss-120b", "mock/modelo", "meta-llama/llama-3-8b"]) {
      expect(supportsVision(m), m).toBe(false);
    }
  });
  it("a un modelo que no ve se le quitan las fotos y queda el texto", () => {
    const msgs: ChatMessage[] = [{ role: "user", content: "[foto]", images: [FOTO] }];
    expect(forModel(msgs, "mock/modelo")).toEqual([{ role: "user", content: "[foto]" }]);
    expect(forModel(msgs, "global.anthropic.claude-haiku-5-5")).toBe(msgs);
  });
});

describe("la foto en formato Messages (Claude en Bedrock)", () => {
  it("va como bloque image base64, antes del texto del turno", () => {
    const body = toMessagesBody("global.anthropic.claude-haiku-5-5", [
      { role: "system", content: "sys" },
      { role: "user", content: "[El cliente mandó la foto adjunta.]", images: [FOTO] },
    ], "low");
    expect(body.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAEC" } },
          { type: "text", text: "[El cliente mandó la foto adjunta.]" },
        ],
      },
    ]);
  });
  it("dos turnos seguidos del cliente se unen con sus dos fotos", () => {
    const body = toMessagesBody("global.anthropic.claude-haiku-5-5", [
      { role: "user", content: "a", images: [FOTO] },
      { role: "user", content: "b", images: [{ ...FOTO, dataBase64: "BBBB" }] },
    ], "low");
    const content = body.messages[0]!.content as { type: string }[];
    expect(content.map((b) => b.type)).toEqual(["image", "image", "text"]);
  });
  it("sin fotos, el cuerpo es el de siempre (texto plano)", () => {
    const body = toMessagesBody("global.anthropic.claude-haiku-5-5", [{ role: "user", content: "hola" }], "low");
    expect(body.messages).toEqual([{ role: "user", content: "hola" }]);
  });
});

describe("transcripción (OpenAI-compatible)", () => {
  const CFG: TranscriptionConfig = { baseUrl: "http://voz.test", model: "whisper-x", token: null, language: "es" };

  it("sin TRANSCRIBE_BASE_URL no hay servicio (y un REEMPLAZA tampoco cuenta)", () => {
    expect(transcriptionConfig()).toBeNull();
    vi.stubEnv("TRANSCRIBE_BASE_URL", "REEMPLAZA_CON_URL");
    resetEnvCacheForTests();
    expect(transcriptionConfig()).toBeNull();
  });
  it("con la variable, usa el modelo Whisper de Hugging Face por defecto y quita un /v1 sobrante", () => {
    vi.stubEnv("TRANSCRIBE_BASE_URL", "http://vocero-voz:8000/v1/");
    resetEnvCacheForTests();
    expect(transcriptionConfig()).toEqual({
      baseUrl: "http://vocero-voz:8000",
      model: "deepdml/faster-whisper-large-v3-turbo-ct2",
      token: null,
      language: "es",
    });
  });
  it("manda multipart a /v1/audio/transcriptions con modelo, idioma y el archivo", async () => {
    let seen: { url: string; form: FormData; headers: unknown } | null = null;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      seen = { url, form: init.body as FormData, headers: init.headers };
      return Response.json({ text: "  hola, ¿cuánto cuesta?  " });
    }));
    const r = await transcribeAudio(Buffer.from("ogg"), "audio/ogg; codecs=opus", { config: { ...CFG, token: "secreto" } });
    expect(r).toEqual({ ok: true, text: "hola, ¿cuánto cuesta?", model: "whisper-x" });
    expect(seen!.url).toBe("http://voz.test/v1/audio/transcriptions");
    expect(seen!.form.get("model")).toBe("whisper-x");
    expect(seen!.form.get("language")).toBe("es");
    expect((seen!.form.get("file") as File).name).toBe("nota-de-voz.ogg");
    expect(seen!.headers).toEqual({ Authorization: "Bearer secreto" });
  });
  it("un servicio caído no lanza: reintenta y devuelve error tipado", async () => {
    const f = vi.fn(async () => new Response("x", { status: 503 }));
    vi.stubGlobal("fetch", f);
    const r = await transcribeAudio(Buffer.from("ogg"), "audio/ogg", { config: CFG });
    expect(r.ok).toBe(false);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("un 400 no se reintenta; una respuesta sin texto es inválida", async () => {
    const f = vi.fn(async () => new Response("x", { status: 400 }));
    vi.stubGlobal("fetch", f);
    expect((await transcribeAudio(Buffer.from("a"), null, { config: CFG })).ok).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ nada: 1 })));
    expect(await transcribeAudio(Buffer.from("a"), null, { config: CFG })).toMatchObject({ ok: false, error: "invalid_output" });
  });
  it("audio vacío: ni se llama al servicio", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect((await transcribeAudio(Buffer.alloc(0), null, { config: CFG })).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
  it("extensión según el tipo del audio", () => {
    expect(audioFileName("audio/mpeg")).toBe("nota-de-voz.mp3");
    expect(audioFileName("audio/mp4")).toBe("nota-de-voz.m4a");
    expect(audioFileName("audio/amr")).toBe("nota-de-voz.amr");
    expect(audioFileName(null)).toBe("nota-de-voz.ogg");
  });
});

describe("lo que el modelo lee de cada adjunto del cliente", () => {
  const base = { caption: null, fileName: null, text: null };
  it("nota de voz transcrita: el texto", () => {
    expect(describeInboundMedia({ ...base, kind: "audio", transcript: "quiero precio" })).toBe("[Nota de voz del cliente]: quiero precio");
  });
  it("nota de voz que no se pudo escuchar: pedir que lo escriba", () => {
    expect(describeInboundMedia({ ...base, kind: "audio", transcript: null })).toMatch(/no se pudo escuchar.*escriba/);
  });
  it("nota de voz en silencio no se confunde con una falla", () => {
    expect(describeInboundMedia({ ...base, kind: "audio", transcript: "" })).toMatch(/sin palabras/);
  });
  it("foto adjunta o no, siempre con su texto", () => {
    expect(describeInboundMedia({ ...base, kind: "image", caption: "¿en negro?", imageAttached: true })).toBe("[El cliente mandó la foto adjunta.] Con el texto: «¿en negro?»");
    expect(describeInboundMedia({ ...base, kind: "image", imageAttached: false })).toMatch(/foto que no puedes ver/);
  });
  it("documento con su nombre; lo demás, qué fue", () => {
    expect(describeInboundMedia({ ...base, kind: "document", fileName: "cotizacion.pdf" })).toMatch(/un documento \(«cotizacion\.pdf»\)/);
    expect(describeInboundMedia({ ...base, kind: "video" })).toMatch(/un video/);
  });
  it("el texto guardado de la nota de voz se lee del payload", () => {
    expect(transcriptOf({ payload: { transcript: { text: "hola", model: "m", at: "x" } } })).toBe("hola");
    expect(transcriptOf({ payload: null })).toBeNull();
    expect(transcriptOf({ payload: [1, 2] })).toBeNull();
  });
});
