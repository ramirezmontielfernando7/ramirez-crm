-- 053 — Bandeja de solicitudes de la plataforma (ADITIVA, idempotente).
--
-- `platform_request`: lo que los negocios piden al administrador (conexión de
-- WhatsApp, cambio de plan, ayuda) con estado nueva / en proceso / resuelta.
-- Tabla de PLATAFORMA (como `platform_audit_log`): solo el pool de sistema;
-- `source_org_id` es solo metadatos de origen, no una tabla de dominio.
-- Revertir: scripts/sql/0086-reversa.sql.
CREATE TABLE IF NOT EXISTS "platform_request" (
  "id" text PRIMARY KEY NOT NULL,
  "kind" text NOT NULL,
  "status" text DEFAULT 'new' NOT NULL,
  "source_org_id" text,
  "source_org_name" text,
  "from_user_id" text,
  "from_email" text,
  "title" text NOT NULL,
  "body" text,
  "detail" jsonb,
  "note" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  "resolved_at" timestamp,
  CONSTRAINT "platform_request_kind_chk" CHECK ("kind" IN ('connection','plan','support','other')),
  CONSTRAINT "platform_request_status_chk" CHECK ("status" IN ('new','in_progress','resolved'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_request_status_idx" ON "platform_request" ("status", "created_at");
