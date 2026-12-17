import { customAlphabet } from "nanoid";

const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
const nano = customAlphabet(alphabet, 20);

const prefixes = {
  organization: "org",
  member: "mem",
  contact: "ct",
  contactImportJob: "cij",
  conversation: "cv",
  message: "msg",
  messageReaction: "mrx",
  lead: "ld",
  stage: "stg",
  leadStageEvent: "lse",
  lossReason: "lrs",
  quickReply: "qr",
  payment: "pay",
  broadcast: "bc",
  // 047 — conector de IA
  aiConnection: "aic",
  aiToken: "ait",
  aiOauthCode: "aoc",
  aiActionLog: "aal",
  aiUploadLink: "aul",
  credentials: "cred",
  agentProfile: "agp",
  agent: "agt",
  agentPublishLog: "apl",
  kbEntry: "kb",
  template: "tpl",
  testRun: "run",
  testCase: "case",
  mediaAsset: "ma",
  // 015 — motor de agenda
  calendarSettings: "cal",
  booking: "bk",
  offeredSlot: "ofs",
  zoomCredentials: "zcred",
  // 051 — pagos con Stripe
  stripeCredentials: "scred",
  paymentLink: "plk",
  webForm: "wfm",
  formSubmission: "fsb",
  paymentCheckout: "pck",
  paymentSubscription: "psub",
  googleCredentials: "gcred",
  // 016 — atribución de anuncios
  adAttribution: "att",
  conversionEvent: "cve",
  capiSettings: "capi",
  // 020 — roles y asignación
  assignmentEvent: "cae",
  salesTeam: "team",
  assignmentBatch: "batch",
  // 021 — etiquetas y campañas
  contactTag: "tag",
  contactImportBatch: "cib",
  contactBulkAction: "cba",
  campaign: "cmp",
  campaignRecipient: "cmr",
  // 022 — línea de tiempo del chat
  activityEvent: "act",
  // 024 — Conocimientos
  knowledgeEntry: "kn",
  // 025 — chat de equipo
  teamChatThread: "tct",
  teamChatMessage: "tcm",
  teamChatAttachment: "tca",
  // 026 — participantes de chats de cliente
  participantEvent: "cpe",
  // Fase 1 multitenant — llaves del cerebro externo
  botApiKey: "bak",
  // PR 1 Fase 3
  whatsappBusinessAccount: "waba",
  webhookUnrouted: "whu",
  // Auditoría DF-03
  webhookInbox: "whi",
  // PR 2 Fase 3
  platformAudit: "pal",
  platformRequest: "prq",
  accountLinkToken: "alt",
  // Campañas v2 (PR 1)
  phoneHealth: "wph",
  // Campañas v2 (PR 2)
  audienceImport: "aud",
  // Campañas v2 (PR 4)
  navLayoutEvent: "nle",
  // 033 — Trabajo (Tareas)
  workTask: "tsk",
  workNote: "nte",
  // 038 — asistente interno
  assistantThread: "ath",
  assistantMessage: "amsg",
  conversationInsight: "cins",
  // 035 — Documentos del agente (RAG)
  kbDocument: "kbd",
  kbChunk: "kbc",
  chatChunk: "chk",
  // 037 — Grupos de documentos
  kbDocumentGroup: "kdg",
  // 036 PR 3b — precios de IA de la plataforma
  aiPricing: "aip",
  // Conexión directa (PR 1)
  evolutionServer: "evs",
  directConnection: "dcn",
  // Mi número (046)
  directNumber: "dnum",
  conversationAccess: "cacc",
  conversationAccessLog: "cavl",
  mobilePushDevice: "mpd",
  user: "usr",
  account: "acc",
} as const;

type IdKind = keyof typeof prefixes;

export function newId(kind: IdKind): string {
  return `${prefixes[kind]}_${nano()}`;
}
