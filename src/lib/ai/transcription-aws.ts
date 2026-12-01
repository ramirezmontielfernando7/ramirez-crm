import { StartStreamTranscriptionCommand, TranscribeStreamingClient, type LanguageCode } from "@aws-sdk/client-transcribe-streaming";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/log";
import { assertNoOpenTransaction } from "@/lib/ai";
import { MAX_AUDIO_BYTES, type TranscriptionResult } from "@/lib/ai/transcription";

/**
 * Respaldo OPCIONAL de las notas de voz: Amazon Transcribe (streaming, sin
 * S3). Solo entra si el servicio principal (`transcription.ts`, Whisper)
 * falla. Apagado mientras no estén las dos llaves de AWS
 * (`TRANSCRIBE_AWS_ACCESS_KEY_ID` + `TRANSCRIBE_AWS_SECRET_ACCESS_KEY`):
 * conector opcional según la constitución II (sin él todo funciona igual).
 *
 * Mismas reglas que el principal: jamás lanza, jamás con una transacción
 * abierta, las llaves no se registran, ni el audio ni su texto tampoco.
 * Solo acepta ogg/opus (las notas de voz de WhatsApp); otro formato se
 * queda sin respaldo.
 */

export type AwsTranscriptionConfig = {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  languageCode: string;
};

/** Lo mínimo del cliente que usamos (inyectable en pruebas). */
export type AwsTranscribeSend = (input: {
  LanguageCode: string;
  MediaEncoding: "ogg-opus";
  MediaSampleRateHertz: number;
  AudioStream: AsyncIterable<{ AudioEvent: { AudioChunk: Uint8Array } }>;
}) => Promise<{ TranscriptResultStream?: AsyncIterable<unknown> }>;

const log = logger("ai");
export const AWS_MODEL_LABEL = "amazon-transcribe";
const CHUNK = 4096;

function isPlaceholder(v: string | undefined): boolean {
  return !v || !v.trim() || v.trim().startsWith("REEMPLAZA");
}

/** La configuración vigente, o `null` si el respaldo está apagado. */
export function awsTranscriptionConfig(): AwsTranscriptionConfig | null {
  const env = getEnv();
  if (isPlaceholder(env.TRANSCRIBE_AWS_ACCESS_KEY_ID) || isPlaceholder(env.TRANSCRIBE_AWS_SECRET_ACCESS_KEY)) return null;
  return {
    region: env.TRANSCRIBE_AWS_REGION.trim() || "us-east-1",
    accessKeyId: env.TRANSCRIBE_AWS_ACCESS_KEY_ID!.trim(),
    secretAccessKey: env.TRANSCRIBE_AWS_SECRET_ACCESS_KEY!.trim(),
    languageCode: env.TRANSCRIBE_AWS_LANGUAGE.trim() || "es-US",
  };
}

/** ¿Es ogg/opus? Por el tipo o por la firma del archivo («OggS» + «OpusHead»). */
export function isOggOpus(audio: Uint8Array, mime: string | null): boolean {
  const m = (mime ?? "").split(";")[0]!.trim().toLowerCase();
  const sig = audio.length >= 4 && audio[0] === 0x4f && audio[1] === 0x67 && audio[2] === 0x67 && audio[3] === 0x53;
  if (!sig) return false;
  return m === "" || m === "audio/ogg" || m === "audio/opus" || opusHeadAt(audio) >= 0;
}

function opusHeadAt(audio: Uint8Array): number {
  const tag = [0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64]; // OpusHead
  const limit = Math.min(audio.length - 19, 512);
  for (let i = 0; i < limit; i++) if (tag.every((b, k) => audio[i + k] === b)) return i;
  return -1;
}

/** Frecuencia original guardada en el OpusHead; 48 kHz si no se puede leer. */
export function opusSampleRate(audio: Uint8Array): number {
  const at = opusHeadAt(audio);
  if (at < 0) return 48000;
  const o = at + 12;
  const rate = (audio[o]! | (audio[o + 1]! << 8) | (audio[o + 2]! << 16) | (audio[o + 3]! << 24)) >>> 0;
  return rate >= 8000 && rate <= 48000 ? rate : 48000;
}

async function* chunks(audio: Uint8Array): AsyncIterable<{ AudioEvent: { AudioChunk: Uint8Array } }> {
  for (let i = 0; i < audio.length; i += CHUNK) yield { AudioEvent: { AudioChunk: audio.subarray(i, i + CHUNK) } };
}

function sdkSend(config: AwsTranscriptionConfig): AwsTranscribeSend {
  const client = new TranscribeStreamingClient({
    region: config.region,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  return (input) =>
    client.send(
      new StartStreamTranscriptionCommand({ ...input, LanguageCode: input.LanguageCode as LanguageCode })
    ) as ReturnType<AwsTranscribeSend>;
}

/** Junta los segmentos finales (no parciales) del flujo de resultados. */
async function collect(stream: AsyncIterable<unknown>): Promise<string> {
  const parts: string[] = [];
  for await (const ev of stream) {
    const results = (ev as { TranscriptEvent?: { Transcript?: { Results?: unknown[] } } }).TranscriptEvent?.Transcript?.Results ?? [];
    for (const r of results as { IsPartial?: boolean; Alternatives?: { Transcript?: string }[] }[]) {
      if (r.IsPartial) continue;
      const t = r.Alternatives?.[0]?.Transcript?.trim();
      if (t) parts.push(t);
    }
  }
  return parts.join(" ").trim();
}

export async function transcribeWithAws(
  audio: Buffer | Uint8Array,
  mime: string | null,
  opts: { config?: AwsTranscriptionConfig | null; send?: AwsTranscribeSend; timeoutMs?: number } = {}
): Promise<TranscriptionResult> {
  assertNoOpenTransaction();
  const config = opts.config === undefined ? awsTranscriptionConfig() : opts.config;
  if (!config) return { ok: false, error: "not_configured", detail: "sin llaves de AWS" };
  const bytes = new Uint8Array(audio);
  if (bytes.byteLength === 0) return { ok: false, error: "invalid_output", detail: "audio vacío" };
  if (bytes.byteLength > MAX_AUDIO_BYTES) return { ok: false, error: "invalid_output", detail: "audio demasiado grande" };
  if (!isOggOpus(bytes, mime)) return { ok: false, error: "not_configured", detail: "formato sin respaldo (solo ogg/opus)" };

  const send = opts.send ?? sdkSend(config);
  let timer: NodeJS.Timeout | undefined;
  try {
    const run = (async () => {
      const res = await send({
        LanguageCode: config.languageCode,
        MediaEncoding: "ogg-opus",
        MediaSampleRateHertz: opusSampleRate(bytes),
        AudioStream: chunks(bytes),
      });
      if (!res.TranscriptResultStream) throw new Error("respuesta sin flujo de resultados");
      return collect(res.TranscriptResultStream);
    })();
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("tiempo de espera agotado")), opts.timeoutMs ?? 120_000);
    });
    const text = await Promise.race([run, timeout]);
    return { ok: true, text, model: AWS_MODEL_LABEL };
  } catch (err) {
    // Solo el nombre y el mensaje del error: nunca llaves, audio ni texto.
    const detail = err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 200) : "error desconocido";
    log.warn("el respaldo de Amazon Transcribe no pudo transcribir", { detalle: detail });
    return { ok: false, error: "provider_error", detail };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
