-- Reversa de 0087 (formularios web). Solo después de volver al código
-- anterior y respaldar: borra los formularios y sus envíos. Los contactos y
-- leads que ya entraron NO se tocan.
BEGIN;
DROP TABLE IF EXISTS "form_submission";
DROP TABLE IF EXISTS "web_form";
ALTER TABLE "organization_module" DROP COLUMN IF EXISTS "formularios";
COMMIT;
