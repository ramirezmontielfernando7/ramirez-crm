import { expect, it, vi } from "vitest";

const guard = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/session", () => ({ requireSession: guard, UnauthorizedError: class extends Error {} }));
vi.mock("@/server/platform-admin/admins", () => ({ currentPlatformAdmin: guard }));
import { withAuth } from "@/lib/api";
import { withPlatformAdmin } from "@/server/platform-admin/http";

it("conserva el rechazo de acceso y se puede reintentar si la sesión no pudo comprobarse", async () => {
  const request = new Request("http://localhost/api/test");
  const operation = vi.fn(async () => new Response("OK"));
  const guarded = withPlatformAdmin(operation);
  guard.mockResolvedValueOnce(null);
  expect((await guarded(request)).status).toBe(404);
  for (const route of [withAuth(operation), () => guarded(request)]) {
    guard.mockRejectedValueOnce(new Error("dato interno"));
    const response = await route();
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("5");
    expect(await response.text()).not.toContain("dato interno");
  }
  expect(operation).not.toHaveBeenCalled();
});
