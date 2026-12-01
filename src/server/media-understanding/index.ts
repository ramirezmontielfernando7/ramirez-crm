import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import type { ChatImage } from "@/lib/ai";
import { transcribeAudio, transcriptionConfig, type TranscriptionResult } from "@/lib/ai/transcription";
import { awsTranscriptionConfig, transcribeWithAws } from "@/lib/ai/transcription-aws";
import { logger } from "@/lib/log";
import { ensureAssetAvailable, mediaFilePath } from "@/server/whatsapp/media";
import { publish } from "@/server/events/bus";

/**
 * Que la IA entienda fotos y notas de voz del cliente.
 *
 * - Nota de voz: se transcribe UNA vez (servicio de `TRANSCRIBE_BASE_URL`,
 *   Whisper en el propio servidor por defecto) y el texto se guarda en
 *   `media_asset.payload.transcript`. Lo leen el agente y la Bandeja.
 * - Foto: no se guarda nada. Se le pasa la imagen al modelo en el turno
 *   (`ChatMessage.images`), y si el modelo no ve, solo queda el aviso.
 *
 * Nada de esto lanza: un audio que no se pudo escuchar o una foto que no se
 * pudo leer degradan a un aviso en texto, y el agente pide que lo escriban.
 */

const log = logger("ai");

export type MediaAsset = typeof schema.mediaAsset.$inferSelect;
export type StoredTranscript = { text: string; model: string; at: string };
type TranscriptPayload = { transcript?: StoredTranscript; transcriptFailedAt?: string };

/** Tras un fallo, no se reintenta en cada turno: una vez por hora basta. */
const RETRY_AFTER_MS = 60 * 60 * 1000;
/** Claude acepta hasta 5 MB por imagen; con margen. */
export const MAX_IMAGE_BYTES = 3_750_000;
export const VISION_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function payloadOf(asset: Pick<MediaAsset, "payload">): TranscriptPayload {
  const p = asset.payload;
  return p && typeof p === "object" && !Array.isArray(p) ? (p as TranscriptPayload) : {};
}

/** El texto ya guardado de una nota de voz, o `null`. */
export function transcriptOf(asset: Pick<MediaAsset, "payload"> | null | undefined): string | null {
  if (!asset) return null;
  const t = payloadOf(asset).transcript;
  return t && typeof t.text === "string" ? t.text : null;
}

/** Una sola transcripción en curso por audio (la ingesta y el turno pueden pedirla a la vez). */
const inFlight = new Map<string, Promise<string | null>>();

/**
 * El texto de una nota de voz: el guardado o, si no hay, la transcribe y lo
 * guarda. `null` si no hay servicio, el audio no se pudo bajar o el servicio
 * falló (y entonces no se reintenta hasta dentro de una hora).
 */
export function ensureTranscript(organizationId: string, assetId: string): Promise<string | null> {
  const running = inFlight.get(assetId);
  if (running) return running;
  const p = transcribeOnce(organizationId, assetId).finally(() => inFlight.delete(assetId));
  inFlight.set(assetId, p);
  return p;
}

async function transcribeOnce(organizationId: string, assetId: string): Promise<string | null> {
  try {
    if (!canTranscribe()) return null;
    const db = getDb();
    const [found] = await db
      .select()
      .from(schema.mediaAsset)
      .where(scoped(schema.mediaAsset.organizationId, organizationId, eq(schema.mediaAsset.id, assetId)))
      .limit(1);
    if (!found || found.kind !== "audio") return null;
    const done = transcriptOf(found);
    if (done !== null) return done;
    const failedAt = Date.parse(payloadOf(found).transcriptFailedAt ?? "");
    if (Number.isFinite(failedAt) && Date.now() - failedAt < RETRY_AFTER_MS) return null;

    const asset = await ensureAssetAvailable(organizationId, assetId);
    if (!asset?.storagePath) return null;
    const audio = await readFile(mediaFilePath(organizationId, assetId));
    const r = await transcribeVoiceNote(audio, asset.mimeType);
    const base = payloadOf(asset);
    const next: TranscriptPayload = r.ok
      ? { ...base, transcript: { text: r.text, model: r.model, at: new Date().toISOString() }, transcriptFailedAt: undefined }
      : { ...base, transcriptFailedAt: new Date().toISOString() };
    await db
      .update(schema.mediaAsset)
      .set({ payload: next, updatedAt: new Date() })
      .where(scoped(schema.mediaAsset.organizationId, organizationId, eq(schema.mediaAsset.id, assetId)));
    if (r.ok) await announceTranscript(organizationId, assetId);
    return r.ok ? r.text : null;
  } catch (err) {
    log.warn("no se pudo transcribir la nota de voz", { org: organizationId, adjunto: assetId, err });
    return null;
  }
}

/** ¿Hay con qué transcribir? El servicio principal o el respaldo de Amazon. */
export function canTranscribe(): boolean {
  return transcriptionConfig() !== null || awsTranscriptionConfig() !== null;
}

