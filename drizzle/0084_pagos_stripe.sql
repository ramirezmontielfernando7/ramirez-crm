-- 051 — Pagos con Stripe (complemento OCULTO, APAGADO).
--
-- Cada negocio conecta SU cuenta de Stripe y cobra desde el chat con un link
-- de Dashfort (`/pagar/<token>`): al abrirlo se crea el cobro de Stripe con
-- tarjeta, OXXO y transferencia SPEI (o una suscripción mensual con tarjeta).
--
-- `organization_module.pagos`: el complemento; solo /platform lo enciende.
-- `stripe_credentials`: la llave secreta y el secreto del webhook, CIFRADOS
--   (con `key_version`: entran en la rotación de `credentials/maintenance.ts`).
-- `payment_link`: un link creado (monto, concepto, único o mensual) y cuántas
--   veces se abrió.
-- `payment_checkout`: cada cobro abierto en Stripe y su estado.
-- `payment_subscription`: las suscripciones mensuales que nacieron de un link.
--
-- Solo aditiva e idempotente. Revertir: scripts/sql/0084-reversa.sql.
ALTER TABLE "organization_module" ADD COLUMN IF NOT EXISTS "pagos" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stripe_credentials" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "account_id" text,
  "account_name" text,
  "livemode" boolean DEFAULT false NOT NULL,
  "secret_cipher" text NOT NULL,
  "secret_iv" text NOT NULL,
  "secret_tag" text NOT NULL,
  "secret_last4" text NOT NULL,
  "webhook_endpoint_id" text,
  "webhook_secret_cipher" text,
  "webhook_secret_iv" text,
  "webhook_secret_tag" text,
  "key_version" integer DEFAULT 1 NOT NULL,
  "status" text DEFAULT 'connected' NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "stripe_credentials_status_chk" CHECK ("status" in ('connected', 'error'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "stripe_credentials_org_uq" ON "stripe_credentials" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payment_link" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "token" text NOT NULL,
  "kind" text DEFAULT 'one_time' NOT NULL,
  "concept" text NOT NULL,
  "amount_cents" integer NOT NULL,
  "currency" text DEFAULT 'MXN' NOT NULL,
  "contact_id" text,
  "conversation_id" text,
  "created_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "active" boolean DEFAULT true NOT NULL,
  "opens" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "payment_link_org_id_uq" UNIQUE("organization_id","id"),
  CONSTRAINT "payment_link_kind_chk" CHECK ("kind" in ('one_time', 'monthly')),
  CONSTRAINT "payment_link_amount_chk" CHECK ("amount_cents" between 1000 and 100000000),
  CONSTRAINT "payment_link_concept_chk" CHECK (char_length("concept") between 1 and 120)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "payment_link_token_uq" ON "payment_link" ("token");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payment_link_org_created_idx" ON "payment_link" ("organization_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payment_checkout" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "link_id" text NOT NULL,
  "stripe_session_id" text NOT NULL,
  "stripe_url" text,
  "status" text DEFAULT 'open' NOT NULL,
  "method" text,
  "amount_cents" integer NOT NULL,
  "currency" text DEFAULT 'MXN' NOT NULL,
  "customer_email" text,
  "expires_at" timestamp,
  "paid_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "payment_checkout_status_chk" CHECK ("status" in ('open', 'awaiting', 'paid', 'failed', 'expired'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "payment_checkout_session_uq" ON "payment_checkout" ("organization_id", "stripe_session_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payment_checkout_link_idx" ON "payment_checkout" ("link_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payment_subscription" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "link_id" text,
  "stripe_subscription_id" text NOT NULL,
  "status" text NOT NULL,
  "amount_cents" integer NOT NULL,
  "currency" text DEFAULT 'MXN' NOT NULL,
  "customer_email" text,
  "current_period_end" timestamp,
  "canceled_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "payment_subscription_status_chk" CHECK (char_length("status") between 1 and 40)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "payment_subscription_stripe_uq" ON "payment_subscription" ("organization_id", "stripe_subscription_id");
--> statement-breakpoint
ALTER TABLE "stripe_credentials" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "stripe_credentials" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "aislamiento_por_organizacion" ON "stripe_credentials";
--> statement-breakpoint
CREATE POLICY "aislamiento_por_organizacion" ON "stripe_credentials"
  USING ("organization_id" = current_setting('app.org_id', true))
  WITH CHECK ("organization_id" = current_setting('app.org_id', true));
--> statement-breakpoint
ALTER TABLE "payment_link" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "payment_link" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "aislamiento_por_organizacion" ON "payment_link";
--> statement-breakpoint
CREATE POLICY "aislamiento_por_organizacion" ON "payment_link"
  USING ("organization_id" = current_setting('app.org_id', true))
  WITH CHECK ("organization_id" = current_setting('app.org_id', true));
--> statement-breakpoint
ALTER TABLE "payment_checkout" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "payment_checkout" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "aislamiento_por_organizacion" ON "payment_checkout";
--> statement-breakpoint
CREATE POLICY "aislamiento_por_organizacion" ON "payment_checkout"
  USING ("organization_id" = current_setting('app.org_id', true))
  WITH CHECK ("organization_id" = current_setting('app.org_id', true));
--> statement-breakpoint
ALTER TABLE "payment_subscription" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "payment_subscription" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "aislamiento_por_organizacion" ON "payment_subscription";
--> statement-breakpoint
CREATE POLICY "aislamiento_por_organizacion" ON "payment_subscription"
  USING ("organization_id" = current_setting('app.org_id', true))
  WITH CHECK ("organization_id" = current_setting('app.org_id', true));
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "payment_link" ADD CONSTRAINT "payment_link_org_contact_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."contact"("organization_id","id") ON DELETE SET NULL ("contact_id") ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "payment_link" ADD CONSTRAINT "payment_link_org_conversation_fk" FOREIGN KEY ("organization_id","conversation_id") REFERENCES "public"."conversation"("organization_id","id") ON DELETE SET NULL ("conversation_id") ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "payment_checkout" ADD CONSTRAINT "payment_checkout_org_link_fk" FOREIGN KEY ("organization_id","link_id") REFERENCES "public"."payment_link"("organization_id","id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "payment_subscription" ADD CONSTRAINT "payment_subscription_org_link_fk" FOREIGN KEY ("organization_id","link_id") REFERENCES "public"."payment_link"("organization_id","id") ON DELETE SET NULL ("link_id") ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
