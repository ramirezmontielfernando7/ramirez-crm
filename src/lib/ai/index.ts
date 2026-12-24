import type { z } from "zod";
import { getEnv, isAiConfigured, isMockEnabled } from "@/lib/env";
import { logger } from "@/lib/log";
import { hasOpenTransaction } from "@/lib/request-context";
import type { AiEffort } from "@/lib/ai/choice";
import { bedrockOpenAiUrl, isBedrockOpenAiModel } from "@/lib/ai/bedrock-openai";
import {
  ANTHROPIC_VERSION,
  fromMessagesResponse,
  isBedrockClaudeModel,
  messagesUrl,
  toMessagesBody,
  type CacheTtl,
} from "@/lib/ai/anthropic-messages";

/** `AI_CACHE_TTL`: «1h» o, por defecto, «5m». */
export function cacheTtlOf(v: string | undefined): CacheTtl {
  return v?.trim().toLowerCase() === "1h" ? "1h" : "5m";
}

/**
 * Adaptador LLM OpenRouter-compatible — ÚNICA frontera con el proveedor de IA
 * (Constitución II). Regla operativa: la salida del modelo es impredecible;
 * todo consumo pasa por extracción robusta + Zod + reintentos, y un hipo del
 * proveedor jamás propaga excepción (resultado `error` tipado).
 */

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
  /**
   * Caché de prompts (solo Claude en Bedrock): este mensaje cierra un prefijo
   * estable. En `system`, lo marcado va primero y con punto de caché; en un
   * turno, el ÚLTIMO marcado cierra el prefijo de la conversación. Debajo del
   * mínimo de tokens del modelo la caché simplemente no actúa.
   */
  cache?: boolean;
  /**
   * Fotos que acompañan este turno del cliente (solo `user`). Van al modelo
   * como imagen si sabe ver (`supportsVision`); si no, se quitan y queda el
   * texto, que ya dice que hubo una foto. El binario nunca se registra.
   */
  images?: ChatImage[];
};

/** Una imagen en base64 para el modelo (jpeg, png, webp o gif). */
export type ChatImage = { mediaType: string; dataBase64: string };

/**
 * ¿El modelo sabe ver imágenes? Claude (Bedrock u OpenRouter), GPT-4o/4.1/5/6
 * y Gemini sí. Ante la duda, no: mandarle una imagen a un modelo que no ve
 * hace fallar la llamada entera, y quitarla solo pierde la foto.
 */
export function supportsVision(model: string): boolean {
  const m = model.trim().toLowerCase();
  if (isBedrockClaudeModel(m) || /(^|\/)claude-/.test(m)) return true;
  if (/gpt-oss/.test(m)) return false;
  return /(^|[/.])(gpt-4o|gpt-4\.1|gpt-5|gpt-6)|gemini/.test(m);
}

/** Quita las imágenes si el modelo no las ve. */
export function forModel(messages: ChatMessage[], model: string): ChatMessage[] {
  if (supportsVision(model) || !messages.some((m) => m.images?.length)) return messages;
  return messages.map(({ images: _images, ...rest }) => rest);
}

/**
 * Tokens que reportó el proveedor (`usage`), sumados entre reintentos.
 * 036 (PR 3b): `costUsd` es el costo REAL que reporta OpenRouter
 * (`usage.cost`, en créditos = USD), sumado entre reintentos; ausente si el
 * proveedor no lo manda (otro proveedor compatible, el contenedor local…).
 */
export type LlmUsage = {
  promptTokens: number;
  completionTokens: number;
  costUsd?: number;
  /** Parte de `promptTokens` leída de la caché de prompts (cuesta ~10 %). */
  cacheReadTokens?: number;
  /** Parte de `promptTokens` escrita en la caché de prompts (cuesta ~125 %). */
  cacheWriteTokens?: number;
};

export type ChatJsonResult<T> =
  | { ok: true; data: T; raw: string; usage?: LlmUsage; model?: string }
  | {
      ok: false;
      model?: string;
      // `quota_exceeded` lo produce `src/server/ai/llm.ts` (Fase 3) antes de
      // llamar; aquí nunca.
      error: "not_configured" | "provider_error" | "invalid_output" | "quota_exceeded";
      detail: string;
      usage?: LlmUsage;
      /** Si el modelo contestó texto sin JSON, ese texto (para quien prefiera usarlo tal cual). */
      proseRaw?: string;
    };

