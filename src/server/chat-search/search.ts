import { getEnv } from "@/lib/env";
import { snippet, SEARCH_MAX_RESULTS } from "@/lib/chat-search";
import { dot, fuseRrf, lexicalQuery } from "@/lib/kb-docs";
import type { Access } from "@/lib/db/tenant";
import { logger } from "@/lib/log";
import { currentEmbeddingModel, embedForOrg } from "@/server/ai-quota/embed";
import { chunksByIds, lexicalSearch, visibleVectors, type ChunkRow } from "./store";

/**
 * 052 — Buscar en los chats POR SIGNIFICADO («¿quién preguntó por una
 * factura?» encuentra «necesito mi comprobante fiscal»), mezclando la
 * búsqueda por texto y la de vectores (RRF). Solo ve los chats que la persona
 * (`access`) puede ver. Si no hay servicio de embeddings, o falla, queda la
 * búsqueda por texto y se dice (`mode`). Nunca lanza por el servicio.
 */

const log = logger("chat-search");
const QUERY_TIMEOUT_MS = 3000;
/** Los vectores más recientes que se comparan por búsqueda (≈ 4,6 MB por 3 000 × 384). */
const MAX_VECTORS = 20000;
const CANDIDATES = 30;

export type ChatHit = { chunk: ChunkRow };
export type ChatSearchResult = { mode: "semantic" | "text_only"; hits: ChunkRow[] };

export async function searchChats(access: Access, query: string, limit = SEARCH_MAX_RESULTS): Promise<ChatSearchResult> {
  const q = query.trim();
  if (!q) return { mode: "text_only", hits: [] };
  const tsq = lexicalQuery(q);
  const model = currentEmbeddingModel();

  const lexicalP = tsq ? lexicalSearch(access, tsq, CANDIDATES) : Promise.resolve([] as ChunkRow[]);
  const vectorP: Promise<string[] | null> = (async () => {
    if (!model) return null;
    const r = await embedForOrg(access.organizationId, "query", [q], { timeoutMs: QUERY_TIMEOUT_MS });
    if (!r.ok) {
      log.warn("sin embedding de la pregunta: solo búsqueda por texto", { error: r.error });
      return null;
    }
    const rows = await visibleVectors(access, model, MAX_VECTORS);
    const min = getEnv().KB_DOCS_MIN_SIMILARITY;
    const qv = r.vectors[0]!;
    const scored: { id: string; s: number }[] = [];
    for (const row of rows) {
      const s = dot(qv, Float32Array.from(row.embedding));
      if (s >= min) scored.push({ id: row.id, s });
    }
    return scored.sort((a, b) => b.s - a.s).slice(0, CANDIDATES).map((x) => x.id);
  })().catch((err) => {
    log.warn("falló la búsqueda por similitud en chats", { err });
    return null;
  });

  const [lexical, vector] = await Promise.all([lexicalP, vectorP]);
  const order = fuseRrf([lexical.map((h) => h.id), vector ?? []]).slice(0, limit);
  const known = new Map(lexical.map((h) => [h.id, h]));
  const missing = order.filter((id) => !known.has(id));
  for (const h of await chunksByIds(access, missing)) known.set(h.id, h);
  const hits = order.map((id) => known.get(id)).filter((h): h is ChunkRow => Boolean(h));
  return { mode: vector === null ? "text_only" : "semantic", hits };
}

export { snippet };
