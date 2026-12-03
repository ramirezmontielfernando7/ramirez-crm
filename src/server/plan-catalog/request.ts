import { eq } from "drizzle-orm";
import { getSystemDb, schema } from "@/lib/db";
import type { CatalogScope } from "@/lib/plan-catalog";
import { logger } from "@/lib/log";
import { runWithOrganization } from "@/lib/request-context";
import { PLAN_LABEL } from "@/lib/modules/registry";
import { platformOrgId } from "@/server/platform";
import { recordPlatformAudit } from "@/server/platform-admin/audit";
import { createPlatformRequest } from "@/server/platform-admin/requests";
import { postSystemNotice } from "@/server/team-chat/messages";

const log = logger("platform");

/**
 * El Propietario pide cambiar de plan desde «Mejora tu plan». Sin cobro real
 * (cobro manual): la solicitud queda en la bitácora de plataforma
 * («plan.requested», con la organización y quién la pidió) para que el
 * administrador la atienda. Solo metadatos: nunca contenido del negocio.
 *
 * Revisión primer cliente (2026-11-29): además llega a «Avisos» de la
 * organización de la plataforma, para que el administrador se entere sin
 * tener que abrir Plataforma (es una venta). Si falla, la solicitud sigue
 * en la bitácora.
 */
export async function requestPlanChange(input: {
  organizationId: string;
  userId: string;
  plan: CatalogScope;
  billing: "monthly" | "yearly";
  ip: string | null;
}): Promise<void> {
  const db = getSystemDb();
  const [org] = await db.select({ id: schema.organization.id, name: schema.organization.name }).from(schema.organization).where(eq(schema.organization.id, input.organizationId)).limit(1);
  const [who] = await db.select({ id: schema.user.id, email: schema.user.email }).from(schema.user).where(eq(schema.user.id, input.userId)).limit(1);
  await recordPlatformAudit({
    actor: null,
    action: "plan.requested",
    org: org ?? { id: input.organizationId, name: "(sin nombre)" },
    user: who ?? null,
    detail: { plan: input.plan, cobro: input.billing === "yearly" ? "anual" : "mensual" },
    ip: input.ip,
  });
  const planName = PLAN_LABEL[input.plan];
  // 053: también a la bandeja de Solicitudes (con estado), para no perderla.
  await createPlatformRequest({
    kind: "plan",
    org: org ?? { id: input.organizationId, name: "(sin nombre)" },
    user: who ?? null,
    title: `Quiere el plan ${planName} (cobro ${input.billing === "yearly" ? "anual" : "mensual"})`,
    detail: { plan: input.plan, cobro: input.billing },
  });
  const platform = platformOrgId();
  if (!platform || platform === input.organizationId) return;
  try {
    await runWithOrganization(platform, () =>
      postSystemNotice(
        platform,
        `💰 Solicitud de plan: «${org?.name ?? "una organización"}» quiere el plan ${planName} (cobro ${input.billing === "yearly" ? "anual" : "mensual"}). Contacta a ${who?.email ?? "su Propietario"} y cámbialo en Plataforma → Organizaciones y Planes.`
      )
    );
  } catch (err) {
    log.error("no se pudo avisar la solicitud de plan", { org: input.organizationId, err });
  }
}
