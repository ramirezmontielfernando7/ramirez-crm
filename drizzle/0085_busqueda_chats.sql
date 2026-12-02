-- 052 — Búsqueda por significado en los chats (ADITIVA, idempotente).
--
-- `chat_chunk`: ventanas de mensajes seguidos de una conversación, con su
-- vector (`real[]`, el mismo modelo que los documentos; sin pgvector). Las
-- llena en segundo plano `src/server/chat-search/indexer.ts`; sin servicio de
-- embeddings queda solo la búsqueda por texto (`tsv`).
-- Revertir: scripts/sql/0085-reversa.sql.
CREATE TABLE IF NOT EXISTS "chat_chunk" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "conversation_id" text NOT NULL,
  "ordinal" integer NOT NULL,
  "content" text NOT NULL,
  "message_count" integer NOT NULL,
  "first_at" timestamp NOT NULL,
  "last_at" timestamp NOT NULL,
  "tsv" tsvector GENERATED ALWAYS AS (to_tsvector('spanish'::regconfig, translate("content", 'ÁÉÍÓÚÜáéíóúü', 'AEIOUUaeiouu'))) STORED,
  "embedding" real[],
  "embedding_model" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "chat_chunk_conv_ordinal_uq" UNIQUE ("organization_id", "conversation_id", "ordinal"),
  CONSTRAINT "chat_chunk_content_chk" CHECK (char_length("content") between 1 and 4000)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_chunk_tsv_idx" ON "chat_chunk" USING gin ("tsv");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_chunk_conv_idx" ON "chat_chunk" ("organization_id", "conversation_id", "last_at");
--> statement-breakpoint
ALTER TABLE "chat_chunk" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_chunk" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "aislamiento_por_organizacion" ON "chat_chunk";
--> statement-breakpoint
CREATE POLICY "aislamiento_por_organizacion" ON "chat_chunk"
  USING ("organization_id" = current_setting('app.org_id', true))
  WITH CHECK ("organization_id" = current_setting('app.org_id', true));
