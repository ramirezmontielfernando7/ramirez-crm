-- Reversa de 0089 (oportunidad en la ficha). Solo después de volver al código
-- anterior. No borra fichas: solo quita los datos de la oportunidad.
BEGIN;
ALTER TABLE "lead" DROP CONSTRAINT IF EXISTS "lead_opportunity_title_chk";
ALTER TABLE "lead" DROP CONSTRAINT IF EXISTS "lead_next_step_chk";
ALTER TABLE "lead" DROP COLUMN IF EXISTS "opportunity_title";
ALTER TABLE "lead" DROP COLUMN IF EXISTS "opportunity_opened_at";
ALTER TABLE "lead" DROP COLUMN IF EXISTS "opportunity_opened_by";
ALTER TABLE "lead" DROP COLUMN IF EXISTS "next_step";
ALTER TABLE "lead" DROP COLUMN IF EXISTS "next_step_at";
COMMIT;
