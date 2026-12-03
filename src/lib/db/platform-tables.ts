/**
 * Tablas de PLATAFORMA: las únicas sin `organization_id` (Fase 1 multitenant).
 *
 * Todo lo demás pertenece a una organización y lo vigila
 * `tests/unit/tenant-schema.test.ts`. Agregar aquí una tabla es una decisión
 * de seguridad: va con el motivo, y el revisor la tiene que ver.
 */
export const PLATFORM_TABLES: Readonly<Record<string, string>> = {
  user: "better-auth: una cuenta de persona; su negocio lo dice `member`",
  session: "better-auth: sesiones de login, anteriores a elegir organización",
  account: "better-auth: credenciales de login de cada `user`",
  verification: "better-auth: tokens de verificación, sin negocio",
  organization: "la raíz del tenant: ella ES la organización",
  platform_admin: "Fase 3: administradores de la plataforma, por encima de las organizaciones (solo pool de sistema)",
  platform_audit_log: "Fase 3: bitácora del administrador de plataforma; sobrevive al borrado de la organización (solo pool de sistema)",
  platform_request: "053: bandeja de solicitudes de la plataforma; la organización de origen es solo metadato (solo pool de sistema)",
  account_link_token: "Fase 3: enlaces de un solo uso para poner contraseña, antes de tener sesión (solo pool de sistema)",
  platform_ai_pricing:
    "036 PR 3: precios de IA y tipo de cambio que captura el administrador de plataforma, para estimar el costo de TODAS las organizaciones (solo pool de sistema)",
  platform_ai_defaults:
    "0070: modelos de IA por defecto de la instancia y de cada plan, y la meta de gasto de la plataforma; valen para TODAS las organizaciones (solo pool de sistema)",
  platform_setting:
    "0077: ajustes de la plataforma (el WhatsApp de contacto de «¿Necesitas más?»); vale para TODAS las organizaciones (solo pool de sistema)",
  platform_kill_switch:
    "0078 (048): interruptores de emergencia (IA, campañas, conexión directa) para TODAS las organizaciones a la vez (solo pool de sistema)",
  platform_broadcast:
    "0078 (048): aviso a todos los clientes (franja de mantenimiento o novedades); vale para TODAS las organizaciones (solo pool de sistema)",
  platform_plan_catalog:
    "0073: catálogo de planes (nombre, precio, qué incluye) que edita el administrador de plataforma; vale para TODAS las organizaciones (solo pool de sistema)",
  platform_ai_model_price:
    "0070: precio de cada modelo de IA para estimar el costo de las llamadas de todas las organizaciones (solo pool de sistema)",
  evolution_server:
    "Conexión directa PR 1: servidores del dispositivo vinculado que registra el administrador de plataforma; atienden a VARIAS organizaciones (solo pool de sistema, llave cifrada)",
  ai_oauth_client:
    "047 PR 1: apps de IA del registro dinámico de OAuth (RFC 7591); el registro ocurre antes de saber de qué organización es la persona (solo pool de sistema)",
  webhook_unrouted:
    "eventos de Meta que no se pudieron enrutar: justo no se sabe de qué organización son (solo pool de sistema, cifrados, 7 días)",
  webhook_inbox:
    "DF-03: webhooks guardados ANTES de responder, aún sin enrutar a su organización (solo pool de sistema, cifrados; se borran al procesarse)",
};
