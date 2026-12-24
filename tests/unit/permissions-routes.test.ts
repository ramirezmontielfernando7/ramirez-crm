import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Permission } from "@/lib/auth/permissions";

/**
 * 020 — Cada ruta protegida devuelve 403 al rol que no tiene el permiso, en
 * el SERVIDOR, antes de tocar nada. Y ninguna ruta nueva puede nacer sin que
 * alguien decida en qué lista va (test de cobertura al final).
 */

const state = vi.hoisted(() => ({
  session: {
    userId: "usr_asesor",
    organizationId: "org_a",
    role: "asesor",
    access: { organizationId: "org_a", userId: "usr_asesor", seesAll: false },
  },
  dbTouched: false,
}));

vi.mock("@/lib/auth/session", () => ({
  UnauthorizedError: class UnauthorizedError extends Error {},
  requireSession: async () => state.session,
  getSessionOrNull: async () => state.session,
}));

// Si una ruta protegida llegara a la BD sería un 403 que llega tarde: el test
// lo detecta porque cualquier uso de la BD marca `dbTouched`.
vi.mock("@/lib/db", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...original,
    getDb: () => {
      state.dbTouched = true;
      throw new Error("la ruta tocó la BD antes de validar el permiso");
    },
  };
});

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
type Handler = (...args: unknown[]) => Promise<Response>;

