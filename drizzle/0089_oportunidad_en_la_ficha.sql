-- 055 — Los datos de la oportunidad en la ficha del embudo (ADITIVA, idempotente).
--
-- Una oportunidad es la ficha YA existente del contacto marcada como venta en
-- serio: lleva concepto, quién la abrió y cuándo, y el siguiente paso. «Abierta»
-- = `opportunity_opened_at` lleno y la etapa de la ficha sigue abierta; el
-- importe, el responsable y la etapa ya viven en la ficha y en el contacto.
-- Todas aceptan vacío: las fichas existentes no cambian. `lead` ya tiene RLS.
-- Revertir: scripts/sql/0089-reversa.sql.
ALTER TABLE "lead" ADD COLUMN IF NOT EXISTS "opportunity_title" text;
--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN IF NOT EXISTS "opportunity_opened_at" timestamp;
--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN IF NOT EXISTS "opportunity_opened_by" text;
--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN IF NOT EXISTS "next_step" text;
--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN IF NOT EXISTS "next_step_at" timestamp;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_opportunity_title_chk' AND conrelid = '"lead"'::regclass) THEN
    ALTER TABLE "lead" ADD CONSTRAINT "lead_opportunity_title_chk" CHECK ("opportunity_title" IS NULL OR char_length("opportunity_title") BETWEEN 1 AND 120);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_next_step_chk' AND conrelid = '"lead"'::regclass) THEN
    ALTER TABLE "lead" ADD CONSTRAINT "lead_next_step_chk" CHECK ("next_step" IS NULL OR char_length("next_step") BETWEEN 1 AND 200);
  END IF;
END $$;
