-- Permite paginar por clave estrecha antes de obtener los detalles de cada ficha.
CREATE INDEX IF NOT EXISTS "contact_active_page_idx"
ON "contact" ("organization_id", "updated_at" DESC, "id" DESC)
WHERE "archived_at" IS NULL AND "trashed_by_action" IS NULL;
