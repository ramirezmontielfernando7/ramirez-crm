import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCacheForTests } from "@/lib/env";
import type { TranscriptionResult } from "@/lib/ai/transcription";
import {
  awsTranscriptionConfig,
  isOggOpus,
  opusSampleRate,
  transcribeWithAws,
  type AwsTranscribeSend,
  type AwsTranscriptionConfig,
} from "@/lib/ai/transcription-aws";
import { canTranscribe, transcribeVoiceNote } from "@/server/media-understanding";

/**
 * Respaldo de las notas de voz con Amazon Transcribe: apagado sin llaves,
 * solo entra si Whisper falla, jamás lanza.
 */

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
  vi.unstubAllEnvs();
  resetEnvCacheForTests();
});

/** Un ogg/opus mínimo: página «OggS» con un OpusHead a 16 kHz. */
function oggOpus(rate = 16000): Uint8Array {
  const head = Buffer.alloc(19);
  head.write("OpusHead", 0, "ascii");
  head[8] = 1;
  head[9] = 1;
  head.writeUInt32LE(rate, 12);
  return new Uint8Array(Buffer.concat([Buffer.from("OggS"), Buffer.alloc(24), head, Buffer.alloc(9000, 7)]));
}

const CFG: AwsTranscriptionConfig = { region: "us-east-1", accessKeyId: "AKIA-prueba", secretAccessKey: "secreto", languageCode: "es-US" };

async function* stream(events: unknown[]) {
  for (const e of events) yield e;
}

describe("configuración del respaldo", () => {
  it("apagado sin las dos llaves (o con marcadores REEMPLAZA)", () => {
    expect(awsTranscriptionConfig()).toBeNull();
    vi.stubEnv("TRANSCRIBE_AWS_ACCESS_KEY_ID", "AKIA123");
    resetEnvCacheForTests();
    expect(awsTranscriptionConfig()).toBeNull();
    vi.stubEnv("TRANSCRIBE_AWS_SECRET_ACCESS_KEY", "REEMPLAZA_CON_TU_SECRETO");
    resetEnvCacheForTests();
    expect(awsTranscriptionConfig()).toBeNull();
  });

  it("encendido con las dos llaves, español de EE. UU. y us-east-1 por defecto", () => {
    vi.stubEnv("TRANSCRIBE_AWS_ACCESS_KEY_ID", "AKIA123");
    vi.stubEnv("TRANSCRIBE_AWS_SECRET_ACCESS_KEY", "s3cr3t");
    resetEnvCacheForTests();
    expect(awsTranscriptionConfig()).toEqual({ region: "us-east-1", accessKeyId: "AKIA123", secretAccessKey: "s3cr3t", languageCode: "es-US" });
    expect(canTranscribe()).toBe(true);
  });

  it("sin Whisper ni llaves no hay con qué transcribir", () => {
    expect(canTranscribe()).toBe(false);
  });
});

describe("formato ogg/opus", () => {
  it("reconoce la nota de voz de WhatsApp y lee su frecuencia", () => {
    const a = oggOpus(16000);
    expect(isOggOpus(a, "audio/ogg; codecs=opus")).toBe(true);
    expect(opusSampleRate(a)).toBe(16000);
    expect(opusSampleRate(oggOpus(0))).toBe(48000);
  });

  it("un mp3 no es ogg/opus", () => {
    expect(isOggOpus(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0]), "audio/mpeg")).toBe(false);
  });
});

