/**
 * Hook de arranque de Next. El trabajo real vive en instrumentation-node.ts
 * (import dinámico condicionado al runtime para que el bundler edge no
 * intente resolver dependencias de Node como `postgres`).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const {
      checkMediaDir,
      cleanupOrphanRuns,
      resumeSendingCampaigns,
      warnIfWebhookUnsigned,
    } = await import("./instrumentation-node");
    const { syncEnvBotKey } = await import("@/server/bot/keys");
    // Operación 1: el manejador de SIGTERM, lo primero (con
    // NEXT_MANUAL_SIG_HANDLE=true, la imagen la trae; src/server/shutdown.ts).
    const { installShutdownHandler } = await import("@/server/shutdown");
    installShutdownHandler();
    warnIfWebhookUnsigned();
    // DF-12: ¿la app respeta el aislamiento entre empresas (RLS)? Avisa; con
    // DB_ROLE_STRICT=true, no arranca si no.
    const { checkDbRole } = await import("@/server/db-role-check");
    await checkDbRole();
    // Fase 3: antes que nada que lea credenciales (rotación de la llave y
    // secretos de Zernio en claro → cifrados). Nunca tumba el arranque.
    const { credentialMaintenanceOnBoot } = await import("@/server/credentials/maintenance");
    await credentialMaintenanceOnBoot();
    // Fase 3, PR 3: cada organización sin fila de módulos recibe los del
    // entorno ANTES de reanudar campañas o atender nada.
    const { backfillOrgModules } = await import("@/server/modules/store");
    await backfillOrgModules();
    await checkMediaDir();
    const { startErasedFilesRecovery } = await import("@/server/platform-admin/self-erase");
    startErasedFilesRecovery();
    await cleanupOrphanRuns();
    await resumeSendingCampaigns();
    // Conexión directa (PR 3): los mensajes «En cola» salen a su hora; lo
    // que un reinicio dejó a medias se da por fallido sin reenviar.
    const { resumeDirectQueue } = await import("@/server/direct-connection/send");
    await resumeDirectQueue();
    // DF-13: envíos por Meta que un reinicio dejó a medias → «no se sabe si
    // llegó» (al arrancar y cada 10 min; nada se reenvía solo).
    const { startInterruptedSendsRecovery } = await import("@/server/inbox/interrupted");
    startInterruptedSendsRecovery();
    // H2: la BOT_API_KEY de la variable queda ligada a PLATFORM_ORG_ID.
    await syncEnvBotKey();
    // DF-03: webhooks guardados y no procesados (un contenedor que se cayó a
    // medias, una falla de la base): se retoman al arrancar y cada 15 s.
    const { startWebhookInboxWorker } = await import("@/server/webhooks/inbox");
    startWebhookInboxWorker();
    // Contactos → Importar: retoma también si se cerró el navegador o se reinició el servidor.
    const { startContactImportWorker } = await import("@/server/contacts-io/jobs");
    startContactImportWorker();
    // Fase 3: eventos sin organización, 7 días (al arrancar y cada hora).
    const { startUnroutedPurge } = await import("@/server/webhooks/unrouted");
    await startUnroutedPurge();
    // Campañas v2: salud del número y plantillas de Meta, una vez al día por
    // organización (revisa cada hora; no frena el arranque).
    const { startDailyMetaSync } = await import("@/server/meta-sync/daily");
    startDailyMetaSync();
    // 036 (PR 3a): avisos de consumo que crecen solos (almacenamiento por la
    // multimedia entrante), cada 6 horas; no frena el arranque.
    const { startLimitsCheck } = await import("@/server/limits/daily");
    startLimitsCheck();
    // 049: aviso de chats que un cliente dejó sin respuesta, cada 5 minutos.
    const { startForgottenChatsCheck } = await import("@/server/auto-replies/forgotten");
    startForgottenChatsCheck();
    // 050: «Aprender de mis chats», una pasada al día por organización que lo
    // tiene encendido (revisa cada hora; no frena el arranque).
    const { startDailyLearning } = await import("@/server/learning");
    startDailyLearning();
    // Conexión directa (PR 2): estado del dispositivo vinculado, cada 5 minutos.
    const { startDirectConnectionCheck } = await import("@/server/direct-connection/link");
    startDirectConnectionCheck();
    // 035: documentos del agente que quedaron en cola o sin vectores (solo
    // con KB_DOCS; no frena el arranque).
    const { resumeKbIndexing } = await import("@/server/kb-docs/indexer");
    void resumeKbIndexing();
    // 052: chats indexados para buscar por significado (al arrancar y cada
    // 2 minutos; no frena el arranque).
    const { startChatIndexer } = await import("@/server/chat-search/indexer");
    startChatIndexer();
    if (process.env.FCM_SERVICE_ACCOUNT_JSON?.trim()) {
      const { startMobilePushPurge } = await import("@/server/mobile-push/purge");
      startMobilePushPurge();
    }
  }
}
