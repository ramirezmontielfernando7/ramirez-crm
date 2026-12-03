import { isChannel, type Channel } from "@/lib/channels";
import { effectiveModules, type ModuleKey } from "@/lib/modules/registry";

/**
 * Fase 3, PR 3 — Los módulos opcionales de UNA organización.
 *
 * Antes eran banderas de despliegue para toda la instancia. Ahora cada
 * organización tiene su fila en `organization_module` (la edita el
 * administrador de plataforma) y las variables de entorno quedan solo como
 * VALOR POR DEFECTO: para las organizaciones nuevas, para el relleno al
 * arrancar y para una organización que (todavía) no tenga fila.
 *
 * Este es el ÚNICO archivo que lee `CAMPAIGNS`, `AGENDA`, `ATRIBUCION`,
 * `CHANNELS` y `CAMPAIGN_SEND_RATE` del entorno (test de vigilancia en
 * tests/unit/modules-guard.test.ts). Se leen de `process.env` directo, no por
 * `getEnv()`: preguntar si un módulo existe no puede depender de que TODO el
 * entorno valide (un turno del agente reventaba solo por consultar la agenda).
 */

/** Valores que cuentan como "encendida". Cualquier otra cosa, apagada. */
const ON_VALUES = new Set(["on", "1", "true", "si", "sí", "yes"]);

function parseOnOff(raw: string | undefined): boolean {
  return ON_VALUES.has((raw ?? "").trim().toLowerCase());
}

export const parseCampaignsFlag = parseOnOff;
export const parseAgendaFlag = parseOnOff;
export const parseAtribucionFlag = parseOnOff;

/** WhatsApp no se puede apagar: es el canal por el que existe el producto. */
export function parseChannels(raw: string | undefined): Set<Channel> {
  const enabled = new Set<Channel>(["whatsapp"]);
  for (const part of (raw ?? "").split(",")) {
    const name = part.trim().toLowerCase();
    // Cualquier canal del catálogo, no una lista escrita a mano aquí: el
    // canal siguiente solo tiene que existir en lib/channels.ts.
    if (isChannel(name)) enabled.add(name);
  }
  return enabled;
}

/** Canales que se pueden encender o apagar. WhatsApp no: siempre está. */
export const OPTIONAL_CHANNELS = ["instagram", "messenger"] as const;
export type OptionalChannel = (typeof OPTIONAL_CHANNELS)[number];

export type OrgModules = {
  campaigns: boolean;
  agenda: boolean;
  atribucion: boolean;
  /** Canales encendidos, WhatsApp siempre incluido. */
  channels: ReadonlySet<Channel>;
  /** Mensajes por segundo de las campañas (1–80). */
  campaignSendRate: number;
  /**
   * 030 (PR 4) — Módulos que nacieron para todas y ahora se pueden apagar.
   * Encendidos por defecto (no tienen variable de entorno). `lab` ya viene
   * con la dependencia aplicada: sin `agent`, `lab` es falso.
   */
  knowledge: boolean;
  lab: boolean;
  agent: boolean;
  teamChat: boolean;
  results: boolean;
  /** 030 (PR 4) — ¿El Propietario puede personalizar el menú? Apagado por defecto. */
  customNav: boolean;
  /** 033 — Tareas y Notas (dentro de «Trabajo»). Apagado por defecto. */
  trabajo: boolean;
  /** 038 — Asistente interno (premium). Apagado por defecto; solo lo enciende /platform. */
  asistente: boolean;
  /**
   * Conexión directa (PR 1) — complemento OCULTO: apagado por defecto, solo
   * lo enciende /platform. No es uno de los 13 interruptores ni cuenta para
   * el plan, y no tiene entrada en el menú.
   */
  conexionDirecta: boolean;
  /**
   * Mi número (046) — complemento OCULTO sobre la conexión directa: cada
   * persona autorizada vincula su WhatsApp. `miNumeroMax` = cuántos números
   * puede tener la organización. Solo /platform los cambia.
   */
  miNumero: boolean;
  miNumeroMax: number;
  /**
   * Conector de IA (047) — complemento OCULTO: cada persona conecta su propia
   * IA (Claude, ChatGPT…) para que actúe como ella. Solo /platform lo cambia.
   */
  conectorIa: boolean;
  /**
   * Pagos con Stripe (051) — complemento OCULTO: cada negocio conecta su
   * Stripe y cobra con links desde el chat. Solo /platform lo cambia.
   */
  pagos: boolean;
  /** Formularios web (053) — complemento OCULTO: solo /platform lo enciende. */
  formularios: boolean;
};

