-- 054 — El chat de origen de cada ficha del embudo (ADITIVA, idempotente).
--
-- `lead.conversation_id` (NULL permitido): la conversación donde nació la ficha,
-- para que «Abrir conversación» vuelva a ESE chat. Las fichas anteriores quedan
-- en NULL (no se inventa origen) y siguen abriendo el chat de la empresa.
-- FK compuesta (organización, chat) como el resto; si el chat se borra, NULL.
-- `lead` ya tiene RLS: la columna nueva no necesita política. Revertir:
-- scripts/sql/0088-reversa.sql.
ALTER TABLE "lead" ADD COLUMN IF NOT EXISTS "conversation_id" text;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_org_conversation_fk' AND conrelid = '"lead"'::regclass) THEN
    ALTER TABLE "lead" ADD CONSTRAINT "lead_org_conversation_fk" FOREIGN KEY ("organization_id", "conversation_id") REFERENCES "conversation" ("organization_id", "id") ON DELETE SET NULL ("conversation_id");
  END IF;
END $$;