/**
 * PR 3 multitenant — Una llamada al LLM tarda segundos. Con una transacción
 * de BD abierta (`withTenant` o `db.transaction()`), esa conexión del pool
 * queda tomada todo ese tiempo, y con decenas de organizaciones a la vez el
 * pool se agota. Fuera de producción es un error que tumba la prueba
 * (`tests/unit/llm-sin-transaccion.test.ts`, E2E, también con la app compilada
 * del CI: `isMockEnabled()`); en producción se registra
 * y la llamada sigue, para no dejar a un cliente sin respuesta.
 */
export class LlmInTransactionError extends Error {
  constructor() {
    super("llamada al LLM con una transacción de BD abierta: cierra withTenant antes de llamar al modelo");
    this.name = "LlmInTransactionError";
  }
}

/** También la usa el adaptador de embeddings (035): misma regla, mismo motivo. */
export function assertNoOpenTransaction(): void {
  if (!hasOpenTransaction()) return;
  const err = new LlmInTransactionError();
  // Con los mocks (también la app compilada del CI) sigue siendo un error.
  if (process.env.NODE_ENV !== "production" || isMockEnabled()) throw err;
  logger("ai").error("llamada al LLM dentro de una transacción", { err });
}

class ProviderHttpError extends Error {
  constructor(readonly status: number) { super(`proveedor respondió ${status}`); }
}
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 500;
/** Espera antes del reintento: un proveedor saturado (429, 5xx, tiempo agotado) necesita segundos, no medio segundo. */
function retryDelayMs(err: unknown, attempt: number): number {
  const transient = !(err instanceof ProviderHttpError) || err.status === 429 || err.status === 408 || err.status >= 500;
  return transient ? 1500 * attempt * attempt + Math.floor(Math.random() * 500) : RETRY_DELAY_MS * attempt;
}

export async function chatJson<T>(
  schema: z.ZodType<T>,
  messages: ChatMessage[],
  opts?: { model?: string; judge?: boolean; effort?: AiEffort; timeoutMs?: number; signal?: AbortSignal }
): Promise<ChatJsonResult<T>> {
  assertNoOpenTransaction();
  if (!isAiConfigured()) {
    return {
      ok: false,
      error: "not_configured",
      detail: "Sin OPENROUTER_API_TOKEN configurado",
    };
  }
  const env = getEnv();
  const model =
    opts?.model ??
    (opts?.judge
      ? (env.OPENROUTER_JUDGE_MODEL ?? env.OPENROUTER_MODEL)
      : env.OPENROUTER_MODEL);
  // Sin esfuerzo explícito, el de siempre: medio para el juez, bajo para lo demás.
  const effort: AiEffort = opts?.effort ?? (opts?.judge ? "medium" : "low");
  if (!model?.trim()) {
    return {
      ok: false,
      error: "not_configured",
      detail: "Sin OPENROUTER_MODEL configurado",
    };
  }

  messages = forModel(messages, model);
  let lastDetail = "";
  let proseRaw: string | undefined;
  const invalidResponses = new Set<string>();
  const usage: LlmUsage = { promptTokens: 0, completionTokens: 0 };
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (opts?.signal?.aborted) {
      lastDetail = "Prueba cancelada";
      break;
    }
    const attemptMessages: ChatMessage[] =
      attempt === 1
        ? messages
        : [
            ...messages,
            {
              role: "system",
              content:
                "STRICT: tu respuesta anterior no fue JSON válido según el esquema. Responde ÚNICAMENTE el objeto JSON, sin explicaciones ni markdown.",
            },
          ];
    try {
      const reply = isBedrockClaudeModel(model)
        ? await callBedrockClaude(model, attemptMessages, effort === "none" ? "low" : effort, opts?.timeoutMs, opts?.signal)
        : isBedrockOpenAiModel(model)
          ? await callProvider(model, attemptMessages, opts?.timeoutMs, opts?.signal, { url: bedrockOpenAiUrl(getEnv().OPENROUTER_BASE_URL), effort })
          : await callProvider(model, attemptMessages, opts?.timeoutMs, opts?.signal);
      usage.promptTokens += reply.usage.promptTokens;
      usage.completionTokens += reply.usage.completionTokens;
      if (reply.usage.costUsd !== undefined) usage.costUsd = (usage.costUsd ?? 0) + reply.usage.costUsd;
      if (reply.usage.cacheReadTokens) usage.cacheReadTokens = (usage.cacheReadTokens ?? 0) + reply.usage.cacheReadTokens;
      if (reply.usage.cacheWriteTokens) usage.cacheWriteTokens = (usage.cacheWriteTokens ?? 0) + reply.usage.cacheWriteTokens;
      if ("refusal" in reply && reply.refusal) return { ok: false, error: "invalid_output", detail: "El modelo se negó a responder", usage };
      const raw = reply.content;
      if (invalidResponses.has(raw)) return { ok: false, error: "invalid_output", detail: "El proveedor repitió una respuesta inválida", usage, ...(proseRaw ? { proseRaw } : {}) };
      invalidResponses.add(raw);
      const extracted = extractJson(raw);
      if (extracted === null) {
        lastDetail = `sin JSON extraíble (raw=${truncate(raw)})`;
        proseRaw = raw;
        continue;
      }
      const parsed = schema.safeParse(extracted);
      if (!parsed.success) {
        lastDetail = `no cumple el esquema: ${parsed.error.issues
          .map((i) => i.path.join(".") + " " + i.message)
          .join("; ")} (raw=${truncate(raw)})`;
        continue;
      }
      return { ok: true, data: parsed.data, raw, usage, model };
    } catch (err) {
      lastDetail = err instanceof Error ? err.message : String(err);
      if (err instanceof ProviderHttpError && err.status >= 400 && err.status < 500 && ![408, 429].includes(err.status)) break;
      if (attempt < MAX_ATTEMPTS) {
        await sleep(retryDelayMs(err, attempt), opts?.signal);
      }
    }
  }

  return {
    ok: false,
    error: lastDetail.includes("esquema") || lastDetail.includes("JSON")
      ? "invalid_output"
      : "provider_error",
    detail: lastDetail,
    usage,
    model,
    ...(proseRaw ? { proseRaw } : {}),
  };
}