/** Rutas con permiso de rol. La llave es la carpeta bajo `src/app/api`. */
const PROTEGIDAS: [string, Method, Permission][] = [
  // Configuración: solo el Propietario.
  ["settings/branding", "PUT", "settings.manage"],
  // Fase D: la apariencia de toda la organización (lo personal es una cookie).
  ["settings/appearance", "PUT", "settings.manage"],
  // 047 PR 3: el Propietario decide si su equipo conecta su IA.
  ["settings/ai-connector", "GET", "settings.manage"],
  ["settings/ai-connector", "PUT", "settings.manage"],
  ["settings/ai-connector/activity", "GET", "settings.manage"],
  // La creación, administración y lectura se comprueban también en la Bandeja.
  ["payments/permissions", "GET", "users.manage"],
  ["payments/permissions", "PUT", "users.manage"],
  ["payments", "GET", "payments.read"],
  ["payments/spei", "GET", "payments.read"],
  ["payments/spei", "POST", "payments.read"],
  ["payments/links", "POST", "payments.create"],
  ["payments/refresh", "POST", "payments.manage"],
  ["payments/links/[id]", "PATCH", "payments.manage"],
  ["payments/connection", "PUT", "payments.manage"],
  ["payments/connection", "DELETE", "payments.manage"],
  ["conversations/[id]/payment-link", "GET", "payments.read"],
  ["conversations/[id]/payment-link", "POST", "payments.create"],
  // 047: el enlace de subida que pide la IA sube a la Biblioteca como la pantalla.
  ["ai-connector/upload-links/[token]/files", "POST", "knowledge.manage"],
  ["ai-connector/upload-links/[token]/close", "POST", "knowledge.manage"],
  ["settings/branding/favicon", "PUT", "settings.manage"],
  ["settings/branding/favicon", "DELETE", "settings.manage"],
  ["settings/whatsapp", "GET", "settings.manage"],
  ["settings/whatsapp", "PUT", "settings.manage"],
  // 0080: nombrar y quitar un número oficial.
  ["settings/whatsapp/numbers/[phoneNumberId]", "PATCH", "settings.manage"],
  ["settings/whatsapp/numbers/[phoneNumberId]", "DELETE", "settings.manage"],
  // Tech Provider (PR 1): cierre de «Conectar con Facebook».
  ["settings/whatsapp/embedded-signup", "POST", "settings.manage"],
  // Conexión directa (PR 3): límites de envío (Propietario; delegable).
  ["settings/direct-connection/limits", "GET", "direct_connection.limits"],
  ["settings/direct-connection/limits", "PUT", "direct_connection.limits"],
  ["settings/whatsapp/test", "POST", "settings.manage"],
  ["settings/webhook", "GET", "settings.manage"],
  // 046 (PR 3): autorizar los «Mi número» del equipo (Propietario y Coordinador).
  ["settings/mi-numero", "GET", "mi_numero.manage"],
  ["settings/mi-numero", "POST", "mi_numero.manage"],
  ["settings/mi-numero/[id]", "PATCH", "mi_numero.manage"],
  ["settings/mi-numero/[id]", "DELETE", "mi_numero.manage"],
  // 046 (PR 7): supervisar los números del equipo (solo lectura de los de la empresa; pedir ver).
  ["my-number/team", "GET", "mi_numero.manage"],
  ["my-number/team/[id]/messages", "GET", "mi_numero.manage"],
  ["my-number/team/[id]/access", "POST", "mi_numero.manage"],
  // Conexión directa (PR 2): vincular por QR (Propietario o quien él delegue).
  ["settings/direct-connection", "GET", "direct_connection.link"],
  ["settings/direct-connection", "POST", "direct_connection.link"],
  ["settings/direct-connection", "DELETE", "direct_connection.link"],
  // PR 5: «Avanzado» y el modo de cada chat.
  ["settings/direct-connection/advanced", "GET", "direct_connection.limits"],
  ["settings/direct-connection/advanced", "PUT", "direct_connection.limits"],
  ["conversations/[id]/mode", "PUT", "direct_connection.mode"],
  ["settings/direct-connection/apply-all", "GET", "direct_connection.mode"],
  ["settings/direct-connection/apply-all", "POST", "direct_connection.mode"],
  ["settings/messaging", "GET", "settings.manage"],
  ["settings/messaging", "PUT", "settings.manage"],
  ["settings/advisor-new-chats", "GET", "settings.manage"],
  ["settings/advisor-new-chats", "PUT", "settings.manage"],
  ["settings/instagram", "GET", "settings.manage"],
  ["settings/instagram", "PUT", "settings.manage"],
  ["settings/messenger", "GET", "settings.manage"],
  ["settings/messenger", "PUT", "settings.manage"],
  ["settings/capi", "GET", "settings.manage"],
  ["settings/capi", "PUT", "settings.manage"],
  ["settings/capi", "DELETE", "settings.manage"],
  ["settings/capi/events", "GET", "settings.manage"],
  ["settings/zoom", "GET", "settings.manage"],
  ["settings/zoom", "PUT", "settings.manage"],
  ["settings/zoom", "DELETE", "settings.manage"],
  ["settings/zoom/test", "POST", "settings.manage"],
  ["settings/google", "GET", "settings.manage"],
  ["settings/google", "PUT", "settings.manage"],
  ["settings/google", "DELETE", "settings.manage"],
  ["settings/google/test", "POST", "settings.manage"],
  ["calendar/settings", "GET", "settings.manage"],
  ["calendar/settings", "PUT", "settings.manage"],
  ["seed/demo", "POST", "settings.manage"],
  ["seed/demo", "DELETE", "settings.manage"],
  ["onboarding", "PUT", "settings.manage"],
  // 030 (PR 4): Ajustes → Navegación (menú por rol), solo el Propietario.
  ["settings/navigation", "GET", "settings.manage"],
  ["settings/navigation", "PUT", "settings.manage"],
  ["settings/navigation", "DELETE", "settings.manage"],
  // Agente de IA, base de conocimiento y Laboratorio.
  ["agent/profile", "GET", "agent.manage"],
  ["agent/profile", "PUT", "agent.manage"],
  ["kb", "GET", "agent.manage"],
  ["kb", "POST", "agent.manage"],
  ["kb/[id]", "PATCH", "agent.manage"],
  ["kb/[id]", "DELETE", "agent.manage"],
  ["kb/size", "GET", "agent.manage"],
  ["lab/runs", "GET", "agent.manage"],
  ["lab/runs", "POST", "agent.manage"],
  ["lab/runs/[id]", "GET", "agent.manage"],
  // 031 — Laboratorio como Centro de Agentes: solo el Propietario.
  ["lab/agents", "GET", "agent.manage"],
  ["lab/agents", "POST", "agent.manage"],
  ["lab/agents/stats", "GET", "agent.manage"],
  ["lab/agents/[id]", "GET", "agent.manage"],
  ["lab/agents/[id]", "PATCH", "agent.manage"],
  ["lab/agents/[id]", "DELETE", "agent.manage"],
  ["lab/agents/[id]/draft", "PUT", "agent.manage"],
  ["lab/agents/[id]/publish", "POST", "agent.manage"],
  // 042: interruptores (por agente y general).
  ["lab/agents/[id]/pause", "PUT", "agent.manage"],
  ["agent/pause", "GET", "agent.manage"],
  ["agent/pause", "PUT", "agent.manage"],
  ["lab/agents/[id]/make-general", "POST", "agent.manage"],
  ["lab/agents/[id]/versions", "GET", "agent.manage"],
  ["lab/agents/[id]/versions/[logId]/restore", "POST", "agent.manage"],
  ["lab/preview", "POST", "agent.manage"],
  ["lab/creator", "POST", "agent.manage"],
  ["lab/review", "POST", "agent.manage"],
  // 031 (PR B) — asignación de agentes por etapa.
  ["lab/assignments", "GET", "agent.manage"],
  ["lab/assignments/[stageId]", "PUT", "agent.manage"],
  ["lab/assignments/[stageId]", "DELETE", "agent.manage"],
  // 035 — Documentos del agente (Laboratorio → Documentos).
  ["lab/learning", "GET", "agent.manage"],
  ["lab/learning", "PUT", "agent.manage"],
  ["lab/learning", "DELETE", "agent.manage"],
  ["lab/learning/run", "POST", "agent.manage"],
  ["lab/learning/website", "POST", "agent.manage"],
  ["lab/documents", "GET", "agent.manage"],
  ["lab/documents", "POST", "agent.manage"],
  ["lab/documents/[id]", "GET", "agent.manage"],
  ["lab/documents/[id]", "PATCH", "agent.manage"],
  ["lab/documents/[id]", "DELETE", "agent.manage"],
  ["lab/documents/[id]/reindex", "POST", "agent.manage"],
  // 037 — Grupos de documentos.
  ["lab/document-groups", "GET", "agent.manage"],
  ["lab/document-groups", "POST", "agent.manage"],
  ["lab/document-groups/[id]", "PATCH", "agent.manage"],
  ["lab/document-groups/[id]", "DELETE", "agent.manage"],
  // Usuarios.
  // 034: eliminar un chat para siempre; archivar (PATCH) lo ve cualquiera que vea el chat.
  ["conversations/[id]", "DELETE", "conversation.delete"],
  // 036 (PR 3a): avisos de consumo (solo el Propietario).
  ["data-export", "GET", "data.export"],
  ["data-erase", "POST", "data.erase"],
  // 049: bienvenida / fuera de horario / chats olvidados.
  ["settings/auto-replies", "GET", "settings.manage"],
  ["settings/auto-replies", "PUT", "settings.manage"],
  ["usage", "GET", "usage.read"],
  ["usage/alerts", "GET", "usage.read"],
  ["usage/alerts", "POST", "usage.read"],
  ["usage/plans", "GET", "usage.read"],
  ["usage/pace", "GET", "usage.read"],
  ["usage/plan-request", "POST", "usage.read"],
  // 053: formularios web.
  ["forms", "GET", "forms.read"],
  ["forms", "POST", "forms.manage"],
  ["forms/[id]", "PATCH", "forms.manage"],
  ["forms/[id]", "DELETE", "forms.manage"],
  ["forms/[id]/submissions", "GET", "forms.read"],
  ["settings/whatsapp/connection-request", "POST", "settings.manage"],
  // 038 (PR 1): asistente interno (solo el Propietario; 404 sin el módulo).
  ["assistant/status", "GET", "assistant.use"],
  ["assistant/notice", "POST", "assistant.use"],
  ["assistant/ask", "POST", "assistant.use"],
  ["assistant/actions", "POST", "assistant.use"],
  ["assistant/threads", "GET", "assistant.use"],
  ["assistant/threads/[id]", "GET", "assistant.use"],
  ["assistant/threads/[id]", "DELETE", "assistant.use"],
  ["assistant/threads/[id]", "PATCH", "assistant.use"],
  ["assistant/threads/bulk", "POST", "assistant.use"],
  ["settings/team", "GET", "users.read"],
  ["settings/team", "POST", "users.manage"],
  ["settings/team/[id]", "PATCH", "users.manage"],
  ["settings/team/[id]", "DELETE", "users.manage"],
  ["settings/team/[id]/link", "POST", "users.manage"],
  // Pipeline y plantillas.
  ["pipeline/stages", "POST", "pipeline.edit"],
  ["pipeline/stages/[id]", "PATCH", "pipeline.edit"],
  ["pipeline/stages/[id]", "DELETE", "pipeline.edit"],
  ["pipeline/loss-reasons", "POST", "pipeline.edit"],
  ["pipeline/loss-reasons/[id]", "PATCH", "pipeline.edit"],
  ["pipeline/loss-reasons/order", "PUT", "pipeline.edit"],
  ["quick-replies", "POST", "templates.manage"],
  ["quick-replies/[id]", "PATCH", "templates.manage"],
  ["quick-replies/[id]", "DELETE", "templates.manage"],
  ["templates", "POST", "templates.manage"],
  ["templates/sync", "POST", "templates.manage"],
  ["templates/category-seen", "POST", "templates.manage"],
  ["templates/[id]/header-image", "POST", "templates.manage"],
  // Asignación.
  ["assignments", "POST", "assignment.manage"],
  ["settings/chat-visibility", "GET", "settings.manage"],
  ["settings/chat-visibility", "PUT", "settings.manage"],
  ["settings/assignment-mode", "GET", "assignment.manage"],
  ["settings/assignment-mode", "PUT", "assignment.manage"],
  ["assignments/bulk", "POST", "assignment.manage"],
  // 021 — Etiquetas, importar/exportar y campañas.
  ["contact-tags", "POST", "tags.manage"],
  ["contact-tags/[id]", "PATCH", "tags.manage"],
  ["contact-tags/[id]", "DELETE", "tags.manage"],
  ["contact-tags/[id]/merge", "GET", "tags.manage"],
  ["contact-tags/[id]/merge", "POST", "tags.manage"],
  ["contacts/import", "POST", "contacts.import"],
  ["contacts/import", "GET", "contacts.import"],
  ["contacts/import/preview", "POST", "contacts.import"],
  ["contacts/bulk", "GET", "contacts.bulk"],
  ["contacts/bulk", "POST", "contacts.bulk"],
  ["contacts/bulk/assign", "POST", "contacts.bulk"],
  ["contacts/export", "GET", "contacts.export"],
  // Campañas v2 (PR 1): salud del número (Propietario y Coordinador).
  ["number-health", "GET", "number_health.read"],
  ["number-health", "POST", "number_health.read"],
  ["campaigns", "GET", "campaigns.manage"],
  ["campaigns", "POST", "campaigns.manage"],
  ["campaigns/preview", "POST", "campaigns.manage"],
  ["campaigns/[id]", "GET", "campaigns.manage"],
  ["campaigns/[id]", "DELETE", "campaigns.manage"],
  ["campaigns/[id]/send", "POST", "campaigns.manage"],
  ["campaigns/[id]/recipients", "GET", "campaigns.manage"],
  // Campañas v2 (PR 2)
  ["campaigns/[id]/state", "POST", "campaigns.manage"],
  ["campaigns/[id]/test", "POST", "campaigns.manage"],
  ["campaigns/alerts", "GET", "campaigns.manage"],
  ["campaigns/settings", "GET", "campaigns.manage"],
  ["campaigns/settings", "PUT", "campaigns.manage"],
  ["campaigns/metrics", "GET", "campaigns.manage"],
  ["campaigns/metrics/export", "GET", "campaigns.manage"],
  ["campaigns/audiences", "GET", "campaigns.manage"],
  ["campaigns/audiences", "POST", "campaigns.manage"],
  ["campaigns/audiences/preview", "POST", "campaigns.manage"],
  ["campaigns/audiences/[id]", "DELETE", "campaigns.manage"],
  ["campaigns/audiences/[id]/failures", "GET", "campaigns.manage"],
  ["campaigns/audiences/sample", "GET", "campaigns.manage"],
  // 022 — Resultados: el Asesor no entra, ni a los suyos.
  ["analytics/sales", "GET", "results.read"],
  ["analytics/ads", "GET", "results.read"],
  ["analytics/bot", "GET", "results.read"],
  ["analytics/hygiene", "GET", "results.read"],
  ["analytics/team", "GET", "results.all"],
  ["settings/team-sla", "GET", "results.all"],
  ["settings/team-sla", "PUT", "settings.manage"],
  // 024 — Conocimientos: mantenerlo es de Propietario y Coordinador.
  ["knowledge", "POST", "knowledge.manage"],
  ["knowledge/[id]", "PATCH", "knowledge.manage"],
  ["knowledge/[id]", "DELETE", "knowledge.manage"],
  // 040: destinos de la Biblioteca unificada (la IA además pide agent.manage dentro).
  ["knowledge/[id]/destinations", "PATCH", "knowledge.manage"],
  // 025 — Chat de equipo: crear/editar/borrar grupos (Propietario, o el
  // Coordinador con la delegación) y los ajustes de supervisión (Propietario).
  ["team-chat/groups", "GET", "team_chat.create_groups"],
  ["team-chat/groups", "POST", "team_chat.create_groups"],
  ["team-chat/groups/[id]", "PATCH", "team_chat.create_groups"],
  ["team-chat/groups/[id]", "DELETE", "team_chat.create_groups"],
  ["team-chat/settings", "GET", "team_chat.oversee"],
  ["team-chat/settings", "PUT", "team_chat.oversee"],
  // 026 — Participantes de un chat de cliente: los reparte quien reparte.
  ["contacts/[id]/participants", "POST", "assignment.manage"],
  ["contacts/[id]/participants", "DELETE", "assignment.manage"],
];

