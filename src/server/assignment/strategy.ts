import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { nextInTurn } from "@/lib/assignment-mode";
import { getAssignmentMode } from "./settings";

type AssignmentStrategy = {
  name: "manual" | "round_robin";
  /** userId que recibe el lead, o null = sin asignar. */
  pick(input: { organizationId: string; contactId: string }): Promise<string | null>;
};

const manualStrategy: AssignmentStrategy = {
  name: "manual",
  pick: async () => null,
};

/**
 * Por turnos entre los asesores. El candado `for update` sobre la fila de
 * ajustes hace que dos leads simultáneos no caigan en la misma persona.
 * Un contacto privado de «Mi número» nunca se reparte.
 */
const roundRobinStrategy: AssignmentStrategy = {
  name: "round_robin",
  pick: async ({ organizationId, contactId }) => {
    const db = getDb();
    const c = await db
      .select({ priv: schema.contact.privateToNumberId })
      .from(schema.contact)
      .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contactId)))
      .limit(1);
    if (!c[0] || c[0].priv) return null;

    const [turn] = await reserveTurns(organizationId, [contactId]);
    return turn?.toUserId ?? null;
  },
};

/** Para los contactos del equipo que acaban de nacer en la misma transacción de importación. */
export async function reserveImportTurns(organizationId: string, contactIds: string[]) {
  const groups = new Map<string, string[]>();
  if (contactIds.length === 0 || (await getAssignmentMode(organizationId)) !== "round_robin") return groups;
  const turns = await reserveTurns(organizationId, contactIds);
  for (const { toUserId, contactId } of turns) {
    const group = groups.get(toUserId) ?? [];
    group.push(contactId);
    groups.set(toUserId, group);
  }
  return groups;
}

/** Apartar uno o varios turnos bajo el MISMO candado, sin consultar por cada fila del CSV. */
async function reserveTurns(organizationId: string, contactIds: string[]) {
  return getDb().transaction(async (tx) => {
    const [cfg] = await tx
      .select({ cursor: schema.assignmentSettings.cursorUserId, mode: schema.assignmentSettings.mode })
      .from(schema.assignmentSettings)
      .where(scoped(schema.assignmentSettings.organizationId, organizationId))
      .for("update");
    if (cfg?.mode !== "round_robin") return [];
    const members = await tx
      .select({ userId: schema.member.userId })
      .from(schema.member)
      .where(scoped(schema.member.organizationId, organizationId, eq(schema.member.role, "asesor")))
      .orderBy(asc(schema.member.createdAt), asc(schema.member.userId));
    const eligible = members.map((m) => m.userId);
    if (!eligible.length) return [];
    let cursor = cfg.cursor;
    const turns = contactIds.map((contactId) => {
      const toUserId = nextInTurn(eligible, cursor)!;
      cursor = toUserId;
      return { contactId, toUserId };
    });
    await tx
      .update(schema.assignmentSettings)
      .set({ cursorUserId: cursor, updatedAt: new Date() })
      .where(scoped(schema.assignmentSettings.organizationId, organizationId));
    return turns;
  });
}

export async function strategyFor(organizationId: string): Promise<AssignmentStrategy> {
  return (await getAssignmentMode(organizationId)) === "round_robin" ? roundRobinStrategy : manualStrategy;
}