const DEFAULT_SEND_RATE = 10;
const MAX_SEND_RATE = 80;

/**
 * Meta admite ~80/s por número, pero un número nuevo tiene límites diarios de
 * destinatarios y la calidad cae si se dispara todo junto: 10/s es
 * conservador y se puede subir.
 */
export function parseSendRate(raw: string | number | null | undefined): number | null {
  const n = Number(raw ?? "");
  if (raw === null || raw === undefined || raw === "" || !Number.isFinite(n) || n <= 0) return null;
  return Math.min(Math.round(n), MAX_SEND_RATE) || 1;
}

/** Lo que dicen las variables de entorno: el valor por defecto. */
export function envModuleDefaults(): OrgModules {
  return {
    campaigns: parseCampaignsFlag(process.env.CAMPAIGNS),
    agenda: parseAgendaFlag(process.env.AGENDA),
    atribucion: parseAtribucionFlag(process.env.ATRIBUCION),
    channels: parseChannels(process.env.CHANNELS),
    campaignSendRate: parseSendRate(process.env.CAMPAIGN_SEND_RATE) ?? DEFAULT_SEND_RATE,
    ...NEW_MODULE_DEFAULTS,
  };
}

/** 030 (PR 4) — Lo que traen las columnas de la 0034 (sin variable de entorno). */
export const NEW_MODULE_DEFAULTS = {
  knowledge: true,
  lab: true,
  agent: true,
  teamChat: true,
  results: true,
  customNav: false,
  // 033: sin variable de entorno; lo encienden /platform o el perfil de alta.
  trabajo: false,
  // 038: premium. Sin variable de entorno ni perfil de alta: solo /platform.
  asistente: false,
  // Conexión directa: complemento oculto. Sin variable de entorno ni plan: solo /platform.
  conexionDirecta: false,
  // Mi número (046): complemento oculto sobre la conexión directa; solo /platform.
  miNumero: false,
  miNumeroMax: 0,
  // Conector de IA (047): complemento oculto; solo /platform.
  conectorIa: false,
  // Pagos con Stripe (051): complemento oculto; solo /platform.
  pagos: false,
  // Formularios web (053): complemento oculto; solo /platform.
  formularios: false,
} as const;

/**
 * 030 (PR 4) — Los módulos encendidos, con las claves del registro
 * (`src/lib/modules/registry.ts`) y las dependencias aplicadas.
 */
export function enabledModuleKeys(m: OrgModules): Set<ModuleKey> {
  const on = new Set<ModuleKey>();
  if (m.campaigns) on.add("campaigns");
  if (m.agenda) on.add("agenda");
  if (m.atribucion) on.add("atribucion");
  if (m.knowledge) on.add("knowledge");
  if (m.agent) on.add("agent");
  if (m.lab) on.add("lab");
  if (m.teamChat) on.add("team_chat");
  if (m.results) on.add("results");
  if (m.trabajo) on.add("trabajo");
  if (m.asistente) on.add("asistente");
  if (m.pagos) on.add("pagos");
  if (m.formularios) on.add("formularios");
  if (m.channels.has("instagram")) on.add("instagram");
  if (m.channels.has("messenger")) on.add("messenger");
  return effectiveModules(on);
}

/** Los canales opcionales de un conjunto, en el orden del catálogo. */
export function optionalChannelsOf(channels: ReadonlySet<Channel>): OptionalChannel[] {
  return OPTIONAL_CHANNELS.filter((c) => channels.has(c));
}