/**
 * Rutas que cualquier rol usa, pero cuyos DATOS se filtran por asignación
 * (`scopedContacts`). Su prueba vive en `assignment-scope.test.ts`.
 */
const FILTRADAS: [string, Method][] = [
  ["conversations", "GET"],
  ["conversations/unread", "GET"],
  // Fluidez PR 3: contadores de la Bandeja (los mismos filtros que la lista).
  ["conversations/counts", "GET"],
  ["conversations/[id]", "PATCH"],
  // 031 (PR B): «Atiende: …» de la conversación que se puede ver (getConversation).
  ["conversations/[id]/agent", "GET"],
  ["conversations/[id]/claim", "POST"],
  ["conversations/[id]/messages", "GET"],
  ["conversations/[id]/messages", "POST"],
  ["conversations/[id]/messages/media", "POST"],
  ["conversations/[id]/messages/[messageId]/reaction", "PUT"],
  ["conversations/[id]/messages/template", "POST"],
  // 024: enviar una entrada de Conocimientos = escribir en el chat (getConversation).
  ["conversations/[id]/messages/knowledge", "POST"],
  ["contacts", "GET"],
  ["contacts", "POST"],
  // «Número no registrado»: mismo acceso que crear un contacto y que enviar una
  // plantilla desde un chat (scopedContacts); el consentimiento lo valida el servidor.
  ["inbox/new-number/register", "POST"],
  ["inbox/new-number/open", "POST"],
  ["inbox/new-number/send", "POST"],
  ["contacts/[id]", "GET"],
  ["contacts/[id]", "PATCH"],
  ["contacts/[id]/start-conversation", "POST"],
  ["contacts/[id]/assignments", "GET"],
  // 026: la lista de participantes es del chat que se puede ver.
  ["contacts/[id]/participants", "GET"],
  // 021: etiquetar a un contacto = poder verlo (getContactById con scopedContacts).
  ["contacts/[id]/tags", "PUT"],
  ["pipeline/board", "GET"],
  ["pipeline/leads/[id]", "PATCH"],
  // 0089: abrir oportunidad = poder ver la ficha (openOpportunity con scopedContacts).
  ["pipeline/leads/[id]/opportunity", "POST"],
  ["bookings", "GET"],
  ["bookings", "POST"],
  ["bookings/[id]", "PATCH"],
  ["media/[assetId]", "GET"],
  // 022: la línea de tiempo y las notas son del contacto que se puede ver.
  ["contacts/[id]/timeline", "GET"],
  ["contacts/[id]/notes", "POST"],
  // SSE: filtra evento por evento (`server/events/visibility.ts`).
  ["events", "GET"],
];

