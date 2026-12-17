import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { assignablePayments, can, type PaymentPermission } from "@/lib/auth/permissions";
import type { PaymentMember } from "@/lib/auth/payment-access";
import { getDb, schema, withTenant } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { logger } from "@/lib/log";
import { orgHasPagos } from "@/server/modules";

const { member, paymentPermissionEvent: event, user } = schema;
const log = logger("payment-permissions");

function effective(role: string, latest?: { memberRole: string; permissions: string[] } | null): PaymentPermission[] {
  if (!latest) return can({ role }, "payments.read") ? ["payments.read"] : [];
  if (latest.memberRole !== role || !latest.permissions.includes("payments.read")) return [];
  return assignablePayments(role).filter((p) => latest.permissions.includes(p));
}

/** Cada solicitud resuelve los permisos actuales, sin caché de autorizaciones revocadas. */
export async function memberPaymentGrants(org: string, userId: string, role: string): Promise<PaymentPermission[]> {
  if (!assignablePayments(role).length) return [];
  try {
    if (!(await orgHasPagos(org))) return [];
    const rows = await getDb().select({ role: member.role, memberRole: event.memberRole, permissions: event.permissions })
      .from(member)
      .leftJoin(event, and(eq(event.organizationId, member.organizationId), eq(event.memberId, member.id)))
      .where(scoped(member.organizationId, org, eq(member.userId, userId)))
      .orderBy(desc(event.revision)).limit(1);
    const row = rows[0];
    if (!row || row.role !== role) return [];
    return effective(role, row.memberRole && row.permissions ? { memberRole: row.memberRole, permissions: row.permissions } : null);
  } catch (err) {
    log.error("No se pudieron verificar los permisos de pagos", { org, err });
    return [];
  }
}

export async function paymentMembers(org: string): Promise<PaymentMember[]> {
  const rows = await getDb().selectDistinctOn([member.id], {
    memberId: member.id, name: user.name, role: member.role, memberRole: event.memberRole,
    permissions: event.permissions, revision: event.revision,
  }).from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .leftJoin(event, and(eq(event.organizationId, member.organizationId), eq(event.memberId, member.id)))
    .where(scoped(member.organizationId, org, inArray(member.role, ["coordinador", "asesor"])))
    .orderBy(asc(member.id), desc(event.revision));
  return rows.map((row) => ({
    memberId: row.memberId,
    name: row.name,
    role: row.role as PaymentMember["role"],
    revision: row.revision ?? 0,
    permissions: effective(row.role, row.memberRole && row.permissions ? { memberRole: row.memberRole, permissions: row.permissions } : null),
  })).sort((a, b) => a.name.localeCompare(b.name));
}

export type PaymentChange = Omit<PaymentMember, "name">;
export async function savePaymentPermissions(org: string, actor: string, change: PaymentChange) {
  const { memberId, role, permissions, revision } = change;
  if (permissions.some((p) => !assignablePayments(role).includes(p)) ||
      (permissions.length && !permissions.includes("payments.read"))) return "invalid";
  return withTenant(org, async (db) => {
    const [target] = await db.select({ role: member.role, userId: member.userId }).from(member)
      .where(scoped(member.organizationId, org, eq(member.id, memberId))).for("update");
    if (!target || target.userId === actor) return "missing";
    const [prior] = await db.select({ revision: event.revision }).from(event)
      .where(scoped(event.organizationId, org, eq(event.memberId, memberId))).orderBy(desc(event.revision)).limit(1);
    if (target.role !== role || (prior?.revision ?? 0) !== revision) return "conflict";
    await db.insert(event).values({
      organizationId: org, memberId, actor, revision: revision + 1, memberRole: role, permissions,
    });
    return "saved";
  });
}

/** Bajo el bloqueo del cambio de rol. Volver al rol anterior no revive una delegación. */
export async function revokeOnRoleChange(org: string, memberId: string, actor: string, role: string) {
  if (role !== "coordinador" && role !== "asesor") return;
  const db = getDb();
  const [prior] = await db.select({ revision: event.revision }).from(event)
    .where(scoped(event.organizationId, org, eq(event.memberId, memberId))).orderBy(desc(event.revision)).limit(1);
  if (prior) await db.insert(event).values({
    organizationId: org, memberId, actor, revision: prior.revision + 1, memberRole: role, permissions: [],
  });
}
