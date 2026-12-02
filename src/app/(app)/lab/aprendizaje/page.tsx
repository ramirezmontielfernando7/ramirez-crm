import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/auth/page-guard";
import { runWithOrganization } from "@/lib/request-context";
import { ensureGeneralAgent } from "@/server/agents/ensure";
import { requireModulePage } from "@/server/modules/page";

export const dynamic = "force-dynamic";

/**
 * 050 — «Aprender de mis chats» vive dentro del agente general (pestaña
 * «Aprendizaje», junto a Creador, Formulario y Versiones). Esta dirección
 * se queda para que los enlaces viejos sigan llegando.
 */
export default async function AprendizajePage() {
  await requirePagePermission("agent.manage");
  const session = await requireModulePage("lab");
  const general = await runWithOrganization(session.organizationId, () => ensureGeneralAgent(session.organizationId));
  redirect(general ? `/lab/agents/${general.agent.id}?modo=aprendizaje` : "/lab");
}