/** Del negocio, sin datos de clientes: cualquier rol con sesión. */
const DEL_NEGOCIO: [string, Method][] = [
  // 048: aviso a todos y prueba / pago de la propia organización (sin montos).
  ["notices", "GET"],
  // 0080: los números oficiales (nombre y teléfono) para etiquetar la Bandeja.
  ["whatsapp-numbers", "GET"],
  ["agent/brain-status", "GET"],
  ["pipeline/stages", "GET"],
  ["pipeline/loss-reasons", "GET"],
  ["quick-replies", "GET"],
  ["templates", "GET"],
  // 021: la lista de etiquetas es del negocio (filtrar y etiquetar).
  ["contact-tags", "GET"],
  ["calendar/availability", "GET"],
  ["settings/branding", "GET"],
  // 022: preferencias de interfaz de quien pide (nunca de otro).
  ["preferences", "GET"],
  ["preferences", "PUT"],
  // Auditoría UX 2026-11: qué le falta a la empresa (sin datos de clientes).
  ["onboarding", "GET"],
  // 023: asistente de redacción del asesor (reescribe un borrador; no lee
  // conversaciones ni contactos). Todos los roles.
  ["writing-assist", "GET"],
  ["writing-assist", "POST"],
  // 024: Conocimientos es material del negocio: todos lo ven y lo buscan.
  ["knowledge", "GET"],
  ["knowledge/[id]", "GET"],
  ["knowledge/[id]/file", "GET"],
];

