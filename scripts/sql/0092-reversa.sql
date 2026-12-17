-- Solo tras volver al código anterior y respaldar las marcas de sincronización.
-- No elimina contactos ni cambia sus fuentes comerciales o etiquetas.
ALTER TABLE "contact"
  DROP COLUMN IF EXISTS "wa_agenda_synced_at",
  DROP COLUMN IF EXISTS "wa_history_synced_at";
