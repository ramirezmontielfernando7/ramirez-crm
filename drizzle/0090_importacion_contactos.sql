-- 0090. Cola temporal de Contactos, sin guardar nombres ni teléfonos en claro.
-- El CSV cifrado se sustituye por el resumen cifrado al confirmar la transacción.
CREATE TABLE IF NOT EXISTS "contact_import_job" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "actor_user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "request_id" text NOT NULL,
  "status" text NOT NULL DEFAULT 'queued',
  "counts" jsonb NOT NULL,
  "payload" jsonb,
  "attempt" integer NOT NULL DEFAULT 0,
  "available_at" timestamp NOT NULL DEFAULT now(),
  "created_at" timestamp NOT NULL DEFAULT now(),
  "expires_at" timestamp NOT NULL,
  CONSTRAINT "contact_import_status_chk" CHECK ("status" in ('queued','contacts','tags','pipeline','retry','done','failed')),
  CONSTRAINT "contact_import_request_uq" UNIQUE ("organization_id","actor_user_id","request_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "contact_import_active_uq" ON "contact_import_job" ("organization_id","actor_user_id")
  WHERE "status" NOT IN ('done','failed');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contact_import_due_idx" ON "contact_import_job" ("available_at")
  WHERE "status" NOT IN ('done','failed');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contact_import_expiry_idx" ON "contact_import_job" ("expires_at");
--> statement-breakpoint
ALTER TABLE "contact_import_job" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "contact_import_job" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "aislamiento_por_organizacion" ON "contact_import_job";
--> statement-breakpoint
CREATE POLICY "aislamiento_por_organizacion" ON "contact_import_job"
  USING ("organization_id" = current_setting('app.org_id', true))
  WITH CHECK ("organization_id" = current_setting('app.org_id', true));
