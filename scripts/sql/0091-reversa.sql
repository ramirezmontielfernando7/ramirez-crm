-- Reversa excepcional y manual. NO hacer downgrade con bajas activas:
-- una app antigua ignoraría esas bajas y volvería a incluirlas en campañas.
-- Primero detener envíos, respaldar y conciliar todas las bajas con el dueño.
-- La reversa borra la trazabilidad; restaurar la copia si se necesitara.
BEGIN;
SET LOCAL row_security = off; -- si RLS ocultase bajas, fallar en lugar de omitirlas
LOCK TABLE contact IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM contact WHERE trashed_by_action IS NOT NULL
     OR prospect_paused_by_action IS NOT NULL OR prospect_trashed_by_action IS NOT NULL) THEN
    RAISE EXCEPTION 'Hay bajas activas: no es seguro revertir';
  END IF;
END $$;
ALTER TABLE contact DROP COLUMN trashed_by_action, DROP COLUMN prospect_paused_by_action,
  DROP COLUMN prospect_trashed_by_action;
DROP TABLE contact_import_member;
DROP TABLE contact_import_batch;
DROP TABLE contact_bulk_action;
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1797638400000;
COMMIT;
