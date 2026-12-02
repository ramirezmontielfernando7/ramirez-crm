import { z } from "zod";
import type { schema } from "@/lib/db";
import { DEFAULT_CONTROLS, MAX_AVOID_TOPICS, MAX_AVOID_TOPIC_LENGTH, AUDIENCES, HOURS_MODES, normalizeControls, sameControls, type AgentControls } from "@/lib/agent-controls";
import { ALL_DOC_SOURCES, MAX_SOURCE_GROUPS, normalizeDocSources, sameDocSources, type DocSources } from "@/lib/kb-docs";

/**
 * 031 — La forma ÚNICA de la configuración de un agente (`agent.draft` y
 * `agent.published`). Nadie lee ni escribe ese JSON sin pasar por aquí.
 *
 * Límites iguales a los del `putSchema` histórico de `/api/agent/profile`.
 * Un texto vacío se guarda como `null` (no configurado); un nombre de
 * presentación `null` = el agente no se presenta con un nombre propio.
 */

type AgentProfile = typeof schema.agentProfile.$inferSelect;

/** El nombre que el espejo escribe en `agent_profile` cuando no hay nombre. */
export const MIRROR_DEFAULT_NAME = "Asistente";

/** Texto opcional: ausente o vacío = `null` (no configurado). */
const optionalText = (max: number) =>
  z.preprocess(
    (v) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v),
    z.string().max(max).nullable()
  );

/**
 * 037 (PR 2) — De qué documentos lee el agente. Ausente = todos los de la
 * empresa (como antes de 037). Que los grupos existan lo valida `store.ts`
 * al guardar; al leer, un grupo que ya no existe simplemente no aporta nada.
 */
const docSourcesSchema = z
  .discriminatedUnion("mode", [
    z.object({ mode: z.literal("all") }),
    z.object({ mode: z.literal("groups"), groupIds: z.array(z.string().min(1).max(64)).max(MAX_SOURCE_GROUPS) }),
  ])
  .transform((v) => normalizeDocSources(v));

/** PR C — Controles: temas que no toca, horario y a quién atiende. */
const controlsSchema = z
  .object({
    avoidTopics: z.array(z.string().max(MAX_AVOID_TOPIC_LENGTH)).max(MAX_AVOID_TOPICS).default([]),
    audience: z.enum(AUDIENCES).default("all"),
    hours: z.enum(HOURS_MODES).default("always"),
  })
  .transform((v) => normalizeControls(v));

/** Para ESCRIBIR (lo que llega de una persona). */
export const agentConfigSchema = z.object({
  v: z.literal(1).default(1),
  displayName: z.preprocess(
    (v) => (v === undefined ? null : typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : v),
    z.string().max(60).nullable()
  ),
  tone: optionalText(500),
  greeting: optionalText(1000),
  instructions: optionalText(8000),
  escalationRules: optionalText(4000),
  useSharedKb: z.boolean().default(true),
  docSources: docSourcesSchema.default(ALL_DOC_SOURCES),
  controls: controlsSchema.default(DEFAULT_CONTROLS),
});

export type AgentConfig = {
  v: 1;
  displayName: string | null;
  tone: string | null;
  greeting: string | null;
  instructions: string | null;
  escalationRules: string | null;
  useSharedKb: boolean;
  /** 037 — De qué documentos lee (por defecto, todos los de la empresa). */
  docSources: DocSources;
  /** PR C — Temas que no toca, horario y a quién atiende. */
  controls: AgentControls;
};

/**
 * Para LEER lo guardado: tolerante (sin topes de longitud), porque el
 * backfill copia el perfil tal cual y un turno nunca debe morir por un
 * texto que ya estaba en producción.
 */
