-- 053 — Formularios web (ADITIVA, idempotente).
--
-- `organization_module.formularios`: el complemento; solo /platform lo enciende.
-- `web_form`: el formulario público de un negocio (`/f/<token>`).
-- `form_submission`: cada envío; el contacto y el lead los crea el código.
-- Ambas con RLS por organización. Revertir: scripts/sql/0087-reversa.sql.
ALTER TABLE "organization_module" ADD COLUMN IF NOT EXISTS "formularios" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "web_form" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "token" text NOT NULL,
  "name" text NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "button_text" text DEFAULT 'Enviar' NOT NULL,
  "success_message" text DEFAULT '¡Gracias! Te contactamos muy pronto.' NOT NULL,
  "consent_text" text,
  "stage_id" text,
  "source" text DEFAULT 'otro' NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "web_form_org_id_uq" UNIQUE ("organization_id", "id"),
  CONSTRAINT "web_form_source_chk" CHECK ("source" in ('anuncio', 'organico', 'referido', 'conocido', 'otro')),
  CONSTRAINT "web_form_name_chk" CHECK (char_length("name") between 1 and 80)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "web_form_token_uq" ON "web_form" ("token");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "web_form_org_created_idx" ON "web_form" ("organization_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "form_submission" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "form_id" text NOT NULL,
  "contact_id" text,
  "answers" jsonb NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "form_submission_org_form_fk" FOREIGN KEY ("organization_id", "form_id") REFERENCES "web_form"("organization_id", "id") ON DELETE CASCADE,
  CONSTRAINT "form_submission_org_contact_fk" FOREIGN KEY ("organization_id", "contact_id") REFERENCES "contact"("organization_id", "id") ON DELETE SET NULL ("contact_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "form_submission_form_idx" ON "form_submission" ("organization_id", "form_id", "created_at");
--> statement-breakpoint
ALTER TABLE "web_form" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "web_form" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "aislamiento_por_organizacion" ON "web_form";
--> statement-breakpoint
CREATE POLICY "aislamiento_por_organizacion" ON "web_form"
  USING ("organization_id" = current_setting('app.org_id', true))
  WITH CHECK ("organization_id" = current_setting('app.org_id', true));
--> statement-breakpoint
ALTER TABLE "form_submission" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "form_submission" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "aislamiento_por_organizacion" ON "form_submission";
--> statement-breakpoint
CREATE POLICY "aislamiento_por_organizacion" ON "form_submission"
  USING ("organization_id" = current_setting('app.org_id', true))
  WITH CHECK ("organization_id" = current_setting('app.org_id', true));
