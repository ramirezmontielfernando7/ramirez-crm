import { describe, expect, it, vi } from "vitest";
import { can, PAYMENT_PERMISSIONS, type PaymentPermission } from "@/lib/auth/permissions";
import { paymentProfiles } from "@/lib/auth/payment-access";
import { POST } from "@/app/api/payments/spei/route";

const mock = vi.hoisted(() => ({
  session: { role: "coordinador", organizationId: "org_a", userId: "uid", paymentGrants: [] as PaymentPermission[] },
  contact: vi.fn(async () => null),
}));
vi.mock("@/lib/auth/session", () => ({ requireSession: async () => mock.session }));
vi.mock("@/server/modules", () => ({ moduleOff: async () => null }));
vi.mock("@/server/contacts", () => ({ getContactById: mock.contact }));
vi.mock("@/server/inbox/queries", () => ({ getConversation: async () => null }));

describe("Perfiles de pagos", () => {
  it("solo el propietario siempre conserva todo, incluso con un arreglo vacío", () => {
    for (const permission of PAYMENT_PERMISSIONS) {
      expect(can({ role: "owner", paymentGrants: [] }, permission)).toBe(true);
      expect(can({ role: "coordinador", paymentGrants: [] }, permission)).toBe(false);
      expect(can({ role: "sin-rol", paymentGrants: PAYMENT_PERMISSIONS }, permission)).toBe(false);
      expect(can({ role: "asesor", paymentGrants: PAYMENT_PERMISSIONS }, permission))
        .toBe(permission === "payments.read" || permission === "payments.create");
    }
  });
  it("administrar Stripe no da autoridad sobre usuarios ni sobre el rol general", () => {
    const admin = { role: "coordinador", paymentGrants: paymentProfiles.Administrador };
    for (const permission of PAYMENT_PERMISSIONS) expect(can(admin, permission)).toBe(true);
    expect(can(admin, "users.manage")).toBe(false);
    expect(can(admin, "settings.manage")).toBe(false);
    expect(can({ role: "asesor", grants: PAYMENT_PERMISSIONS }, "payments.create")).toBe(false);
  });
  it.each([
    ["instructions", ["payments.create"]],
    ["revoke", ["payments.manage"]],
    ["settlement", ["payments.reports"]],
    ["sync", ["payments.reconcile"]],
    ["apply", ["payments.reconcile"]],
    ["authorize", ["payments.reconcile", "payments.create"]],
  ] as const)("SPEI %s se rechaza antes de consultar al cliente si falta cualquier permiso", async (action, required) => {
    const call = () => POST(new Request("http://localhost/api/payments/spei", {
      method: "POST", body: JSON.stringify({ action, contactId: "ct_1" }),
    }));
    mock.contact.mockClear();
    for (const missing of required) {
      mock.session.paymentGrants = PAYMENT_PERMISSIONS.filter((p) => p !== missing);
      expect((await call()).status).toBe(403);
      expect(mock.contact).not.toHaveBeenCalled();
    }
    mock.session.paymentGrants = ["payments.read", ...required];
    expect((await call()).status).toBe(404);
    expect(mock.contact).toHaveBeenCalledOnce();
  });
});
