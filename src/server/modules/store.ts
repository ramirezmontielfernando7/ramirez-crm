import { eq, inArray, notExists, sql } from "drizzle-orm";
import { getSystemDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import type { Db } from "@/lib/db";
import type { Channel } from "@/lib/channels";
import { logger } from "@/lib/log";
import type { ModuleProfile } from "@/lib/modules/registry";
import { FACTORY_PLAN_PROFILES, type PlatformModuleToggle } from "@/lib/platform-modules";
import {
  envModuleDefaults,
  optionalChannelsOf,
  parseSendRate,
  type OptionalChannel,
  type OrgModules,
} from "./defaults";

const log = logger("modules");

/**
 * Fase 3, PR 3 — Lectura y escritura de `organization_module`.
 *
 * Se lee con el pool de sistema, siempre con la organización explícita: lo
 * consultan caminos que todavía no tienen contexto de organización (el
 * arranque, un webhook recién enrutado, el layout antes de abrir el
 * contexto). Igual que el estado de la organización, se recuerda unos segundos
 * por proceso; quien lo cambia en este proceso lo olvida al instante.
 *
 * Sin fila, valen las variables de entorno: es exactamente lo que pasaba
 * antes de este PR, así que entre migrar y rellenar nada cambia.
 */

const TTL_MS = 5_000;
const globalForModules = globalThis as unknown as {
  __voceroOrgModules?: Map<string, { modules: OrgModules; at: number }>;
};
function cache() {
  return (globalForModules.__voceroOrgModules ??= new Map());
}

/** Uno solo por archivo, para que el guardarraíl lo cuente una vez. */
function sys() {
  return getSystemDb();
}

type Row = typeof schema.organizationModule.$inferSelect;

function fromRow(row: Row, defaults: OrgModules): OrgModules {
  const channels = new Set<Channel>(["whatsapp"]);
  for (const c of row.channels) if (c === "instagram" || c === "messenger") channels.add(c);
  return {
    campaigns: row.campaigns,
    agenda: row.agenda,
    atribucion: row.atribucion,
    channels,
    campaignSendRate: parseSendRate(row.campaignSendRate) ?? defaults.campaignSendRate,
    knowledge: row.knowledge,
    agent: row.agent,
    // El CHECK de la 0034 ya lo impide; se repite por si alguien escribe a mano.
    lab: row.lab && row.agent,
    teamChat: row.teamChat,
    results: row.results,
    customNav: row.customNav,
    trabajo: row.trabajo,
    asistente: row.asistente,
    conexionDirecta: row.conexionDirecta,
    // El CHECK de la 0057 ya lo impide; se repite por si alguien escribe a mano.
    miNumero: row.miNumero && row.conexionDirecta,
    miNumeroMax: row.miNumeroMax,
    conectorIa: row.conectorIa,
    pagos: row.pagos,
    formularios: row.formularios,
  };
}

/** Los módulos de una organización (sin fila: los del entorno). */
export async function getOrgModules(organizationId: string): Promise<OrgModules> {
  const hit = cache().get(organizationId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.modules;
  const defaults = envModuleDefaults();
  const [row] = await sys()
    .select()
    .from(schema.organizationModule)
    .where(scoped(schema.organizationModule.organizationId, organizationId))
    .limit(1);
  const modules = row ? fromRow(row, defaults) : defaults;
  cache().set(organizationId, { modules, at: Date.now() });
  return modules;
}

/**
 * 036 (PR 4) — Los módulos de VARIAS organizaciones en una sola consulta (la
 * lista de /platform): con muchas organizaciones, una consulta por cada una
 * hacía lenta la lista. Las que no tienen fila valen los del entorno.
 */
export async function getManyOrgModules(organizationIds: string[]): Promise<Map<string, OrgModules>> {
  const out = new Map<string, OrgModules>();
  if (organizationIds.length === 0) return out;
  const defaults = envModuleDefaults();
  const rows = await sys()
    .select()
    .from(schema.organizationModule)
    .where(inArray(schema.organizationModule.organizationId, organizationIds));
  const porOrg = new Map(rows.map((r) => [r.organizationId, r]));
  const now = Date.now();
  for (const id of organizationIds) {
    const row = porOrg.get(id);
    const modules = row ? fromRow(row, defaults) : defaults;
    cache().set(id, { modules, at: now });
    out.set(id, modules);
  }
  return out;
}

export function forgetOrgModules(organizationId?: string): void {
  if (organizationId) cache().delete(organizationId);
  else cache().clear();
  anyCache().clear();
}

const globalForAny = globalThis as unknown as {
  __voceroAnyChannel?: Map<OptionalChannel, { yes: boolean; at: number }>;
};
function anyCache() {
  return (globalForAny.__voceroAnyChannel ??= new Map());
}

/**
 * ¿Alguna organización tiene este canal? Con fila: su `channels`. Sin fila:
 * la variable `CHANNELS`. WhatsApp, siempre.
 */
export async function anyOrgHasChannel(channel: Channel): Promise<boolean> {
  if (channel === "whatsapp") return true;
  if (channel === "messenger" && process.env.FACEBOOK_UI_ENABLED !== "true") return false;
  const hit = anyCache().get(channel);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.yes;
  const byDefault = envModuleDefaults().channels.has(channel);
  const [row] = (await sys().execute(sql`
    select (
      exists (select 1 from organization_module where ${channel} = any(channels))
      or (${byDefault}::boolean and exists (
        select 1 from organization o
        where not exists (select 1 from organization_module m where m.organization_id = o.id)
      ))
    ) as yes`)) as unknown as { yes: boolean }[];
  const yes = Boolean(row?.yes);
  anyCache().set(channel, { yes, at: Date.now() });
  return yes;
}

/** La fila que representa los valores del entorno. */
function defaultsRow(organizationId: string) {
  const d = envModuleDefaults();
  return {
    organizationId,
    campaigns: d.campaigns,
    agenda: d.agenda,
    atribucion: d.atribucion,
    channels: optionalChannelsOf(d.channels),
    // Nulo: sigue a CAMPAIGN_SEND_RATE mientras nadie lo fije a mano.
    campaignSendRate: null,
    knowledge: d.knowledge,
    lab: d.lab,
    agent: d.agent,
    teamChat: d.teamChat,
    results: d.results,
    customNav: d.customNav,
    trabajo: d.trabajo,
    asistente: d.asistente,
    conexionDirecta: d.conexionDirecta,
    miNumero: d.miNumero,
    miNumeroMax: d.miNumeroMax,
    conectorIa: d.conectorIa,
    pagos: d.pagos,
    formularios: d.formularios,
    updatedBy: "entorno",
  };
}

/**
 * Lo que toda organización nueva trae: los módulos que dicen las variables
 * de entorno. Dentro de la transacción del alta (`seedOrganization`).
 */
export async function seedOrgModules(
  tx: Db,
  organizationId: string,
  profile?: ModuleProfile,
  /** 048 — Lo que trae el plan HOY (editable en «Planes y precios»); sin él, los de fábrica. */
  toggles?: Record<PlatformModuleToggle, boolean>
): Promise<void> {
  await tx
    .insert(schema.organizationModule)
    .values({ ...defaultsRow(organizationId), ...(profile ? profileRow(profile, toggles ?? FACTORY_PLAN_PROFILES[profile]) : {}) })
    .onConflictDoNothing();
}

/**
 * 039 — Plan de alta (Esencial, Pro o Ultra): SOLO una plantilla para los 13
 * interruptores al crear la organización; no se guarda cuál fue.
 */
function profileRow(profile: ModuleProfile, p: Record<PlatformModuleToggle, boolean>) {
  return {
    campaigns: p.campaigns,
    agenda: p.agenda,
    atribucion: p.atribucion,
    knowledge: p.knowledge,
    agent: p.agent,
    lab: p.lab && p.agent,
    teamChat: p.teamChat,
    results: p.results,
    customNav: p.customNav,
    trabajo: p.trabajo,
    asistente: p.asistente,
    // Los canales opcionales que trae el plan (WhatsApp va siempre).
    channels: [...(p.instagram ? ["instagram"] : []), ...(p.messenger ? ["messenger"] : [])],
    updatedBy: `perfil:${profile}`,
  };
}

/**
 * Relleno al arrancar: a cada organización SIN fila le pone lo que el entorno
 * tiene encendido hoy. Idempotente (`on conflict do nothing`) y nunca pisa
 * una fila que ya existe: lo que el administrador cambió se queda. Nunca
 * tumba el arranque.
 */
export async function backfillOrgModules(): Promise<number> {
  try {
    const d = defaultsRow("");
    const inserted = await sys()
      .insert(schema.organizationModule)
      .select(
        sys()
          .select({
            organizationId: schema.organization.id,
            campaigns: sql<boolean>`${d.campaigns}::boolean`.as("campaigns"),
            agenda: sql<boolean>`${d.agenda}::boolean`.as("agenda"),
            atribucion: sql<boolean>`${d.atribucion}::boolean`.as("atribucion"),
            channels: sql<string[]>`${`{${d.channels.join(",")}}`}::text[]`.as("channels"),
            campaignSendRate: sql<number | null>`null::integer`.as("campaign_send_rate"),
            knowledge: sql<boolean>`${d.knowledge}::boolean`.as("knowledge"),
            lab: sql<boolean>`${d.lab}::boolean`.as("lab"),
            agent: sql<boolean>`${d.agent}::boolean`.as("agent"),
            teamChat: sql<boolean>`${d.teamChat}::boolean`.as("team_chat"),
            results: sql<boolean>`${d.results}::boolean`.as("results"),
            customNav: sql<boolean>`${d.customNav}::boolean`.as("custom_nav"),
            trabajo: sql<boolean>`${d.trabajo}::boolean`.as("trabajo"),
            asistente: sql<boolean>`${d.asistente}::boolean`.as("asistente"),
            conexionDirecta: sql<boolean>`${d.conexionDirecta}::boolean`.as("conexion_directa"),
            miNumero: sql<boolean>`${d.miNumero}::boolean`.as("mi_numero"),
            miNumeroMax: sql<number>`${d.miNumeroMax}::integer`.as("mi_numero_max"),
            conectorIa: sql<boolean>`${d.conectorIa}::boolean`.as("conector_ia"),
            pagos: sql<boolean>`${d.pagos}::boolean`.as("pagos"),
            formularios: sql<boolean>`${d.formularios}::boolean`.as("formularios"),
            updatedAt: sql<Date>`now()`.as("updated_at"),
            updatedBy: sql<string>`${d.updatedBy}`.as("updated_by"),
          })
          .from(schema.organization)
          .where(
            notExists(
              sys()
                .select({ one: sql`1` })
                .from(schema.organizationModule)
                .where(eq(schema.organizationModule.organizationId, schema.organization.id))
            )
          )
      )
      .onConflictDoNothing()
      .returning({ id: schema.organizationModule.organizationId });
    if (inserted.length > 0) {
      log.info(`módulos por organización: ${inserted.length} organización(es) con los valores del entorno`);
    }
    forgetOrgModules();
    return inserted.length;
  } catch (err) {
    log.error("no se pudieron rellenar los módulos por organización (se usan las variables de entorno)", {
      err,
    });
    return 0;
  }
}

export type ModulesPatch = {
  campaigns?: boolean;
  agenda?: boolean;
  atribucion?: boolean;
  channels?: OptionalChannel[];
  campaignSendRate?: number | null;
  knowledge?: boolean;
  lab?: boolean;
  agent?: boolean;
  teamChat?: boolean;
  results?: boolean;
  customNav?: boolean;
  trabajo?: boolean;
  asistente?: boolean;
  conexionDirecta?: boolean;
  miNumero?: boolean;
  miNumeroMax?: number;
  conectorIa?: boolean;
  pagos?: boolean;
  formularios?: boolean;
};

/**
 * 046 — «Mi número» vive sobre la conexión directa: apagar la conexión
 * directa apaga «Mi número»; encender «Mi número» sin ella es un error.
 */
function resolveMiNumero(
  before: { conexionDirecta: boolean; miNumero: boolean },
  patch: { conexionDirecta?: boolean; miNumero?: boolean }
): { conexionDirecta: boolean; miNumero: boolean } {
  const conexionDirecta = patch.conexionDirecta ?? before.conexionDirecta;
  if (patch.miNumero === true && !conexionDirecta) {
    throw new ModuleDependencyError("«Mi número» requiere la conexión directa: enciéndela primero");
  }
  const miNumero = conexionDirecta ? (patch.miNumero ?? before.miNumero) : false;
  return { conexionDirecta, miNumero };
}

/**
 * 030 (PR 4) — El Laboratorio requiere al Agente. Apagar el Agente apaga
 * también el Laboratorio; encender el Laboratorio sin Agente es un error de
 * quien lo pide (lo decide `resolveModulesPatch` antes de escribir).
 */
export class ModuleDependencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModuleDependencyError";
  }
}

