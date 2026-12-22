/**
 * Excepciones justificadas del guardarraíl `tenant-query-guard.test.ts`:
 * consultas a tablas de dominio SIN `scoped()` en la misma sentencia.
 *
 * `max` es exacto (ni una de holgura). Cada motivo dice por qué hoy es seguro;
 * casi todas son "por id interno ya resuelto dentro de la organización": el id
 * no llega del usuario sin validarse antes contra su organización. En el PR 3
 * de la Fase 1 esas rutas corren dentro de `withTenant(org)` y en el PR 4 RLS
 * las acota en la BD aunque el id viniera de otra organización.
 *
 * Solo el ruteo de webhooks y el arranque son GLOBALES a propósito: ahí la
 * organización todavía no se conoce.
 */
export const TENANT_QUERY_EXCEPTIONS: Record<string, { max: number; motivo: string }> = {
  // --- Globales a propósito: aún no hay organización -------------------------
  "server/credentials/direct.ts": {
    max: 3,
    motivo:
      "Conexión directa — PR 1: /platform cuenta cuántas empresas tiene cada servidor (direct_connection por server_id, cruza organizaciones a propósito; solo el conteo). PR 2: el webhook de estado DESCUBRE la organización por el hash del token, y la revisión de cada 5 min recorre las conexiones vivas de todas las organizaciones (pool de sistema; cada una se atiende a nombre de la suya).",
  },
  "server/direct-connection/send.ts": {
    max: 1,
    motivo:
      "Conexión directa PR 3 — Al arrancar, qué organizaciones tienen dispositivo vinculado (direct_connection, solo organization_id, cruza organizaciones a propósito; pool de sistema, sin descifrar nada). La fila de cada una se retoma después a nombre de la suya.",
  },
  "server/credentials/resolve.ts": {
    max: 10,
    motivo:
      "Fase 3, PR 1 — Ruteo de webhooks: phone_number_id / waba_id (únicos), IG_ID, página y cuenta de Zernio → organización (DESCUBRE la organización, sin descifrar tokens); H25: ¿ese número o WABA ya son de OTRA organización? (excluye la propia por id).",
  },
  "server/platform-admin/organizations.ts": {
    max: 6,
    motivo:
      "Fase 3, PR 2 — El administrador de plataforma gestiona organizaciones (está POR ENCIMA de ellas): cuántas personas tiene cada una, sus Propietarios, si tiene WhatsApp conectado, sus miembros (nombre, correo, rol) y cerrar sus sesiones al suspender. Solo metadatos, nunca contenido; detrás de withPlatformAdmin (404 a todos los demás) y con el pool de sistema.",
  },
  "server/learning/index.ts": {
    max: 1,
    motivo:
      "050 — «Aprender de mis chats»: la revisión cada hora lista las organizaciones ACTIVAS con el aprendizaje encendido y sin pasada en 24 h; cruza organizaciones a propósito, pool de sistema. Cada pasada corre después a nombre de la suya (runWithOrganization).",
  },
  "server/meta-sync/daily.ts": {
    max: 2,
    motivo:
      "Campañas v2 — Sincronización diaria con Meta: lista las organizaciones ACTIVAS con número conectado y sin la lectura de hoy (salud) o sin el intento de hoy de las analíticas (PR 3); cruza organizaciones a propósito, pool de sistema. El trabajo de cada una corre después a nombre de la suya.",
  },
  "server/modules/store.ts": {
    max: 2,
    motivo:
      "Fase 3, PR 3 — Relleno al arrancar: a TODA organización sin fila de módulos le pone los de las variables de entorno (insert … select de organization where not exists). Pool de sistema, una vez por arranque, nunca pisa una fila existente. 036 PR 4 — getManyOrgModules: los módulos de las organizaciones de la lista de /platform en UNA consulta (inArray de sus ids) en vez de una por organización; solo interruptores, pool de sistema.",
  },
  "server/platform-admin/self-erase.ts": {
    max: 2,
    motivo:
      "«Borrar todos mis datos» del Propietario: lee las membresías de su propia organización y, con el pool de sistema, mira si esas personas pertenecen también a otra empresa para NO borrar su cuenta (solo ids, nunca contenido). Detrás del permiso `data.erase` (solo Propietario).",
  },
  "server/platform-admin/links.ts": {
    max: 2,
    motivo:
      "Fase 3, PR 2 — Al usar un enlace de un solo uso: de qué organización es la persona (para la bitácora y el aviso). Aún no hay sesión; el usuario lo dice el token. Auditoría UX 2026-11 (13): `createTeamLink` mira TODAS las membresías de la persona para negarse si también está en otra empresa (solo cuenta filas, nunca devuelve datos de la otra).",
  },
  "server/instagram/credentials.ts": {
    max: 1,
    motivo:
      "Un update por el id de la fila recién leída (con scoped) de la propia organización.",
  },
  "server/messenger/credentials.ts": {
    max: 1,
    motivo:
      "Un update por el id de la fila recién leída (con scoped) de la propia organización.",
  },
  "server/bot/keys.ts": {
    max: 5,
    motivo:
      "Ruteo del cerebro externo: el hash de la llave (único) DESCUBRE la organización; y el arranque liga la BOT_API_KEY a PLATFORM_ORG_ID (filas source='env', de la plataforma).",
  },
  "server/ai-connector/keys.ts": {
    max: 2,
    motivo:
      "047: el hash de la llave del conector de IA (único) DESCUBRE la organización y la persona de /api/mcp (como el cerebro externo). Auditoría 2026-11 (S-05): revokeConnectionsOfUser cierra TODAS las IA conectadas de una PERSONA cuando se restablece su contraseña (igual que sus sesiones); va por usuario, no por organización, dentro de la transacción de sistema del enlace de plataforma.",
  },
  "server/ai-connector/oauth.ts": {
    max: 6,
    motivo:
      "047 PR 3: OAuth del conector de IA: apps del registro dinámico (tabla de plataforma) y el hash del código o de la llave de renovación DESCUBRE la organización (canje, rotación, cierre de la conexión por reúso y revocación).",
  },
  "server/auth/on-signup.ts": {
    max: 1,
    motivo:
      "resolveMembership: la membresía del usuario de la sesión se busca por user_id antes de conocer su organización (es lo que la determina, H4).",
  },
  "instrumentation-node.ts": {
    max: 1,
    motivo:
      "Arranque (cleanupOrphanRuns): marca como fallidas las corridas del Laboratorio que quedaron 'running' en TODAS las organizaciones; una réplica (H24).",
  },
  "server/kb-docs/store.ts": {
    max: 1,
    motivo:
      "035 — Al arrancar (documentsToResume): ids de los documentos del agente por (re)indexar en TODAS las organizaciones, pool de sistema. El indexado de cada uno corre luego a nombre de la suya con scoped().",
  },
  "server/billing/store.ts": {
    max: 1,
    motivo:
      "048 — getManyBillingRows: la prueba gratis y el «pagado hasta» de TODAS las organizaciones para el semáforo y la columna de cobro de la lista de /platform, una lectura con el pool de sistema detrás de withPlatformAdmin. Solo fechas, nunca contenido. Lo de UNA organización va con scoped().",
  },
  "server/platform-admin/usage.ts": {
    max: 6,
    motivo:
      "036 PR 4 — listOrgsUsage: el consumo de IA del mes (ai_usage, fila total) y los topes (ai_quota) de TODAS las organizaciones para la lista de /platform, una lectura agrupada de cada tabla con el pool de sistema. 036 PR 3a: también el plan y topes propios (organization_plan) y los avisos del mes (usage_alert), igual: solo números. 047 PR 5: personas con IA conectada (ai_connection vivas) y acciones/mensajes del mes (ai_action_log), contadas por organización. Solo números; detrás de withPlatformAdmin. El detalle de UNA organización va con scoped() y RLS (runWithOrganization).",
  },
  "server/ai-settings/platform.ts": {
    max: 1,
    motivo:
      "0070 — platformEstSpendSince: gasto ESTIMADO de la plataforma (ai_usage total) sumado de TODAS las organizaciones desde un mes, para comparar con el presupuesto y los créditos. Pool de sistema; solo un número; detrás de withPlatformAdmin.",
  },
  "server/costs/report.ts": {
    max: 1,
    motivo:
      "036 PR 3b — getCostReport: tokens y costo reportado del mes (ai_usage, todas las filas del periodo) de TODAS las organizaciones en una lectura agrupada. Pool de sistema; solo números; detrás de withPlatformAdmin.",
  },
  "server/contacts-io/jobs.ts": {
    max: 1,
    motivo: "El trabajador descubre los IDs de trabajos vencidos o pendientes de todas las organizaciones; el resto pasa por scoped y RLS.",
  },
  "server/limits/daily.ts": {
    max: 1,
    motivo:
      "036 PR 3a — runLimitsCheck: lista las organizaciones activas con algún tope de almacenamiento, personas o módulos (organization_plan ⋈ organization), pool de sistema, cada 6 horas. La revisión de cada una corre luego a nombre de la suya con scoped().",
  },
  "server/usage/storage.ts": {
    max: 5,
    motivo:
      "036 PR 2 — getAllOrgsStorageUsage: el administrador de plataforma ve el almacenamiento (aprox.) de TODAS las organizaciones, una suma agrupada por organization_id en cada tabla de archivos (media_asset, knowledge_entry, team_chat_attachment, kb_document, kb_chunk). Pool de sistema; solo totales, nunca contenido. La de UNA organización (getOrgStorageUsage) sí va con scoped().",
  },
  "server/campaigns/dispatcher.ts": {
    max: 1,
    motivo:
      "Campañas v2: el programador (campaignSchedulerTick) lista las organizaciones con campañas enviando, programadas o con pausa por límite vencida, en TODAS las organizaciones (pool de sistema); el trabajo de cada una corre luego a nombre de la suya con scoped().",
  },
  "app/api/dev/wa-mock/status/route.ts": {
    max: 1,
    motivo:
      "Mock de desarrollo (404 en producción por dev-guard): busca el mensaje por wa_message_id, que es UNIQUE global, para simular el acuse de Meta.",
  },

  // --- Constructores de consulta: el llamador agrega scoped() ----------------
  "server/agenda/queries.ts": {
    max: 1,
    motivo:
      "baseQuery() devuelve el select sin where; todos sus llamadores le agregan scoped(schema.booking.organizationId, …).",
  },
  "server/team-chat/messages.ts": {
    max: 1,
    motivo:
      "selectMessages() devuelve el select sin where; todos sus llamadores le agregan scoped(schema.teamChatMessage.organizationId, …).",
  },
  "server/analytics/bot.ts": {
    max: 3,
    motivo:
      "El where es cohorte(), que devuelve scopedContacts(conversation.organizationId, …): el detector no ve dentro de la función.",
  },
  "server/auto-replies/forgotten.ts": {
    max: 1,
    motivo:
      "049: la lista de organizaciones con el aviso encendido cruza organizaciones a propósito (pool de sistema, organization.status = active); la revisión de cada una va con scoped() a nombre de la suya.",
  },
  "server/bot/ficha.ts": {
    max: 2,
    motivo:
      "El where es la variable `alcance`, construida arriba con scoped(contact.organizationId, …, eq(contact.id)).",
  },

  // --- Por id interno ya resuelto dentro de la organización -------------------
  "server/ai/pipeline.ts": {
    max: 4,
    motivo:
      "Turno del agente: carga la conversación por id (lo encoló la ingesta de esa organización) y DERIVA la organización de la fila; lo demás va por ese id.",
  },
  "server/lab/runner.ts": {
    max: 7,
    motivo:
      "Laboratorio: corre sobre la corrida/casos/conversaciones de prueba que el propio runner creó con la organización del Propietario que la lanzó.",
  },
  "server/inbox/ingest.ts": {
    max: 5,
    motivo:
      "Ingesta: updates por el id de la conversación/mensaje que la misma ingesta acaba de leer o crear con la organización ruteada.",
  },
  "server/inbox/identity.ts": {
    max: 2,
    motivo:
      "Updates por el id del contacto que se acaba de leer con scoped() en la misma función.",
  },
  "server/inbox/send.ts": {
    max: 2,
    motivo:
      "El envío lee la conversación por id y COMPARA su organización con la del llamador antes de seguir; los updates van por ese id.",
  },
  "server/inbox/lead-activity.ts": {
    max: 1,
    motivo:
      "Update del lead por el id que se acaba de leer con scoped() en la misma función.",
  },
  "server/inbox/handoff-notice.ts": {
    max: 1,
    motivo:
      "Conversación por el id que le pasa el handoff (ya validado en la organización del turno) para avisar al asignado.",
  },
  "server/agenda/service.ts": {
    max: 4,
    motivo:
      "Updates de la cita por el id de la fila leída antes con scoped() en la misma operación.",
  },
  "server/attribution/conversions.ts": {
    max: 3,
    motivo:
      "Updates del evento de conversión por el id de la fila que la función acaba de insertar para su organización.",
  },
  "server/attribution/creativo.ts": {
    max: 3,
    motivo:
      "Update/borrado del media_asset del creativo por el id que la función acaba de insertar para su organización.",
  },
  "server/whatsapp/media.ts": {
    max: 3,
    motivo:
      "Descarga de adjuntos: lee/actualiza el media_asset por el id que la ingesta creó con la organización ruteada.",
  },
  "server/whatsapp/templates.ts": {
    max: 1,
    motivo:
      "Update de la conversación por el id validado por el envío (leída antes con scoped()).",
  },
  "server/campaigns/service.ts": {
    max: 1,
    motivo:
      "Conteo de destinatarios por campaign_id de campañas que se acaban de listar con scoped() de la organización.",
  },
  "app/api/bot/handoff/route.ts": {
    max: 1,
    motivo:
      "Update por el id de la conversación leída con scoped() de la organización de la llave del cerebro externo.",
  },
  "app/api/bot/reset/route.ts": {
    max: 1,
    motivo:
      "Update por el id de la conversación leída con scoped() de la organización de la llave del cerebro externo.",
  },
};
