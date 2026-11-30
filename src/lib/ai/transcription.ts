import { getEnv } from "@/lib/env";
import { logger } from "@/lib/log";
import { assertNoOpenTransaction } from "@/lib/ai";

/**
 * Notas de voz → texto. Adaptador OpenAI-compatible
 * (`POST {base}/v1/audio/transcriptions`, multipart). Lo hablan igual el
 * contenedor local con Whisper (speaches / faster-whisper, modelos de Hugging
 * Face), Groq y OpenAI: cambiar de uno a otro es cambiar variables, no código.
 *
 * Reglas, como `embeddings.ts`: jamás lanza (resultado tipado), jamás con una
 * transacción de BD abierta, el token solo viaja en el header y el audio ni
 * su texto se registran. Nadie lo llama directo: la única puerta es
 * `src/server/media-understanding/`.
 */

export type TranscriptionResult =
  | { ok: true; text: string; model: string }
  | { ok: false; error: "not_configured" | "provider_error" | "invalid_output"; detail: string };

export type TranscriptionConfig = { baseUrl: string; model: string; token: string | null; language: string | null };

const log = logger("ai");
const MAX_ATTEMPTS = 2;
/** Más que esto no es una nota de voz razonable (WhatsApp permite 16 MB). */
export const MAX_AUDIO_BYTES = 16 * 1024 * 1024;

function isPlaceholder(v: string | undefined): boolean {
  return !v || !v.trim() || v.trim().startsWith("REEMPLAZA");
}

let warnedBadUrl = false;

/** La configuración vigente, o `null` si no hay servicio de transcripción. */
export function transcriptionConfig(): TranscriptionConfig | null {
  const env = getEnv();
  if (isPlaceholder(env.TRANSCRIBE_BASE_URL)) return null;
  let baseUrl: string;
  try {
    const u = new URL(env.TRANSCRIBE_BASE_URL!.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("protocolo");
    baseUrl = u.toString().replace(/\/+$/, "").replace(/\/v1$/, "");
  } catch {
    if (!warnedBadUrl) {
      warnedBadUrl = true;
      log.warn("TRANSCRIBE_BASE_URL no es una URL http(s) válida: las notas de voz no se transcriben");
    }
    return null;
  }
  return {
    baseUrl,
    model: env.TRANSCRIBE_MODEL.trim(),
    token: isPlaceholder(env.TRANSCRIBE_API_TOKEN) ? null : env.TRANSCRIBE_API_TOKEN!.trim(),
    language: env.TRANSCRIBE_LANGUAGE.trim() || null,
  };
}

/** Nombre de archivo con la extensión que el servicio espera según el tipo. */
export function audioFileName(mime: string | null): string {
  const m = (mime ?? "").split(";")[0]!.trim().toLowerCase();
  const ext =
    m === "audio/ogg" || m === "audio/opus" ? "ogg"
      : m === "audio/mpeg" ? "mp3"
        : m === "audio/mp4" || m === "audio/aac" || m === "audio/m4a" ? "m4a"
          : m === "audio/amr" ? "amr"
            : m === "audio/wav" || m === "audio/x-wav" ? "wav"
              : m === "audio/webm" ? "webm"
                : "ogg"; // las notas de voz de WhatsApp son ogg/opus
  return `nota-de-voz.${ext}`;
}

/**
 * Transcribe un audio. Con `config` explícita para pruebas; si no, la del
 * entorno. Texto vacío (audio en silencio) es un resultado válido.
 */
export async function transcribeAudio(
  audio: Buffer | Uint8Array,
  mime: string | null,
  opts: { timeoutMs?: number; config?: TranscriptionConfig | null } = {}
): Promise<TranscriptionResult> {
  assertNoOpenTransaction();
  const config = opts.config === undefined ? transcriptionConfig() : opts.config;
  if (!config) return { ok: false, error: "not_configured", detail: "sin TRANSCRIBE_BASE_URL" };
  if (audio.byteLength === 0) return { ok: false, error: "invalid_output", detail: "audio vacío" };
  if (audio.byteLength > MAX_AUDIO_BYTES) return { ok: false, error: "invalid_output", detail: "audio demasiado grande" };

  let lastDetail = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 90_000);
    try {
      const form = new FormData();
      const type = (mime ?? "audio/ogg").split(";")[0]!.trim() || "audio/ogg";
      form.set("file", new Blob([new Uint8Array(audio)], { type }), audioFileName(mime));
      form.set("model", config.model);
      form.set("response_format", "json");
      if (config.language) form.set("language", config.language);
      const res = await fetch(`${config.baseUrl}/v1/audio/transcriptions`, {
        method: "POST",
        // El token jamás se loguea; solo viaja en este header.
        headers: config.token ? { Authorization: `Bearer ${config.token}` } : {},
        body: form,
        signal: controller.signal,
      });
      if (!res.ok) {
        lastDetail = `el servicio de transcripción respondió ${res.status}`;
        // Un 4xx no mejora reintentando (salvo 408 y 429).
        if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) break;
        continue;
      }
      const json = (await res.json().catch(() => null)) as { text?: unknown } | null;
      if (!json || typeof json.text !== "string") {
        return { ok: false, error: "invalid_output", detail: "respuesta sin texto" };
      }
      return { ok: true, text: json.text.trim(), model: config.model };
    } catch (err) {
      lastDetail = err instanceof Error ? (err.name === "AbortError" ? "tiempo de espera agotado" : err.message) : String(err);
    } finally {
      clearTimeout(timer);
    }
  }
  log.warn("no se pudo transcribir la nota de voz", { detalle: lastDetail });
  return { ok: false, error: "provider_error", detail: lastDetail };
}