/**
 * Chat Completions. `bedrock` = un modelo de OpenAI dentro de Amazon Bedrock:
 * su ruta propia y el esfuerzo de razonamiento (`reasoning_effort`); los
 * demás proveedores siguen exactamente como antes (sin esfuerzo: un modelo
 * que no razona lo rechazaría).
 */
async function callProvider(
  model: string,
  messages: ChatMessage[],
  timeoutMs = 60_000,
  signal?: AbortSignal,
  bedrock?: { url: string; effort: AiEffort }
): Promise<{ content: string; usage: LlmUsage; refusal?: boolean }> {
  const env = getEnv();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // `cache` es solo nuestro: estos proveedores no deben recibirlo.
  const wire = messages.map(({ role, content, images }) =>
    images?.length && role === "user"
      ? {
          role,
          content: [
            { type: "text", text: content },
            ...images.map((img) => ({ type: "image_url", image_url: { url: `data:${img.mediaType};base64,${img.dataBase64}` } })),
          ],
        }
      : { role, content }
  );
  try {
    const res = await fetch(bedrock?.url ?? `${env.OPENROUTER_BASE_URL}/v1/chat/completions`, {
      method: "POST",
      headers: {
        // El token jamás se loguea; solo viaja en este header.
        Authorization: `Bearer ${env.OPENROUTER_API_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(
        bedrock
          ? { model, messages: wire, max_completion_tokens: 8192, reasoning_effort: bedrock.effort }
          : { model, messages: wire, max_tokens: 8192 }
      ),
      signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      logProviderHttpError(model, res, text);
      throw new ProviderHttpError(res.status);
    }
    const json = (await res.json()) as {
      id?: unknown;
      choices?: { message?: { content?: string; refusal?: string }; finish_reason?: string }[];
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; cost?: unknown };
    };
    const cost = providerCost(json.usage?.cost);
    // 036 (PR 3b): el id de la generación y su costo, para cotejarlo contra
    // la actividad de OpenRouter. Nunca contenido ni el token.
    if (cost !== undefined) {
      logger("ai").info("costo reportado por el proveedor", { generacion: typeof json.id === "string" ? json.id : null, modelo: model, costo_usd: cost });
    }
    const content = json.choices?.[0]?.message?.content;
    return {
      content: typeof content === "string" ? content : "",
      refusal: !!json.choices?.[0]?.message?.refusal || json.choices?.[0]?.finish_reason === "content_filter",
      usage: {
        promptTokens: tokens(json.usage?.prompt_tokens),
        completionTokens: tokens(json.usage?.completion_tokens),
        ...(cost !== undefined ? { costUsd: cost } : {}),
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Claude en Amazon Bedrock (formato Messages, ver `anthropic-messages.ts`).
 * Mismos errores, tiempo límite y reintentos que `callProvider`. Esfuerzo
 * bajo para el agente y el análisis (barato y rápido), medio para el juez.
 */
async function callBedrockClaude(
  model: string,
  messages: ChatMessage[],
  effort: "low" | "medium" | "high",
  timeoutMs = 60_000,
  signal?: AbortSignal
): Promise<{ content: string; usage: LlmUsage; refusal?: boolean }> {
  const env = getEnv();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(messagesUrl(env.OPENROUTER_BASE_URL), {
      method: "POST",
      headers: {
        // El token jamás se loguea; solo viaja en este header.
        "x-api-key": env.OPENROUTER_API_TOKEN ?? "",
        "anthropic-version": ANTHROPIC_VERSION,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(toMessagesBody(model, messages, effort, cacheTtlOf(env.AI_CACHE_TTL))),
      signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      logProviderHttpError(model, res, text);
      throw new ProviderHttpError(res.status);
    }
    return fromMessagesResponse(await res.json());
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Un error HTTP del proveedor en el log: código y tipo (p. ej. 403
 * `AccessDeniedException`), para saber si falla la llave, la región, el acceso
 * al modelo o su nombre. Nunca el token ni el texto de la respuesta.
 */
function logProviderHttpError(model: string, res: Response, body: string): void {
  logger("ai").warn("el proveedor respondió con error", {
    modelo: model,
    codigo: res.status,
    tipo: providerErrorType(res.headers.get("x-amzn-errortype"), body),
  });
}

/**
 * El tipo de error, sin el mensaje: cabecera `x-amzn-errortype` de AWS, o
 * `error.type`/`error.code`/`__type` del cuerpo (Anthropic, OpenAI, AWS).
 * Solo letras, números y `_.-`, máx. 64; `null` si no viene.
 */
export function providerErrorType(header: string | null, body: string): string | null {
  const clean = (v: unknown): string | null => {
    if (typeof v !== "string" && typeof v !== "number") return null;
    const t = String(v).split(":")[0]!.split("#").pop()!.trim();
    return /^[A-Za-z0-9_.-]{1,64}$/.test(t) ? t : null;
  };
  const fromHeader = clean(header);
  if (fromHeader) return fromHeader;
  try {
    const json = JSON.parse(body) as { error?: { type?: unknown; code?: unknown }; __type?: unknown };
    return clean(json.error?.type) ?? clean(json.error?.code) ?? clean(json.__type);
  } catch {
    return null;
  }
}

/**
 * Extracción robusta de JSON de una respuesta de modelo:
 * 1) bloque ```json ... ``` (o ``` ... ```), 2) el texto completo,
 * 3) del primer `{` al último `}`.
 */
export function extractJson(raw: string): unknown | null {
  const candidates: string[] = [];
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) candidates.push(fence[1].trim());
  candidates.push(raw.trim());
  const first = raw.indexOf("{");
  const last = raw.lastIndexOf("}");
  if (first !== -1 && last > first) {
    candidates.push(raw.slice(first, last + 1));
  }
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      // siguiente candidato
    }
  }
  return null;
}

/**
 * 036 (PR 3b) — El costo que reportó el proveedor (`usage.cost` de OpenRouter,
 * en créditos = USD), o `undefined` si no vino o vino raro. Un 0 sí cuenta
 * (modelo gratis): es un costo real reportado.
 */
export function providerCost(v: unknown): number | undefined {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** Un conteo de tokens del proveedor, o 0 si no vino o vino raro. */
function tokens(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

function truncate(s: string, n = 300): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
  });
}
