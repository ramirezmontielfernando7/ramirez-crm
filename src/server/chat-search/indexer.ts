import { eq } from "drizzle-orm";
import { getSystemDb, schema } from "@/lib/db";
import { buildWindows, INDEX_DELAY_MS, windowIsFull } from "@/lib/chat-search";
import { logger } from "@/lib/log";
import { runWithOrganization } from "@/lib/request-context";
import { currentEmbeddingModel, embedForOrg } from "@/server/ai-quota/embed";
import { isOrgActive } from "@/server/platform-admin/org-status";
import {
  chunksNeedingVectors,
  conversationsToIndex,
  lastChunk,
  messagesForIndex,
  replaceFrom,
  saveEmbeddings,
} from "./store";

/**
 * 052 — Indexado de chats para buscar por significado, IN-PROCESS (sin colas).
 * Cada pasada, por organización activa: (1) las conversaciones con mensajes
 * nuevos se parten en ventanas y se guardan (la búsqueda por texto ya sirve),
 * (2) las ventanas sin vector se embeben con el MISMO modelo que los
 * documentos, por la única puerta `embedForOrg` (cuenta el uso y respeta el
 * tope). Si el servicio de embeddings falla o no existe, el texto queda
 * indexado y los vectores se completan en una pasada posterior. Nunca lanza.
 *
 * Un mensaje se indexa 10 min después de llegar: da tiempo a que una nota de
 * voz tenga su transcripción (que entra al mismo índice).
 */

const log = logger("chat-search");

/** Conversaciones por organización y por pasada (el historial viejo se llena poco a poco). */
const CONVERSATIONS_PER_PASS = 15;
const VECTORS_PER_PASS = 96;
const EMBED_STEP = 32;
const EVERY_MS = 2 * 60 * 1000;

async function embedChunks(organizationId: string, items: { id: string; content: string }[]): Promise<number> {
  const model = currentEmbeddingModel();
  if (!model || items.length === 0) return 0;
  let done = 0;
  for (let i = 0; i < items.length; i += EMBED_STEP) {
    const batch = items.slice(i, i + EMBED_STEP);
    const r = await embedForOrg(organizationId, "passage", batch.map((b) => b.content));
    if (!r.ok) {
      log.warn("sin vectores para chats; quedan para la próxima pasada", { org: organizationId, error: r.error });
      break;
    }
    await saveEmbeddings(
      organizationId,
      r.model,
      batch.map((b, j) => ({ id: b.id, vector: r.vectors[j]! })).filter((x) => x.vector)
    );
    done += batch.length;
  }
  return done;
}

/** Indexa UNA conversación hasta el corte. Devuelve cuántos fragmentos nuevos guardó. */
export async function indexConversation(organizationId: string, conversationId: string, cutoff: Date): Promise<number> {
  const last = await lastChunk(organizationId, conversationId);
  let from: { at: Date; inclusive: boolean } | null = null;
  let ordinal = 0;
  if (last) {
    if (windowIsFull(last)) {
      from = { at: last.lastAt, inclusive: false };
      ordinal = last.ordinal + 1;
    } else {
      // La ventana abierta se rehace con lo nuevo.
      from = { at: last.firstAt, inclusive: true };
      ordinal = last.ordinal;
    }
  }
  const messages = await messagesForIndex(organizationId, conversationId, from, cutoff);
  const windows = buildWindows(messages);
  const saved = await replaceFrom(organizationId, conversationId, ordinal, windows);
  await embedChunks(organizationId, saved);
  return saved.length;
}

/** Una pasada de UNA organización. */
export async function indexOrganization(organizationId: string, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - INDEX_DELAY_MS);
  let chunks = 0;
  const conversations = await conversationsToIndex(organizationId, cutoff, CONVERSATIONS_PER_PASS);
  for (const id of conversations) {
    try {
      chunks += await indexConversation(organizationId, id, cutoff);
    } catch (err) {
      log.error("no se pudo indexar una conversación; sigue con las demás", { org: organizationId, err });
    }
  }
  const model = currentEmbeddingModel();
  if (model) await embedChunks(organizationId, await chunksNeedingVectors(organizationId, model, VECTORS_PER_PASS));
  return chunks;
}

async function activeOrganizations(): Promise<string[]> {
  const rows = await getSystemDb()
    .select({ id: schema.organization.id })
    .from(schema.organization)
    .where(eq(schema.organization.status, "active"));
  return rows.map((r) => r.id);
}

const g = globalThis as unknown as { __voceroChatIndexer?: { timer?: NodeJS.Timeout; running: boolean } };

export async function runChatIndexPass(): Promise<number> {
  const s = (g.__voceroChatIndexer ??= { running: false });
  if (s.running) return 0;
  s.running = true;
  let total = 0;
  try {
    for (const org of await activeOrganizations()) {
      if (!(await isOrgActive(org))) continue;
      total += await runWithOrganization(org, () => indexOrganization(org));
    }
  } catch (err) {
    log.error("la pasada de indexado de chats falló", { err });
  } finally {
    s.running = false;
  }
  return total;
}

/** Al arrancar y cada 2 minutos; no frena el arranque. */
export function startChatIndexer(): void {
  const s = (g.__voceroChatIndexer ??= { running: false });
  if (s.timer) return;
  void runChatIndexPass();
  s.timer = setInterval(() => void runChatIndexPass(), EVERY_MS);
  s.timer.unref();
}