/**
 * Principal (Whisper) y, si falla o no está, el respaldo de Amazon
 * Transcribe cuando tiene llaves. Exportada para las pruebas.
 */
export async function transcribeVoiceNote(
  audio: Buffer | Uint8Array,
  mime: string | null,
  deps: { primary?: typeof transcribeAudio; fallback?: typeof transcribeWithAws } = {}
): Promise<TranscriptionResult> {
  const primary = await (deps.primary ?? transcribeAudio)(audio, mime);
  // Texto vacío es válido (audio en silencio); un audio inválido no mejora en otro lado.
  if (primary.ok || primary.error === "invalid_output") return primary;
  const backup = await (deps.fallback ?? transcribeWithAws)(audio, mime);
  if (backup.ok) {
    if (primary.error !== "not_configured") log.info("nota de voz transcrita con el respaldo de Amazon");
    return backup;
  }
  return primary.error === "not_configured" && backup.error !== "not_configured" ? backup : primary;
}

/** Avisa a la Bandeja que la nota de voz ya tiene texto (refetch del chat abierto). */
async function announceTranscript(organizationId: string, assetId: string): Promise<void> {
  const [m] = await getDb()
    .select({ id: schema.message.id, conversationId: schema.message.conversationId })
    .from(schema.message)
    .where(scoped(schema.message.organizationId, organizationId, eq(schema.message.mediaAssetId, assetId)))
    .limit(1);
  if (m) publish(organizationId, { type: "message.updated", data: { conversationId: m.conversationId, messageId: m.id } });
}

/**
 * Tras la descarga de un adjunto ENTRANTE: si es nota de voz y hay servicio,
 * se transcribe ya, para que el equipo la lea aunque el agente esté apagado.
 * Nunca lanza (corre en segundo plano después de la ingesta).
 */
export function transcribeInBackground(organizationId: string, asset: Pick<MediaAsset, "id" | "kind">): void {
  if (asset.kind !== "audio" || !canTranscribe()) return;
  void ensureTranscript(organizationId, asset.id);
}

/**
 * La foto lista para el modelo, o `null` (no se pudo bajar, pesa de más o el
 * formato no lo ve el modelo). Solo lee; no guarda nada.
 */
export async function imageForModel(organizationId: string, assetId: string): Promise<ChatImage | null> {
  try {
    const asset = await ensureAssetAvailable(organizationId, assetId);
    if (!asset?.storagePath || asset.kind !== "image") return null;
    const mime = (asset.mimeType ?? "").split(";")[0]!.trim().toLowerCase();
    if (!VISION_MIME.has(mime)) return null;
    if (asset.fileSize !== null && asset.fileSize > MAX_IMAGE_BYTES) return null;
    const data = await readFile(mediaFilePath(organizationId, assetId));
    if (data.byteLength === 0 || data.byteLength > MAX_IMAGE_BYTES) return null;
    return { mediaType: mime, dataBase64: data.toString("base64") };
  } catch (err) {
    log.warn("no se pudo leer la foto para el modelo", { org: organizationId, adjunto: assetId, err });
    return null;
  }
}

const KIND_LABEL: Record<string, string> = {
  image: "una foto",
  video: "un video",
  audio: "una nota de voz",
  document: "un documento",
  sticker: "un sticker",
  location: "una ubicación",
  contacts: "un contacto",
};

/**
 * Lo que el modelo lee de un mensaje del CLIENTE con adjunto. Pura.
 * `transcript` = texto de la nota de voz (si se pudo); `imageAttached` = la
 * foto va adjunta al turno como imagen.
 */
export function describeInboundMedia(input: {
  kind: string;
  caption: string | null;
  fileName: string | null;
  text: string | null;
  transcript?: string | null;
  imageAttached?: boolean;
}): string {
  const extra = [input.caption, input.text].map((t) => t?.trim()).filter((t): t is string => !!t);
  const tail = extra.length ? ` Con el texto: «${extra.join(" ")}»` : "";
  if (input.kind === "audio") {
    if (input.transcript === "") return `[El cliente mandó una nota de voz sin palabras.]${tail}`;
    if (input.transcript) return `[Nota de voz del cliente]: ${input.transcript}${tail}`;
    return `[El cliente mandó una nota de voz que no se pudo escuchar. Si hace falta, pídele con amabilidad que lo escriba.]${tail}`;
  }
  if (input.kind === "image") {
    return input.imageAttached
      ? `[El cliente mandó la foto adjunta.]${tail}`
      : `[El cliente mandó una foto que no puedes ver. Si hace falta, pídele que te diga qué muestra.]${tail}`;
  }
  const label = KIND_LABEL[input.kind] ?? "un archivo";
  const name = input.kind === "document" && input.fileName ? ` («${input.fileName}»)` : "";
  return `[El cliente mandó ${label}${name} que no puedes abrir.]${tail}`;
}