/**
 * 025 — Chat de equipo: cualquier rol, pero los DATOS se filtran por
 * MEMBRESÍA del hilo (no por asignación ni por `scope.all`): quien no
 * participa recibe 404. Su prueba vive en `team-chat-routes.test.ts`.
 */
const POR_MEMBRESIA: [string, Method][] = [
  // 053: «Pedir ayuda»: cualquier persona del equipo; solo crea, con freno por persona.
  ["support-requests", "POST"],
  ["team-chat/threads", "GET"],
  ["team-chat/threads", "POST"],
  ["team-chat/threads/[id]/messages", "GET"],
  ["team-chat/threads/[id]/messages", "POST"],
  ["team-chat/threads/[id]/messages/knowledge", "POST"],
  ["team-chat/threads/[id]/read", "POST"],
  ["team-chat/messages/[id]", "GET"],
  ["team-chat/messages/[id]", "PATCH"],
  ["team-chat/messages/[id]", "DELETE"],
  ["team-chat/messages/[id]/reactions", "PUT"],
  ["team-chat/messages/[id]/reactions", "DELETE"],
  ["team-chat/attachments/[id]", "GET"],
  ["team-chat/unread", "GET"],
  // Nombre y rol de los compañeros (sin datos de clientes).
  ["team-chat/people", "GET"],
];

