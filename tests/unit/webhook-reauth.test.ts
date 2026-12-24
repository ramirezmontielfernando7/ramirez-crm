import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/platform/webhooks/route";

const f = vi.hoisted(() => ({
  currentPlatformAdmin: vi.fn(), reauthenticate: vi.fn(), retryFailedWebhook: vi.fn(),
}));
vi.mock("@/server/platform-admin/admins", () => f);
vi.mock("@/server/webhooks/inbox", () => f);
vi.mock("@/server/platform-admin/organizations", () => ({ PlatformError: class extends Error {} }));

const admin = { userId: "operador", email: "operador@ejemplo.test" };
function retry(confirmed = true) {
  return POST(new Request("http://localhost/api/platform/webhooks", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "whi_prueba", password: "sintética", confirmed }),
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  f.currentPlatformAdmin.mockResolvedValue(admin);
  f.reauthenticate.mockResolvedValue({ ok: true });
});

it("rechaza sin rol, confirmación o reautenticación antes de tocar la cola", async () => {
  f.currentPlatformAdmin.mockResolvedValueOnce(null);
  expect((await retry()).status).toBe(404);
  expect((await retry(false)).status).toBe(422);
  expect(f.reauthenticate).not.toHaveBeenCalled();
  f.reauthenticate.mockResolvedValueOnce({ ok: false, reason: "wrong" });
  expect((await retry()).status).toBe(403);
  f.reauthenticate.mockResolvedValueOnce({ ok: false, reason: "locked" });
  expect((await retry()).status).toBe(423);
  expect(f.retryFailedWebhook).not.toHaveBeenCalled();
});

it("solo confirma la entrada en cola si el cambio de estado pudo realizarse", async () => {
  f.retryFailedWebhook.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect((await retry()).status).toBe(202);
  expect(f.retryFailedWebhook).toHaveBeenCalledWith("whi_prueba", admin, expect.any(String));
  expect((await retry()).status).toBe(409);
});
