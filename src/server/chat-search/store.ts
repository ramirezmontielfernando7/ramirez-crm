import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped, scopedConversations, type Access } from "@/lib/db/tenant";
import { newId } from "@/lib/db/ids";
import { transcriptOf } from "@/server/media-understanding";
import type { ChatWindow, IndexMessage } from "@/lib/chat-search";

/**
 * 052 — ÚNICA puerta de `chat_chunk` (índice de significado de los chats).
 * Dos mundos que no se mezclan:
 *  - ESCRIBIR (indexador, en segundo plano, a nombre de la organización):
 *    solo conversaciones de la Bandeja de la empresa, jamás de prueba ni de
 *    «Mi número».
 *  - LEER (búsqueda de una persona): SIEMPRE por `scopedConversations`, es
 *    decir, solo los chats que esa persona puede ver.
 */

export type ChunkRow = {
  id: string;
  conversationId: string;
  ordinal: number;
  content: string;
  firstAt: Date;
  lastAt: Date;
};

/** Conversaciones con mensajes buscables más nuevos que su último fragmento (las más recientes primero). */
export async function conversationsToIndex(organizationId: string, cutoff: Date, limit: number): Promise<string[]> {
  const m = schema.message;
  const c = schema.conversation;
  const a = schema.mediaAsset;
  const k = schema.chatChunk;
  const rows = await getDb()
    .select({ id: m.conversationId, newest: sql<Date>`max(${m.createdAt})` })
    .from(m)
    .innerJoin(c, and(eq(c.organizationId, m.organizationId), eq(c.id, m.conversationId)))
    .leftJoin(a, and(eq(a.organizationId, m.organizationId), eq(a.id, m.mediaAssetId)))
    .where(
      scoped(
        m.organizationId,
        organizationId,
        eq(c.isTest, false),
        sql`${c.directNumberId} is null`,
        lte(m.createdAt, cutoff),
        sql`(btrim(coalesce(${m.text}, '')) <> '' or (${a.payload} -> 'transcript' ->> 'text') is not null)`
      )
    )
    .groupBy(m.conversationId)
    .having(
      sql`max(${m.createdAt}) > coalesce((select max(${k.lastAt}) from ${k} where ${k.organizationId} = ${organizationId} and ${k.conversationId} = ${m.conversationId}), 'epoch'::timestamp)`
    )
    .orderBy(desc(sql`max(${m.createdAt})`))
    .limit(limit);
  return rows.map((r) => r.id);
}

/** El último fragmento de la conversación (para saber desde dónde seguir). */
export async function lastChunk(organizationId: string, conversationId: string) {
  const k = schema.chatChunk;
  const [row] = await getDb()
    .select({ ordinal: k.ordinal, content: k.content, messageCount: k.messageCount, firstAt: k.firstAt, lastAt: k.lastAt })
    .from(k)
    .where(scoped(k.organizationId, organizationId, eq(k.conversationId, conversationId)))
    .orderBy(desc(k.ordinal))
    .limit(1);
  return row ?? null;
}

/** Los mensajes buscables de una conversación desde `from`, en orden. */
export async function messagesForIndex(
  organizationId: string,
  conversationId: string,
  from: { at: Date; inclusive: boolean } | null,
  cutoff: Date,
  limit = 2000
): Promise<IndexMessage[]> {
  const m = schema.message;
  const a = schema.mediaAsset;
  const rows = await getDb()
    .select({ createdAt: m.createdAt, direction: m.direction, text: m.text, payload: a.payload })
    .from(m)
    .leftJoin(a, and(eq(a.organizationId, m.organizationId), eq(a.id, m.mediaAssetId)))
    .where(
      scoped(
        m.organizationId,
        organizationId,
        eq(m.conversationId, conversationId),
        lte(m.createdAt, cutoff),
        from ? (from.inclusive ? gte(m.createdAt, from.at) : gt(m.createdAt, from.at)) : undefined
      )
    )
    .orderBy(asc(m.createdAt), asc(m.id))
    .limit(limit);
  return rows.map((r) => ({
    createdAt: r.createdAt,
    direction: r.direction,
    text: r.text,
    transcript: transcriptOf({ payload: r.payload }),
  }));
}

