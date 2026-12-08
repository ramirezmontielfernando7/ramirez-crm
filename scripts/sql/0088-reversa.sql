-- Reversa de 0088 (chat de origen de la ficha). Solo después de volver al
-- código anterior. No borra fichas ni chats: solo quita el vínculo guardado.
BEGIN;
ALTER TABLE "lead" DROP CONSTRAINT IF EXISTS "lead_org_conversation_fk";
ALTER TABLE "lead" DROP COLUMN IF EXISTS "conversation_id";
COMMIT;
