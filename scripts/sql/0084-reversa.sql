-- Reversa de 0084 (pagos con Stripe). Solo después de volver al código
-- anterior y respaldar los datos: borra los links, cobros y suscripciones
-- guardados (en Stripe quedan intactos).
BEGIN;
DROP TABLE IF EXISTS "payment_subscription";
DROP TABLE IF EXISTS "payment_checkout";
DROP TABLE IF EXISTS "payment_link";
DROP TABLE IF EXISTS "stripe_credentials";
ALTER TABLE "organization_module" DROP COLUMN IF EXISTS "pagos";
COMMIT;