/** Reemplaza los fragmentos desde `fromOrdinal` por las ventanas nuevas (sin vectores todavía). */
export async function replaceFrom(
  organizationId: string,
  conversationId: string,
  fromOrdinal: number,
  windows: ChatWindow[]
): Promise<{ id: string; content: string }[]> {
  const k = schema.chatChunk;
  const rows = windows.map((w, i) => ({
    id: newId("chatChunk"),
    organizationId,
    conversationId,
    ordinal: fromOrdinal + i,
    content: w.content,
    messageCount: w.messageCount,
    firstAt: w.firstAt,
    lastAt: w.lastAt,
  }));
  await getDb().transaction(async (tx) => {
    await tx.delete(k).where(scoped(k.organizationId, organizationId, eq(k.conversationId, conversationId), gte(k.ordinal, fromOrdinal)));
    if (rows.length > 0) await tx.insert(k).values(rows);
  });
  return rows.map((r) => ({ id: r.id, content: r.content }));
}

export async function saveEmbeddings(organizationId: string, model: string, items: { id: string; vector: Float32Array }[]) {
  const k = schema.chatChunk;
  for (const it of items) {
    await getDb()
      .update(k)
      .set({ embedding: Array.from(it.vector), embeddingModel: model })
      .where(scoped(k.organizationId, organizationId, eq(k.id, it.id)));
  }
}

/** Fragmentos sin vector del modelo actual (el servicio estuvo caído o se cambió de modelo). */
export async function chunksNeedingVectors(organizationId: string, model: string, limit: number): Promise<{ id: string; content: string }[]> {
  const k = schema.chatChunk;
  return getDb()
    .select({ id: k.id, content: k.content })
    .from(k)
    .where(scoped(k.organizationId, organizationId, sql`(${k.embedding} is null or ${k.embeddingModel} is distinct from ${model})`))
    .orderBy(desc(k.lastAt))
    .limit(limit);
}

/** Búsqueda por texto (tsvector español sin acentos), solo en chats que `access` puede ver. */
export async function lexicalSearch(access: Access, tsquery: string, limit: number): Promise<ChunkRow[]> {
  const k = schema.chatChunk;
  const q = sql`to_tsquery('spanish', ${tsquery})`;
  return getDb()
    .select({ id: k.id, conversationId: k.conversationId, ordinal: k.ordinal, content: k.content, firstAt: k.firstAt, lastAt: k.lastAt })
    .from(k)
    .where(scopedConversations(k.organizationId, access, k.conversationId, sql`${k.tsv} @@ ${q}`))
    .orderBy(desc(sql`ts_rank_cd(${k.tsv}, ${q})`), desc(k.lastAt))
    .limit(limit);
}

/** Los vectores del modelo actual de los chats que `access` puede ver (hasta `max`, los más recientes). */
export async function visibleVectors(access: Access, model: string, max: number): Promise<{ id: string; embedding: number[] }[]> {
  const k = schema.chatChunk;
  const rows = await getDb()
    .select({ id: k.id, embedding: k.embedding })
    .from(k)
    .where(scopedConversations(k.organizationId, access, k.conversationId, eq(k.embeddingModel, model), isNotNull(k.embedding)))
    .orderBy(desc(k.lastAt))
    .limit(max);
  return rows.filter((r): r is { id: string; embedding: number[] } => Array.isArray(r.embedding));
}

/** Los fragmentos por id, otra vez con el filtro de visibilidad (defensa en profundidad). */
export async function chunksByIds(access: Access, ids: string[]): Promise<ChunkRow[]> {
  if (ids.length === 0) return [];
  const k = schema.chatChunk;
  return getDb()
    .select({ id: k.id, conversationId: k.conversationId, ordinal: k.ordinal, content: k.content, firstAt: k.firstAt, lastAt: k.lastAt })
    .from(k)
    .where(scopedConversations(k.organizationId, access, k.conversationId, inArray(k.id, ids)));
}

/** Cuántos fragmentos hay y cuántos ya tienen vector (para decirle a la IA qué tan listo está el índice). */
export async function indexStats(organizationId: string): Promise<{ chunks: number; withVectors: number }> {
  const k = schema.chatChunk;
  const [row] = await getDb()
    .select({ chunks: sql<number>`count(*)::int`, withVectors: sql<number>`count(${k.embedding})::int` })
    .from(k)
    .where(scoped(k.organizationId, organizationId));
  return { chunks: row?.chunks ?? 0, withVectors: row?.withVectors ?? 0 };
}
