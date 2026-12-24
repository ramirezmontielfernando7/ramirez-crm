import { eq } from "drizzle-orm";
import { getSystemDb, schema } from "@/lib/db";
import { logger } from "@/lib/log";
import { runWithOrganization } from "@/lib/request-context";
import { isPlatformOrg, platformOrgId } from "@/server/platform";
import { listPlatformAudit, recordPlatformAudit } from "@/server/platform-admin/audit";
import { createPlatformRequest } from "@/server/platform-admin/requests";
import { postSystemNotice } from "@/server/team-chat/messages";

const log = logger("platform");

/**
 * «Solicitar conexión»: mientras «Conectar con Facebook» no está abierto a los
 * clientes (la app de Meta aún no es Tech Provider), el Propietario avisa a la
 * plataforma qué número quiere conectar. Queda en la bitácora de plataforma
 * («connection.requested») y llega a «Avisos» de la organización de la
 * plataforma. Solo metadatos: nunca contenido del negocio. Si el aviso falla,
 * la solicitud sigue en la bitácora.
 */

export type ConnectionRequestKind = "connect" | "add" | "reconnect";
export type NumberUse = "business_app" | "new_number" | "unsure";

const KIND_TEXT: Record<ConnectionRequestKind, string> = {
  connect: "quiere conectar su WhatsApp",
  add: "quiere conectar OTRO número de WhatsApp",
  reconnect: "necesita RECONECTAR su WhatsApp (el acceso venció)",
};
const USE_TEXT: Record<NumberUse, string> = {
  business_app: "ya lo usa en la app WhatsApp Business del celular (coexistencia: no registrar por la API)",
  new_number: "es un número nuevo (no está en ninguna app de WhatsApp)",
  unsure: "no sabe si está en una app de WhatsApp",
};

/**
 * «Facebook abierto»: ¿puede ESTA organización usar «Conectar con Facebook»?
 * Sí si la plataforma ya abrió el flujo a clientes (`META_EMBEDDED_SIGNUP_OPEN=true`,
 * tras aprobar la app de Meta) o si es la organización de la plataforma
 * (su propia app en modo desarrollo sí funciona para sus administradores).
 */
export function facebookOpenFor(organizationId: string): boolean {
  return process.env.META_EMBEDDED_SIGNUP_OPEN === "true" || isPlatformOrg(organizationId);
}

export async function requestWhatsappConnection(input: {
  organizationId: string;
  userId: string;
  kind: ConnectionRequestKind;
  phone: string;
  use: NumberUse;
  ip: string | null;
}): Promise<void> {
  const db = getSystemDb();
  const [org] = await db
    .select({ id: schema.organization.id, name: schema.organization.name })
    .from(schema.organization)
    .where(eq(schema.organization.id, input.organizationId))
    .limit(1);
  const [who] = await db
    .select({ id: schema.user.id, email: schema.user.email })
    .from(schema.user)
    .where(eq(schema.user.id, input.userId))
    .limit(1);
  await recordPlatformAudit({
    actor: null,
    action: "connection.requested",
    org: org ?? { id: input.organizationId, name: "(sin nombre)" },
    user: who ?? null,
    detail: { tipo: input.kind, numero: input.phone, uso: input.use },
    ip: input.ip,
  });
  // 053: también a la bandeja de Solicitudes (con estado).
  await createPlatformRequest({
    kind: "connection",
    org: org ?? { id: input.organizationId, name: "(sin nombre)" },
    user: who ?? null,
    title: `${org?.name ?? "Un negocio"} ${KIND_TEXT[input.kind]}`,
    body: `Número: ${input.phone}; ${USE_TEXT[input.use]}.`,
    detail: { tipo: input.kind, numero: input.phone, uso: input.use },
  });
  const platform = platformOrgId();
  if (!platform || platform === input.organizationId) return;
  try {
    await runWithOrganization(platform, () =>
      postSystemNotice(
        platform,
        `📲 Solicitud de conexión: «${org?.name ?? "una organización"}» ${KIND_TEXT[input.kind]}. Número: ${input.phone}; ${USE_TEXT[input.use]}. Contacta a ${who?.email ?? "su Propietario"} para conectarlo.`
      )
    );
  } catch (err) {
    log.error("no se pudo avisar la solicitud de conexión", { org: input.organizationId, err });
  }
}

/** La última solicitud de esta organización (cuándo y de qué tipo), o null si nunca pidió. */
export async function lastConnectionRequest(organizationId: string): Promise<{ at: string; kind: ConnectionRequestKind } | null> {
  const rows = await listPlatformAudit({ organizationId, action: "connection.requested", limit: 1 });
  const hit = rows.find((r) => r.action === "connection.requested");
  if (!hit) return null;
  const tipo = (hit.detail as { tipo?: unknown } | null)?.tipo;
  const kind: ConnectionRequestKind = tipo === "add" || tipo === "reconnect" ? tipo : "connect";
  return { at: new Date(hit.at).toISOString(), kind };
}
