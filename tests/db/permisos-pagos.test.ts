import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { paymentAccess, paymentProfiles } from "@/lib/auth/payment-access";
import { getDb, getSystemDb, schema, withTenant } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scopedContacts } from "@/lib/db/tenant";
import { runWithOrganization } from "@/lib/request-context";
import { updateOrgModules } from "@/server/modules/store";
import { memberPaymentGrants, paymentMembers, revokeOnRoleChange, savePaymentPermissions } from "@/server/payments/permissions";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

const userId = randomUUID();
const a = newId("member");
const b = newId("member");
const actor = randomUUID();
let A: string, B: string;
const own = newId("contact");

beforeAll(async () => {
  A = (await crearOrganizacion("Finanzas A")).id;
  B = (await crearOrganizacion("Finanzas B")).id;
  const db = getSystemDb();
  await db.insert(schema.user).values({ id: userId, name: "Ejemplo", email: userId + "@example.invalid" });
  await db.insert(schema.member).values([
    { organizationId: A, id: a, userId, role: "asesor" },
    { organizationId: B, id: b, userId, role: "coordinador" },
  ]);
  await db.insert(schema.contact).values([
    { organizationId: A, id: own, name: "Prueba", waIdentity: own, assignedUserId: userId },
    { organizationId: A, id: newId("contact"), name: "Prueba", waIdentity: "sin-asignar" },
    { organizationId: B, id: newId("contact"), name: "Prueba", waIdentity: "otra-empresa", assignedUserId: userId },
  ]);
  for (const org of [A, B]) await updateOrgModules(org, { pagos: true }, actor);
});

afterAll(async () => {
  await borrarOrganizaciones([A, B]);
  await getSystemDb().delete(schema.user).where(eq(schema.user.id, userId));
});

describe("Permisos financieros por membresía", () => {
  it("no confunde dos empresas de una misma persona y limita la lectura al contacto propio", async () => {
    await runWithOrganization(A, async () => {
      expect(await memberPaymentGrants(A, userId, "asesor")).toEqual([]);
      const change = { role: "asesor", memberId: a, revision: 0, permissions: paymentProfiles.Asesor } as const;
      expect(await savePaymentPermissions(A, actor, { ...change, memberId: b })).toBe("missing");
      expect(await savePaymentPermissions(A, actor, { ...change, permissions: paymentProfiles.Administrador })).toBe("invalid");
      expect(await savePaymentPermissions(A, actor, change)).toBe("saved");
      expect(await memberPaymentGrants(A, userId, "asesor")).toEqual(paymentProfiles.Asesor);
      const access = paymentAccess({ organizationId: A, userId, seesAll: false, chatView: "all" });
      const { contact } = schema;
      expect(await getDb().select({ id: contact.id }).from(contact)
        .where(scopedContacts(contact.organizationId, access, contact.id))).toEqual([{ id: own }]);
      expect(await paymentMembers(A)).toEqual([{
        memberId: a, name: "Ejemplo", revision: 1, role: "asesor", permissions: paymentProfiles.Asesor,
      }]);
    });
    await runWithOrganization(B, async () => {
      expect(await memberPaymentGrants(B, userId, "coordinador")).toEqual(["payments.read"]);
      const change = { memberId: b, role: "coordinador", permissions: paymentProfiles.Supervisor, revision: 0 } as const;
      const results = await Promise.all([savePaymentPermissions(B, actor, change), savePaymentPermissions(B, actor, change)]);
      expect(results.sort()).toEqual(["conflict", "saved"]);
      expect(await memberPaymentGrants(B, userId, "coordinador")).toEqual(paymentProfiles.Supervisor);
      expect(await savePaymentPermissions(B, actor, { ...change, revision: 1, permissions: [] })).toBe("saved");
      expect(await memberPaymentGrants(B, userId, "coordinador")).toEqual([]);
      expect(await savePaymentPermissions(B, actor, change)).toBe("conflict");
    });
    await withTenant(A, async () => {
      await revokeOnRoleChange(A, a, actor, "coordinador");
      await revokeOnRoleChange(A, a, actor, "asesor");
      expect(await memberPaymentGrants(A, userId, "asesor")).toEqual([]);
    });
  });
});