export function resolveLabAgent(before: { lab: boolean; agent: boolean }, patch: { lab?: boolean; agent?: boolean }): { lab: boolean; agent: boolean } {
  const agent = patch.agent ?? before.agent;
  if (patch.lab === true && !agent) {
    throw new ModuleDependencyError("El Laboratorio requiere el Agente: enciende primero el Agente");
  }
  const lab = agent ? (patch.lab ?? before.lab) : false;
  return { lab, agent };
}

/**
 * Lo cambia SOLO el administrador de plataforma (`/platform`). Devuelve el
 * antes y el después para la bitácora.
 */
export async function updateOrgModules(
  organizationId: string,
  patch: ModulesPatch,
  actor: string
): Promise<{ before: OrgModules; after: OrgModules }> {
  forgetOrgModules(organizationId);
  const before = await getOrgModules(organizationId);
  const base = defaultsRow(organizationId);
  const values = {
    ...base,
    campaigns: patch.campaigns ?? before.campaigns,
    agenda: patch.agenda ?? before.agenda,
    atribucion: patch.atribucion ?? before.atribucion,
    channels: patch.channels ?? optionalChannelsOf(before.channels),
    knowledge: patch.knowledge ?? before.knowledge,
    teamChat: patch.teamChat ?? before.teamChat,
    results: patch.results ?? before.results,
    customNav: patch.customNav ?? before.customNav,
    trabajo: patch.trabajo ?? before.trabajo,
    asistente: patch.asistente ?? before.asistente,
    ...resolveMiNumero(before, patch),
    miNumeroMax: patch.miNumeroMax ?? before.miNumeroMax,
    conectorIa: patch.conectorIa ?? before.conectorIa,
    pagos: patch.pagos ?? before.pagos,
    formularios: patch.formularios ?? before.formularios,
    ...resolveLabAgent(before, patch),
    updatedBy: actor,
    updatedAt: new Date(),
  };
  const [current] = await sys()
    .select({ rate: schema.organizationModule.campaignSendRate })
    .from(schema.organizationModule)
    .where(scoped(schema.organizationModule.organizationId, organizationId))
    .limit(1);
  const campaignSendRate =
    patch.campaignSendRate === undefined ? (current?.rate ?? null) : patch.campaignSendRate;
  await sys()
    .insert(schema.organizationModule)
    .values({ ...values, campaignSendRate })
    .onConflictDoUpdate({
      target: schema.organizationModule.organizationId,
      set: {
        campaigns: values.campaigns,
        agenda: values.agenda,
        atribucion: values.atribucion,
        channels: values.channels,
        campaignSendRate,
        knowledge: values.knowledge,
        lab: values.lab,
        agent: values.agent,
        teamChat: values.teamChat,
        results: values.results,
        customNav: values.customNav,
        trabajo: values.trabajo,
        asistente: values.asistente,
        conexionDirecta: values.conexionDirecta,
        miNumero: values.miNumero,
        miNumeroMax: values.miNumeroMax,
        conectorIa: values.conectorIa,
        pagos: values.pagos,
        formularios: values.formularios,
        updatedBy: actor,
        updatedAt: values.updatedAt,
      },
    });
  forgetOrgModules(organizationId);
  const after = await getOrgModules(organizationId);
  return { before, after };
}
