-- Reservas de pago único y verificación de conexión; no se atribuyen filas históricas.
ALTER TABLE payment_link ADD COLUMN checkout_generation integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payment_link ADD COLUMN checkout_started_at timestamp;
--> statement-breakpoint
ALTER TABLE payment_link ADD COLUMN checkout_session_id text;
--> statement-breakpoint
ALTER TABLE stripe_credentials ADD COLUMN webhook_configured_at timestamp;
--> statement-breakpoint
ALTER TABLE stripe_credentials ADD COLUMN webhook_received_at timestamp;
--> statement-breakpoint
ALTER TABLE spei_order ADD COLUMN revision integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payment_subscription ADD COLUMN revision integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payment_checkout ADD COLUMN retired_at timestamp;
--> statement-breakpoint
-- Solo con evidencia del pago efectivo. Nunca tomar la creación como pago.
ALTER TABLE spei_order ADD COLUMN paid_at timestamptz;
