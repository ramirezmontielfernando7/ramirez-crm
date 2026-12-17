import type { TemplateComponentDto } from "@/lib/templates";
/** DTOs que viajan por la API interna (lado cliente). */

import type { Channel } from "@/lib/channels";
import type { TagColor, TagDto, WaConsent } from "@/lib/tags";

export type ConversationDto = {
  id: string;
  /** 014: canal de la conversacion, para el distintivo de la bandeja. */
  channel: Channel;
  contact: { id: string; name: string; phone: string | null };
  groupJid?: string | null;
  /**
   * 020: quién del equipo atiende este chat. null = sin asignar. Con
   * `handoffAt` le dice al asesor que el chat lo espera a él.
   */
  assignee: { id: string; name: string } | null;
  stageName: string | null;
  /** Color configurado de la etapa actual; null = el respaldo por nombre. */
  stageColor: TagColor | null;
  /** 0080: número oficial de la empresa por el que habla el chat (null = sin dato). */
  waNumberId: string | null;
  /** 034: lead y etapa actuales, para cambiarla desde la fila. null = sin lead. */
  leadId: string | null;
  stageId: string | null;
  /** 0089: concepto de la oportunidad ABIERTA de este contacto; null = no hay. */
  opportunityTitle: string | null;
  /** 034: etiquetas del contacto (por nombre). */
  tags: TagDto[];
  /** 034: archivada = fuera de la Bandeja principal. */
  archivedAt: string | null;
  /** 034: ¿hay algo que conteste los chats (agente encendido o cerebro externo)? Sin bot, la fila no pinta el punto de IA. */
  aiAvailable: boolean;
  aiEnabled: boolean;
  handoffAt: string | null;
  handoffReason: string | null;
  lastInboundAt: string | null;
  lastMessageAt: string | null;
  /** Para ordenar como la lista (último mensaje, o la creación si no hay) al refrescar una fila suelta. */
  createdAt: string;
  unreadCount: number;
  windowOpen: boolean;
  windowRemainingMs: number;
  /** Conexión directa (0055): el modo propio del chat; null = el de la organización. Sin el complemento siempre null. */
  connectionMode: "meta" | "directa" | "mixta" | null;
  preview: string | null;
  /** 018: el anuncio que abrió la conversación, para la marca de la lista. */
  anuncio: {
    headline: string | null;
    sourceId: string | null;
    /** `post` si fue una publicación y no un anuncio. */
    sourceType: string | null;
  } | null;
  /**
   * 041: la campaña masiva del chat. `pending` = la inició y el contacto no
   * ha respondido (vive en «Campañas»); `replied` = respondió («Respondió a
   * campaña X»). `name` null = la campaña ya no existe.
   */
  campaign: { state: "pending" | "replied"; name: string | null } | null;
};

/** 018 — De qué anuncio llegó un contacto, como lo ve la bandeja. */
export type AnuncioDto = {
  sourceId: string | null;
  sourceType: string | null;
  /** Solo https. */
  sourceUrl: string | null;
  headline: string | null;
  body: string | null;
  mediaType: string | null;
  /** Imagen del creativo, servida por `/api/media/{id}`. */
  imageAssetId: string | null;
  /** Si Meta mandó identificador de clic. El valor no sale del servidor. */
  hasCtwaClid: boolean;
  capturedAt: string;
};

/** 008 — Adjunto de un mensaje, para previsualización en el hilo. */
export type MessageMediaDto = {
  assetId: string;
  kind:
    | "image"
    | "video"
    | "audio"
    | "document"
    | "sticker"
    | "location"
    | "contacts";
  mimeType: string | null;
  fileName: string | null;
  fileSize: number | null;
  caption: string | null;
  fetchStatus: "available" | "pending" | "failed";
  /** Nota de voz: su texto, cuando ya se transcribió. */
  transcript?: string | null;
  /** location {latitude, longitude, name?, address?} / contacts (subset). */
  payload: unknown;
};

export type CustomerReactionDto = { direction: "in" | "out"; emoji: string };
export type MessageReplyDto = {
  id: string;
  direction: "in" | "out";
  type: string;
  preview: string;
};

export type MessageDto = {
  /** Solo en eventos en vivo; el historial resuelve el contenido. */
  hasQuote?: true;
  reactions?: CustomerReactionDto[];
  replyTo?: MessageReplyDto | null;
  groupSender?: string | null;
  groupSenderId?: string | null;
  id: string;
  conversationId: string;
  direction: "in" | "out";
  type: string;
  text: string | null;
  status: "pending" | "sent" | "delivered" | "read" | "failed";
  /** Motivo del fallo en lenguaje llano cuando status = "failed". */
  error: string | null;
  aiGenerated: boolean;
  /** 008 — Origen del saliente (en entrantes viene 'operator' y se ignora). */
  origin: "ai" | "operator" | "manual" | "template";
  /** 047 — «Enviado por IA»: la IA conectada de una persona (conector MCP). */
  viaAiConnector?: boolean;
  /** El nombre de esa IA («Joe»); null = «Asistente». */
  aiSenderName?: string | null;
  /** 049 — mensaje automático sin IA (bienvenida / fuera de horario). */
  autoKind?: "welcome" | "away" | null;
  media: MessageMediaDto | null;
  createdAt: string;
};