/**
 * 033 — Trabajo (Tareas): cualquier rol crea y atiende LO SUYO (lo que creó o
 * tiene a su cargo); `work.manage` (Propietario y Coordinador) ve y edita lo
 * de todo el equipo. El filtro vive en `server/work/tasks.ts`; su prueba
 * contra BD real, en `tests/db/trabajo.test.ts`.
 */
const POR_AUTOR: [string, Method][] = [
  ["work/tasks", "GET"],
  ["work/tasks", "POST"],
  ["work/tasks/[id]", "PATCH"],
  ["work/tasks/[id]", "DELETE"],
  // PR 2 — Notas: sin ligar, solo de quien la escribe; ligadas a un chat,
  // de quien ve ese contacto (scopedContacts). Editar: autor o work.manage.
  ["work/notes", "GET"],
  ["work/notes", "POST"],
  ["work/notes/[id]", "GET"],
  ["work/notes/[id]", "PATCH"],
  ["work/notes/[id]", "DELETE"],
  // 046 (PR 3): «Mi número» de quien pide (la sesión decide de quién; nunca el de otro).
  ["settings/my-number", "GET"],
  ["settings/my-number", "PATCH"],
  ["settings/my-number/link", "GET"],
  ["settings/my-number/link", "POST"],
  ["settings/my-number/link", "DELETE"],
  // 046 (PR 4): los chats de MI número y «Es cliente».
  ["my-number/chats", "GET"],
  ["my-number/chats/[id]/messages", "GET"],
  ["my-number/chats/[id]/messages", "POST"],
  ["my-number/chats/[id]/messages/media", "POST"],
  ["my-number/chats/[id]/messages/knowledge", "POST"],
  ["my-number/chats/[id]/client", "POST"],
  ["my-number/chats/[id]/client", "DELETE"],
  ["my-number/chats/[id]/client", "PUT"],
  ["my-number/chats/open", "POST"],
  ["my-number/chats/[id]/ai", "PUT"],
  ["my-number/chats/[id]/overlaps", "GET"],
  ["my-number/access", "GET"],
  ["my-number/access", "POST"],
  ["my-number/access/[id]", "PATCH"],
  ["my-number/shared/[id]/messages", "GET"],
  // 047 (PR 3): cada persona conecta SU IA; la conexión nace a nombre de la sesión.
  ["oauth/authorize", "POST"],
  ["ai-connector/activity", "GET"],
  ["ai-connector/connections", "GET"],
  ["ai-connector/connections", "POST"],
  ["ai-connector/connections/[id]", "DELETE"],
  ["ai-connector/connections/[id]", "PATCH"],
];

/**
 * Fase 3, PR 2 — Solo el ADMINISTRADOR DE PLATAFORMA (`withPlatformAdmin`).
 * Cualquier otra sesión, de cualquier rol de cualquier organización, recibe
 * 404: como si la ruta no existiera.
 */
