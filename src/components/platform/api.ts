import type { PlatformModuleToggle } from "@/lib/platform-modules";
import type { PlanKey } from "@/lib/limits";
import type { AiUsageKind, StorageUsage } from "@/lib/usage";
import type { BillingKind } from "@/lib/billing";
import type { HealthLevel } from "@/lib/platform-health";

/**
 * Fase 3 / 036 (PR 4) — Lo que comparten las pantallas de /platform: la
 * llamada a la API y los tipos de lo que responde. Solo metadatos y números
 * de las organizaciones: nunca su contenido.
 */

/** Fase 3, PR 3 — Los módulos opcionales de una organización. */
export type Modules = Record<PlatformModuleToggle, boolean> & {
  campaignSendRate: number;
  /** Complemento oculto (no es de los 13 ni cuenta para el plan). */
  conexionDirecta: boolean;
  /** 046 — «Mi número» (sobre la conexión directa) y su tope de números. */
  miNumero: boolean;
  miNumeroMax: number;
  /** 047 — Conector de IA (complemento oculto). */
  conectorIa: boolean;
  /** 051 — Pagos con Stripe (complemento oculto). */
  pagos: boolean;
  /** 053 — Formularios web (complemento oculto). */
  formularios: boolean;
};

export type Limits = { turns: number | null; tokens: number | null };

/** 036 (PR 4) — El consumo del mes de una organización, para su fila. */
export type OrgUsage = {
  period: string;
  ai: {
    turns: number;
    tokens: number;
    limits: Limits;
    /** 0070 — Gasto estimado del mes y su tope en dólares (propio o del plan). */
    estUsd?: number;
    usdLimit?: number | null;
    usdLimitOrigin?: "own" | "plan" | null;
  };
  storageBytes: number;
  /** 036 (PR 3a) — Plan y topes propios. */
  plan: {
    planKey: PlanKey;
    storageLimitBytes: number | null;
    storageMode: "warn" | "block_uploads";
    maxModules: number | null;
    maxMembers: number | null;
  };
  /** 036 (PR 3a) — Avisos del mes (el umbral más alto de cada medida). */
  alerts: { metric: string; threshold: number }[];
  /** 047 PR 5 — Conector de IA: personas conectadas hoy; acciones y mensajes del mes. */
  aiConnector?: { people: number; actions: number; sent: number };
};

export type Org = {
  id: string;
  name: string;
  slug: string | null;
  status: "active" | "suspended" | "deleted";
  statusReason: string | null;
  purgeAfter: string | null;
  createdAt: string;
  isPlatform: boolean;
  members: number;
  owners: { userId: string; name: string; email: string }[];
  whatsappConnected: boolean;
  modules: Modules;
  usage: OrgUsage | null;
  /** 048 — Estado del cobro (solo en la lista; la ficha lo pide aparte). */
  billing?: { kind: BillingKind; daysLeft: number | null; until: string | null };
  /** 048 — Semáforo de clientes (solo en la lista). */
  health?: { level: HealthLevel; reasons: string[]; lastMessageAt: string | null; lastLoginAt: string | null };
};

type Totals = { turns: number; tokens: number };

/** 036 (PR 4) — El detalle del consumo al abrir la fila. */
export type OrgUsageDetail = {
  period: string;
  ai: Totals & {
    limits: Limits;
    byKind: Partial<Record<AiUsageKind, Totals>>;
    byAgent: {
      agentId: string;
      name: string | null;
      archived: boolean;
      turns: number;
      tokens: number;
      byKind: Partial<Record<"agent" | "lab" | "judge", Totals>>;
    }[];
  };
  storage: StorageUsage;
};

export type Member = { userId: string; name: string; email: string; role: string };

export type AuditEntry = {
  targetOrgId: string | null;
  id: string;
  at: string;
  actorEmail: string | null;
  action: string;
  targetOrgName: string | null;
  targetUserEmail: string | null;
  ip: string | null;
};

export async function api<T>(
  url: string,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; data: T | null; error: string | null; conflict?: T | null }> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body ? { "content-type": "application/json" } : undefined,
  });
  const json = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  return {
    ok: res.ok,
    status: res.status,
    data: res.ok ? json : null,
    conflict: res.status === 409 ? json : null,
    error: res.ok ? null : json?.error?.message ?? `Error ${res.status}`,
  };
}

export function fecha(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" }) : "—";
}

/** «octubre de 2026» a partir de 'YYYY-MM-01' (el mes de la cuota, UTC). */
export function mesDe(period: string): string {
  const [y, m] = period.split("-").map(Number);
  if (!y || !m) return period;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("es-MX", { month: "long", year: "numeric", timeZone: "UTC" });
}
