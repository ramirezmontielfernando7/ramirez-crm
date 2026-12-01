-- 050 (PR A) — Aprender de mis chats. Lo aprendido vive en `kb_entry` (lo que
-- ya lee el agente): de dónde salió y si espera la confirmación del dueño.
ALTER TABLE "kb_entry" ADD COLUMN IF NOT EXISTS "origin" text NOT NULL DEFAULT 'manual';
--> statement-breakpoint
ALTER TABLE "kb_entry" ADD COLUMN IF NOT EXISTS "status" text NOT NULL DEFAULT 'active';
--> statement-breakpoint
ALTER TABLE "kb_entry" ADD COLUMN IF NOT EXISTS "learned_count" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "kb_entry" ADD COLUMN IF NOT EXISTS "learned_at" timestamp;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "kb_entry" ADD CONSTRAINT "kb_entry_origin_check" CHECK ("origin" IN ('manual', 'learned'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "kb_entry" ADD CONSTRAINT "kb_entry_status_check" CHECK ("status" IN ('active', 'pending'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
-- Estado del aprendizaje de cada organización (una fila).
CREATE TABLE IF NOT EXISTS "ai_learning" (
  "organization_id" text PRIMARY KEY REFERENCES "organization"("id") ON DELETE CASCADE,
  "enabled" boolean NOT NULL DEFAULT false,
  "status" text NOT NULL DEFAULT 'idle' CHECK ("status" IN ('idle', 'running', 'failed')),
  "progress_done" integer NOT NULL DEFAULT 0,
  "progress_total" integer NOT NULL DEFAULT 0,
  "learned_total" integer NOT NULL DEFAULT 0,
  "last_error" text,
  -- Hasta qué mensaje se leyó (las pasadas diarias solo leen lo nuevo).
  "watermark_at" timestamp,
  "last_run_at" timestamp,
  "started_at" timestamp,
  "updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "ai_learning" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ai_learning" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "aislamiento_por_organizacion" ON "ai_learning";
--> statement-breakpoint
CREATE POLICY "aislamiento_por_organizacion" ON "ai_learning"
  USING ("organization_id" = current_setting('app.org_id', true))
  WITH CHECK ("organization_id" = current_setting('app.org_id', true));