const PLATAFORMA: [string, Method][] = [
  // 048: cobro a mano, prueba gratis e interruptores de emergencia.
  ["platform/organizations/[id]/billing", "GET"],
  ["platform/organizations/[id]/billing", "PUT"],
  ["platform/organizations/[id]/billing/payments", "POST"],
  ["platform/controls", "GET"],
  ["platform/controls", "PUT"],
  ["platform/organizations", "GET"],
  ["platform/organizations", "POST"],
  ["platform/organizations/[id]/members", "GET"],
  ["platform/organizations/[id]/status", "POST"],
  ["platform/organizations/[id]/modules", "POST"],
  ["platform/organizations/[id]/usage", "GET"],
  ["platform/organizations/[id]/ai", "GET"],
  ["platform/organizations/[id]/ai", "PUT"],
  ["platform/ai-settings", "GET"],
  ["platform/ai-settings", "PUT"],
  ["platform/plans", "GET"],
  ["platform/plans", "PUT"],
  ["platform/organizations/[id]/limits", "GET"],
  ["platform/organizations/[id]/limits", "PUT"],
  ["platform/pricing", "GET"],
  ["platform/pricing", "POST"],
  ["platform/costs", "GET"],
  ["platform/costs/capacity", "GET"],
  ["platform/ai-models", "GET"],
  ["platform/ai-models/test", "POST"],
  ["platform/pricing/openrouter", "POST"],
  ["platform/users/[id]/link", "POST"],
  ["platform/audit", "GET"],
  // 053: bandeja de solicitudes de la plataforma.
  ["platform/requests", "GET"],
  ["platform/requests/[id]", "PATCH"],
  // 040: ficha de una organización, administradores y webhooks sin ruta.
  ["platform/organizations/[id]/summary", "GET"],
  ["platform/admins", "GET"],
  ["platform/webhooks", "GET"],
  ["platform/webhooks", "POST"],
  // Conexión directa (PR 1): servidores del dispositivo vinculado.
  ["platform/direct-servers", "GET"],
  ["platform/direct-servers", "POST"],
  ["platform/direct-servers/[id]", "PATCH"],
  ["platform/direct-servers/[id]", "DELETE"],
  ["platform/direct-servers/[id]/test", "POST"],
  ["platform/organizations/[id]/direct-connection", "GET"],
  ["platform/organizations/[id]/direct-connection", "PUT"],
  ["platform/organizations/[id]/direct-connection", "PATCH"],
];

/**
 * Sin sesión de usuario: tienen su propia autenticación o son públicas.
 * `account-link/` (Fase 3): el token de un solo uso ES la credencial.
 * `csp-report` (Fase 3): reportes del navegador, sin datos de nadie.
 * `mcp` (047): el conector de IA; la llave Bearer de la persona arma su sesión.
 * `pay/` (051): la página pública de un link de pago; el token del link ES la
 *   credencial (lleva la organización y 30 caracteres al azar), con freno por IP.
 * `f/` (053): el envío público de un formulario web; el token del formulario ES la
 *   credencial (lleva la organización y azar), con freno por IP y casilla trampa.
 * `oauth/register|token|revoke` (047 PR 3): OAuth público por estándar; el
 *   código de un solo uso y PKCE son la credencial.
 */
const EXENTAS_PREFIJOS = ["auth/", "bot/", "mcp", "oauth/register", "oauth/token", "oauth/revoke", "webhooks/", "dev/", "health", "branding/favicon", "account-link/", "csp-report", "pay/", "f/"];

// El login valida credenciales con Better Auth y revoke exige el Bearer firmado.
const AUTENTICACION_MOVIL = new Set(["mobile/session POST", "mobile/session/revoke POST"]);
const PUSH_MOVIL = ["mobile/push/register", "mobile/push/unregister"];


async function handler(route: string, method: Method): Promise<Handler> {
  const mod = (await import(`@/app/api/${route}/route`)) as Record<string, Handler>;
  const h = mod[method];
  if (!h) throw new Error(`${route} no exporta ${method}`);
  return h;
}

function req(method: Method): Request {
  return new Request("http://localhost/api/x", {
    method,
    headers: { "content-type": "application/json" },
    body: method === "GET" ? undefined : "{}",
  });
}

const ctx = { params: Promise.resolve({ id: "x", assetId: "x", mediaId: "x" }) };

function como(role: "asesor" | "coordinador" | "owner") {
  const userId = `usr_${role}`;
  state.session = {
    userId,
    organizationId: "org_a",
    role,
    access: { organizationId: "org_a", userId, seesAll: role !== "asesor" },
  };
}

beforeEach(() => {
  state.dbTouched = false;
  como("asesor");
});

describe("020 — un ASESOR recibe 403 en cada ruta protegida", () => {
  it.each(PROTEGIDAS)("%s %s → 403", async (route, method) => {
    const h = await handler(route, method);
    const res = await h(req(method), ctx);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("forbidden");
    expect(state.dbTouched).toBe(false);
  });
});