const storedConfigSchema = z.object({
  v: z.literal(1).catch(1),
  displayName: z.string().nullable().catch(null),
  tone: z.string().nullable().catch(null),
  greeting: z.string().nullable().catch(null),
  instructions: z.string().nullable().catch(null),
  escalationRules: z.string().nullable().catch(null),
  useSharedKb: z.boolean().catch(true),
  // 037 — Lo guardado antes de 037 (y versiones y snapshots viejos) no lo
  // trae: se lee como «todos los documentos de la empresa», igual que antes.
  docSources: docSourcesSchema.catch(ALL_DOC_SOURCES),
});

export function parseStoredConfig(raw: unknown): AgentConfig | null {
  if (raw === null || raw === undefined) return null;
  const parsed = storedConfigSchema.safeParse(raw);
  // PR C — Lo guardado antes no trae `controls`: se lee como todo abierto.
  const controls = normalizeControls((raw as { controls?: unknown }).controls);
  return parsed.success ? ({ ...parsed.data, controls } as AgentConfig) : null;
}

export function emptyConfig(): AgentConfig {
  return {
    v: 1,
    displayName: null,
    tone: null,
    greeting: null,
    instructions: null,
    escalationRules: null,
    useSharedKb: true,
    docSources: ALL_DOC_SOURCES,
    controls: DEFAULT_CONTROLS,
  };
}

/** Lo que recibe el prompt del agente (y el texto del juez). */
export type AgentPromptConfig = {
  name: string | null;
  tone: string | null;
  instructions: string | null;
  escalationRules: string | null;
  greeting: string | null;
  /** PR C — Temas que no toca (el prompt solo los añade si hay). */
  avoidTopics?: string[];
};

export function toPromptConfig(c: AgentConfig): AgentPromptConfig {
  return {
    name: c.displayName,
    tone: c.tone,
    instructions: c.instructions,
    escalationRules: c.escalationRules,
    greeting: c.greeting,
    avoidTopics: c.controls?.avoidTopics ?? [],
  };
}

/** Adaptador para quien todavía tiene la fila de `agent_profile`. */
export function profileToPromptConfig(p: AgentProfile): AgentPromptConfig {
  return {
    name: p.name,
    tone: p.tone,
    instructions: p.instructions,
    escalationRules: p.escalationRules,
    greeting: p.greeting,
  };
}

/** La config que equivale a un `agent_profile` (backfill y reconciliación). */
export function configFromProfile(p: Pick<AgentProfile, "name" | "tone" | "instructions" | "escalationRules" | "greeting">): AgentConfig {
  return {
    v: 1,
    displayName: p.name,
    tone: p.tone,
    greeting: p.greeting,
    instructions: p.instructions,
    escalationRules: p.escalationRules,
    useSharedKb: true,
    docSources: ALL_DOC_SOURCES,
    controls: DEFAULT_CONTROLS,
  };
}

/** Lo que el espejo escribe en `agent_profile` para una config publicada. */
export function mirrorFields(c: AgentConfig) {
  return {
    name: c.displayName ?? MIRROR_DEFAULT_NAME,
    tone: c.tone,
    instructions: c.instructions,
    escalationRules: c.escalationRules,
    greeting: c.greeting,
  };
}

export function sameConfig(a: AgentConfig, b: AgentConfig): boolean {
  return (
    a.displayName === b.displayName &&
    a.tone === b.tone &&
    a.greeting === b.greeting &&
    a.instructions === b.instructions &&
    a.escalationRules === b.escalationRules &&
    a.useSharedKb === b.useSharedKb &&
    sameDocSources(a.docSources, b.docSources) &&
    sameControls(a.controls, b.controls)
  );
}

/** Texto del comportamiento para el juez del Laboratorio. */
export function behaviorText(c: AgentPromptConfig): string {
  return [
    `Nombre: ${c.name ?? "(sin nombre propio)"}`,
    c.tone ? `Tono: ${c.tone}` : null,
    c.instructions ? `Instrucciones: ${c.instructions}` : null,
    c.escalationRules ? `Escalado: ${c.escalationRules}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}
