/**
 * PR C — Controles del agente (reglas puras, sin base de datos).
 *
 * Tres perillas por agente, como las de Meta:
 *  - Temas que NO toca: la persona los escribe en sus palabras. El modelo los
 *    recibe en el prompt y, además, un detector léxico determinista traspasa
 *    el chat a una persona si el cliente los menciona (el prompt solo no basta).
 *  - Horario en que contesta: siempre, solo con el negocio cerrado o solo con
 *    el negocio abierto (el horario del negocio vive en «Mensajes automáticos»).
 *  - A quién atiende: todos, solo contactos nuevos o solo los que llegan de un anuncio.
 */

export const MAX_AVOID_TOPICS = 10;
export const MAX_AVOID_TOPIC_LENGTH = 100;

export const AUDIENCES = ["all", "new", "ads"] as const;
export type AgentAudience = (typeof AUDIENCES)[number];

export const HOURS_MODES = ["always", "closed", "open"] as const;
export type AgentHoursMode = (typeof HOURS_MODES)[number];

export type AgentControls = {
  avoidTopics: string[];
  audience: AgentAudience;
  hours: AgentHoursMode;
};

export const DEFAULT_CONTROLS: AgentControls = { avoidTopics: [], audience: "all", hours: "always" };

export const AUDIENCE_LABEL: Record<AgentAudience, string> = {
  all: "Todos los contactos",
  new: "Solo contactos nuevos",
  ads: "Solo quienes llegan de un anuncio",
};

export const HOURS_LABEL: Record<AgentHoursMode, string> = {
  always: "A toda hora",
  closed: "Solo con el negocio cerrado",
  open: "Solo con el negocio abierto",
};

/** Limpia la lista: sin vacíos, sin repetidos, con topes. */
export function normalizeTopics(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const t = v.replace(/\s+/g, " ").trim().slice(0, MAX_AVOID_TOPIC_LENGTH);
    const k = foldText(t);
    if (!t || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= MAX_AVOID_TOPICS) break;
  }
  return out;
}

export function normalizeControls(raw: unknown): AgentControls {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    avoidTopics: normalizeTopics(r.avoidTopics),
    audience: (AUDIENCES as readonly unknown[]).includes(r.audience) ? (r.audience as AgentAudience) : "all",
    hours: (HOURS_MODES as readonly unknown[]).includes(r.hours) ? (r.hours as AgentHoursMode) : "always",
  };
}

export function sameControls(a: AgentControls, b: AgentControls): boolean {
  return (
    a.audience === b.audience &&
    a.hours === b.hours &&
    a.avoidTopics.length === b.avoidTopics.length &&
    a.avoidTopics.every((t, i) => t === b.avoidTopics[i])
  );
}

/** Minúsculas y sin acentos. */
export function foldText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

const STOP = new Set([
  "para", "sobre", "como", "esto", "esta", "este", "estos", "estas", "algo", "todo", "cuando", "donde",
  "quien", "cual", "pero", "porque", "hacer", "tema", "temas", "cosa", "cosas", "ellos", "ellas", "unos", "unas",
]);

const STEM = 5;

function stems(text: string, minLen: number): string[] {
  return foldText(text)
    .split(/[^a-z0-9ñ]+/)
    .filter((w) => w.length >= minLen && !STOP.has(w))
    .map((w) => w.slice(0, STEM));
}

/**
 * ¿El cliente habla de alguno de los temas? Devuelve el tema o `null`.
 * Compara raíces (primeras 5 letras, sin acentos) para que «embarazada» y
 * «embarazo» coincidan; un tema de varias palabras pide el 75 % de ellas.
 */
export function matchAvoidedTopic(text: string, topics: string[]): string | null {
  if (!text || topics.length === 0) return null;
  const said = new Set(stems(text, 3));
  for (const topic of topics) {
    const words = stems(topic, 4);
    const needed = words.length > 0 ? words : stems(topic, 3);
    if (needed.length === 0) continue;
    const hit = needed.filter((w) => said.has(w)).length;
    if (hit / needed.length >= 0.75) return topic;
  }
  return null;
}

/** ¿El horario del agente deja que conteste ahora? */
export function hoursAllow(mode: AgentHoursMode, openNow: boolean): boolean {
  return mode === "always" || (mode === "open" ? openNow : !openNow);
}

/** ¿El agente atiende a este contacto? */
export function audienceAllows(audience: AgentAudience, facts: { hasHumanOutbound: boolean; fromAd: boolean }): boolean {
  if (audience === "all") return true;
  if (audience === "new") return !facts.hasHumanOutbound;
  return facts.fromAd;
}

/** El bloque del prompt (nada si no hay temas). */
export function avoidTopicsPrompt(topics: string[]): string | null {
  if (topics.length === 0) return null;
  return [
    "TEMAS QUE NO TOCAS (el negocio los reserva a una persona):",
    ...topics.map((t) => `- ${t}`),
    'Si el cliente pregunta o habla de alguno, no opines ni des datos: escala con {"action":"handoff","reason":"tema reservado","farewell":"..."} (en farewell, una frase breve: lo ve una persona del equipo).',
  ].join("\n");
}