describe("020 — un COORDINADOR recibe 403 en lo que es solo del Propietario", () => {
  // 025: `team_chat.create_groups` sin la delegación encendida (la sesión de
  // este test no trae grants) también es solo del Propietario.
  const soloOwner = PROTEGIDAS.filter(([, , p]) =>
    ["payments.create", "payments.manage", "settings.manage", "agent.manage", "users.manage", "team_chat.oversee", "team_chat.create_groups"].includes(p)
  );
  it.each(soloOwner)("%s %s → 403", async (route, method) => {
    como("coordinador");
    const h = await handler(route, method);
    const res = await h(req(method), ctx);
    expect(res.status).toBe(403);
    expect(state.dbTouched).toBe(false);
  });
});

describe("Fase 3 — /api/platform/* responde 404 a quien no es administrador de plataforma", () => {
  it.each(PLATAFORMA)("%s %s → 404 al Propietario de una organización", async (route, method) => {
    como("owner");
    const h = await handler(route, method);
    const res = await h(req(method), ctx);
    expect(res.status).toBe(404);
    expect(state.dbTouched).toBe(false);
  });
  it("cada ruta de plataforma está envuelta en withPlatformAdmin", () => {
    for (const [route, method] of PLATAFORMA) {
      const code = readFileSync(path.join(API, route, "route.ts"), "utf8");
      expect(code, `${route} ${method}`).toMatch(new RegExp(`export const ${method} = withPlatformAdmin\\(`));
    }
  });
});

describe("020 — un asesor no puede pedir los resultados de otro", () => {
  it.each(["sales", "ads", "bot", "hygiene"])("analytics/%s?userId=otro → 403", async (b) => {
    const h = await handler(`analytics/${b}`, "GET");
    const res = await h(
      new Request(`http://localhost/api/analytics/${b}?from=2026-01-01&to=2026-01-31&userId=usr_otro`),
      ctx
    );
    expect(res.status).toBe(403);
    expect(state.dbTouched).toBe(false);
  });
});

/* ------------------------------------------------------------------ */

const API = path.resolve(import.meta.dirname, "..", "..", "src", "app", "api");

function routeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...routeFiles(full));
    else if (entry === "route.ts") out.push(full);
  }
  return out;
}

describe("020 — cobertura: ninguna ruta sin decidir su permiso", () => {
  it("cada handler exportado está en PROTEGIDAS, FILTRADAS, DEL_NEGOCIO, POR_MEMBRESIA, POR_AUTOR o es exento", () => {
    const conocidas = new Set(
      [...PROTEGIDAS, ...FILTRADAS, ...DEL_NEGOCIO, ...POR_MEMBRESIA, ...POR_AUTOR, ...PLATAFORMA].map(([r, m]) => `${r} ${m}`)
    );
    const sinDecidir: string[] = [];
    for (const file of routeFiles(API)) {
      const route = path.relative(API, path.dirname(file)).split(path.sep).join("/");
      if (EXENTAS_PREFIJOS.some((p) => route === p || route.startsWith(p))) continue;
      const code = readFileSync(file, "utf8");
      const methods = [
        ...code.matchAll(/export (?:const|async function) (GET|POST|PUT|PATCH|DELETE)\b/g),
      ].map((m) => m[1]);
      for (const method of methods) {
        if (!conocidas.has(`${route} ${method}`) && !AUTENTICACION_MOVIL.has(`${route} ${method}`) && !(method === "POST" && PUSH_MOVIL.includes(route))) sinDecidir.push(`${route} ${method}`);
      }
    }
    expect(
      sinDecidir,
      "Rutas nuevas sin permiso decidido. Agrégalas a la lista que les toca en " +
        "tests/unit/permissions-routes.test.ts (y protégelas con withAuth(..., { permission }) " +
        "o con scopedContacts):\n" +
        sinDecidir.map((r) => `  · ${r}`).join("\n")
    ).toEqual([]);
  });

  it("cada ruta PROTEGIDA declara su permiso en el código", () => {
    for (const [route, method, permission] of PROTEGIDAS) {
      const code = readFileSync(path.join(API, route, "route.ts"), "utf8");
      const start = code.search(new RegExp(`export const ${method} = withAuth\\(`));
      expect(start, `${route} ${method}`).toBeGreaterThanOrEqual(0);
      const next = code.slice(start + 10).search(/\nexport /);
      const bloque = next === -1 ? code.slice(start) : code.slice(start, start + 10 + next);
      expect(bloque, `${route} ${method}`).toContain(`permission: "${permission}"`);
    }
  });
});

it.each(PUSH_MOVIL)("%s comparte withAuth más el control de Bearer móvil", (route) => {
  const code = readFileSync(path.join(API, route, "route.ts"), "utf8");
  expect(code).toMatch(/export const POST = withAuth\(/);
});
