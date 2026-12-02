-- Reversa de 0085 (búsqueda por significado en chats). Solo borra el índice
-- derivado: los mensajes originales no se tocan y se puede reconstruir.
BEGIN;
DROP TABLE IF EXISTS "chat_chunk";
COMMIT;
