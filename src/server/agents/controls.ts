import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { audienceAllows, hoursAllow, type AgentControls } from "@/lib/agent-controls";
import { isWithinBusinessHours } from "@/lib/auto-replies";
import { getAutoReplySettings } from "@/server/auto-replies/settings";

/**
 * PR C — ¿Estos controles dejan que el agente conteste ESTE chat, ahora?
 * Solo horario y audiencia (los temas se revisan aparte, con el texto del
 * cliente). Sin controles puestos no hay ni una consulta.
 */
export async function controlsAllowTurn(
  organizationId: string,
  conversation: { id: string; contactId: string },
  controls: AgentControls,
  now: Date = new Date()
): Promise<boolean> {
  if (controls.hours !== "always") {
    const s = await getAutoReplySettings(organizationId);
    if (!hoursAllow(controls.hours, isWithinBusinessHours(now, s.hours, s.timezone))) return false;
  }
  if (controls.audience === "all") return true;
  const db = getDb();
  if (controls.audience === "new") {
    // «Nuevo» = ninguna persona del equipo le ha escrito jamás (en ningún chat suyo).
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.message)
      .innerJoin(schema.conversation, eq(schema.conversation.id, schema.message.conversationId))
      .where(
        and(
          scoped(schema.conversation.organizationId, organizationId, eq(schema.conversation.contactId, conversation.contactId)),
          eq(schema.message.direction, "out"),
          inArray(schema.message.origin, ["operator", "manual"])
        )
      );
    return audienceAllows("new", { hasHumanOutbound: (row?.n ?? 0) > 0, fromAd: false });
  }
  const [ad] = await db
    .select({ id: schema.adAttribution.id })
    .from(schema.adAttribution)
    .where(scoped(schema.adAttribution.organizationId, organizationId, eq(schema.adAttribution.conversationId, conversation.id)))
    .limit(1);
  return audienceAllows("ads", { hasHumanOutbound: false, fromAd: Boolean(ad) });
}