describe("transcribeWithAws", () => {
  it("manda el audio en trozos y junta solo los segmentos finales", async () => {
    let seen: { rate: number; chunks: number; lang: string } | null = null;
    const send: AwsTranscribeSend = async (input) => {
      let n = 0;
      for await (const c of input.AudioStream) if (c.AudioEvent.AudioChunk.length) n++;
      seen = { rate: input.MediaSampleRateHertz, chunks: n, lang: input.LanguageCode };
      return {
        TranscriptResultStream: stream([
          { TranscriptEvent: { Transcript: { Results: [{ IsPartial: true, Alternatives: [{ Transcript: "Hola qui" }] }] } } },
          { TranscriptEvent: { Transcript: { Results: [{ IsPartial: false, Alternatives: [{ Transcript: "Hola, quiero el plan Pro." }] }] } } },
          { TranscriptEvent: { Transcript: { Results: [{ IsPartial: false, Alternatives: [{ Transcript: "¿Cuánto cuesta?" }] }] } } },
        ]),
      };
    };
    const r = await transcribeWithAws(oggOpus(), "audio/ogg", { config: CFG, send });
    expect(r).toEqual({ ok: true, text: "Hola, quiero el plan Pro. ¿Cuánto cuesta?", model: "amazon-transcribe" });
    expect(seen).toEqual({ rate: 16000, chunks: 3, lang: "es-US" });
  });

  it("sin llaves no llama a nadie", async () => {
    const send = vi.fn();
    expect(await transcribeWithAws(oggOpus(), "audio/ogg", { config: null, send })).toMatchObject({ ok: false, error: "not_configured" });
    expect(send).not.toHaveBeenCalled();
  });

  it("un formato que no es ogg/opus se queda sin respaldo", async () => {
    const send = vi.fn();
    const r = await transcribeWithAws(new Uint8Array([1, 2, 3]), "audio/mpeg", { config: CFG, send });
    expect(r).toMatchObject({ ok: false, error: "not_configured" });
    expect(send).not.toHaveBeenCalled();
  });

  it("jamás lanza: un error de AWS es provider_error sin las llaves en el detalle", async () => {
    const send: AwsTranscribeSend = async () => {
      throw Object.assign(new Error("The security token included in the request is invalid."), { name: "UnrecognizedClientException" });
    };
    const r = await transcribeWithAws(oggOpus(), "audio/ogg", { config: CFG, send });
    expect(r).toMatchObject({ ok: false, error: "provider_error" });
    expect(JSON.stringify(r)).not.toContain("secreto");
  });

  it("si AWS no contesta, corta por tiempo", async () => {
    const send: AwsTranscribeSend = () => new Promise(() => {});
    const r = await transcribeWithAws(oggOpus(), "audio/ogg", { config: CFG, send, timeoutMs: 20 });
    expect(r).toMatchObject({ ok: false, error: "provider_error", detail: expect.stringContaining("tiempo") });
  });
});

describe("Whisper primero, Amazon de respaldo", () => {
  const okW: TranscriptionResult = { ok: true, text: "de whisper", model: "whisper" };
  const okA: TranscriptionResult = { ok: true, text: "de amazon", model: "amazon-transcribe" };
  const caido: TranscriptionResult = { ok: false, error: "provider_error", detail: "503" };
  const sinServicio: TranscriptionResult = { ok: false, error: "not_configured", detail: "x" };

  it("si Whisper contesta, Amazon ni se toca (no cuesta)", async () => {
    const fallback = vi.fn(async () => okA);
    expect(await transcribeVoiceNote(new Uint8Array([1]), "audio/ogg", { primary: async () => okW, fallback })).toEqual(okW);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("si Whisper se cae, contesta Amazon", async () => {
    expect(await transcribeVoiceNote(new Uint8Array([1]), "audio/ogg", { primary: async () => caido, fallback: async () => okA })).toEqual(okA);
  });

  it("si los dos fallan, queda el error de Whisper (el agente pide que lo escriban)", async () => {
    const r = await transcribeVoiceNote(new Uint8Array([1]), "audio/ogg", { primary: async () => caido, fallback: async () => sinServicio });
    expect(r).toEqual(caido);
  });

  it("un audio inválido no se manda a Amazon", async () => {
    const fallback = vi.fn(async () => okA);
    const invalido: TranscriptionResult = { ok: false, error: "invalid_output", detail: "audio vacío" };
    expect(await transcribeVoiceNote(new Uint8Array([]), "audio/ogg", { primary: async () => invalido, fallback })).toEqual(invalido);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("solo con Amazon (sin Whisper) también funciona", async () => {
    expect(await transcribeVoiceNote(new Uint8Array([1]), "audio/ogg", { primary: async () => sinServicio, fallback: async () => okA })).toEqual(okA);
  });
});
