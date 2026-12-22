import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { ChatView } from "@/lib/chat-visibility";

/** Serializa la lectura y escritura de preferencias que comparten la columna metadata. */
export async function saveOrganizationSetting(
  organizationId: string,
  patch: { chatVisibility: ChatView } | { teamSlaMinutes: number },
) {
  const org = schema.organization;
  await getDb().transaction(async (tx) => {
    const [row] = await tx.select({ metadata: org.metadata }).from(org)
      .where(eq(org.id, organizationId)).for("update");
    if (!row) throw new Error("Organización no disponible");
    const current: unknown = row.metadata ? JSON.parse(row.metadata) : {};
    if (!current || typeof current !== "object" || Array.isArray(current)) {
      throw new Error("No se pueden actualizar las preferencias de la organización");
    }
    await tx.update(org).set({ metadata: JSON.stringify({ ...current, ...patch }) })
      .where(eq(org.id, organizationId));
  });
}
