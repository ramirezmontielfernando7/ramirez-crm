-- Primer evento confirmado de cada tipo, no primera alta del prospecto.
-- Aditiva: sin UPDATE, sin inferir el origen de los registros anteriores.
-- RLS y permisos ya pertenecen a contact. Reversa: scripts/sql/0092-reversa.sql.
ALTER TABLE "contact"
  ADD COLUMN IF NOT EXISTS "wa_agenda_synced_at" timestamp,
  ADD COLUMN IF NOT EXISTS "wa_history_synced_at" timestamp;