export type TemplateDto = {
  id: string;
  name: string;
  language: string;
  category: string;
  body: string;
  status: "draft" | "pending" | "approved" | "rejected";
  rejectionReason: string | null;
  /** Campañas v2 (PR 1): lo completo de Meta y si se puede enviar hoy. */
  components: TemplateComponentDto[] | null;
  metaStatus: string | null;
  pausedReason: string | null;
  qualityScore: string | null;
  categoryChange: { from: string; to: string; at: string } | null;
  /** Meta avisó un cambio de categoría que todavía no ocurre (`at` = desde cuándo). */
  upcomingCategory: { from: string; to: string; at: string | null } | null;
  hasHeaderImage: boolean;
  sendable: boolean;
  unsendableReason: string | null;
  syncedAt: string | null;
};

export type StageDto = {
  id: string;
  name: string;
  position: number;
  kind: "open" | "won" | "lost";
  /** Color de la paleta (`TAG_COLORS`); null = el respaldo por nombre. */
  color?: TagColor | null;
};

/** Un dato de la ficha. Escalar a propósito: ver `server/bot/ficha`. */
export type FichaValue = string | number | boolean;

/**
 * Ficha de calificación del lead. Claves libres: cada negocio califica
 * distinto, así que las define quien pregunta —el agente o el dueño— y el CRM
 * no las cablea.
 */
export type FichaDto = Record<string, FichaValue>;

export type ContactDto = {
  id: string;
  name: string;
  /** null en contactos que llegaron solo con BSUID (003). */
  phone: string | null;
  notes: string | null;
  /** Sincronización confirmada. Ausente no significa que nunca se sincronizara. */
  coexistence?: "agenda" | "historial" | "ambos";
  /** Etapa del embudo del lead asociado; null si el contacto no tiene lead. */
  stageName: string | null;
  archivedAt: string | null;
  prospectStatus?: "disabled" | "trashed" | null;
  /** De dónde salió el prospecto, capturada o deducida. */
  source?: SourceDto;
  /** Prioridad del lead asociado; null si nadie la fijó. */
  priority?: PriorityValue | null;
  /** Lo que se sabe del lead. `{}` mientras nadie haya calificado. */
  ficha?: FichaDto;
  /** 021 — consentimiento para mensajes masivos (solo `opt_in` entra a campañas). */
  waConsent?: WaConsent;
  waConsentSource?: string | null;
  waConsentAt?: string | null;
  /** 038 (PR 6) — Meta avisó 131050: dejó de recibir promociones (campañas de marketing lo omiten). */
  waMarketingOptOutAt?: string | null;
  /** 021 — etiquetas del contacto. */
  tags?: TagDto[];
  /** Quién lo atiende (lista de Contactos); null = sin asignar. */
  assignee?: { id: string; name: string } | null;
  /** Último mensaje del chat de la empresa (lista de Contactos). */
  lastMessageAt?: string | null;
};

/* ============================================================
 * Bitácora de etapas
 * ============================================================ */

/** Por qué se perdió un trato: la CLAVE de un motivo de la organización
 *  (`loss_reason.key`; editables en Ajustes → Operación CRM). Los seis de
 *  siempre conservan su clave. */
export type LossReason = string;

/** Los motivos con los que nace toda organización. «otro» no se puede quitar:
 *  el sistema lo usa al reubicar tratos. */
export const DEFAULT_LOSS_REASONS: readonly { key: string; label: string }[] = [
  { key: "precio", label: "Le pareció caro" },
  { key: "no_es_perfil", label: "No era el perfil" },
  { key: "sin_presupuesto", label: "Sin presupuesto ahora" },
  { key: "eligio_otro", label: "Se fue con otro" },
  { key: "nunca_contesto", label: "Nunca contestó" },
  { key: "otro", label: "Otro" },
];

export const LOSS_REASON_LABEL: Record<string, string> = Object.fromEntries(
  DEFAULT_LOSS_REASONS.map((r) => [r.key, r.label])
);

/** Un motivo de pérdida tal como lo ve la pantalla. */
export type LossReasonDto = { id: string; key: string; label: string; active: boolean };

/** Quién provocó un movimiento de etapa. */
export type StageChangeSource = "dueno" | "bot" | "sistema" | "migracion";

/* ============================================================
 * Fuente del prospecto
 * ============================================================ */

export type SourceValue =
  | "anuncio"
  | "organico"
  | "referido"
  | "conocido"
  | "otro";

export type SourceDto = {
  /** "desconocida" cuando nadie la capturó y no se pudo deducir. */
  value: SourceValue | "desconocida";
  /** `deducida` = la infirió el sistema; `capturada` = la puso el dueño. */
  source: "capturada" | "deducida";
};

/* ============================================================
 * Prioridad del lead
 * ============================================================ */

/** La fija el dueño; NULL = nadie la ha decidido (no es "media"). */
export type PriorityValue = "alta" | "media" | "baja";
