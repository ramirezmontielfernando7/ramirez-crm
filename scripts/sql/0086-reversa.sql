-- Reversa de 0086 (bandeja de solicitudes de la plataforma). Borra solo esa
-- tabla; las solicitudes originales siguen en la bitácora de plataforma.
BEGIN;
DROP TABLE IF EXISTS "platform_request";
COMMIT;
