import { afterEach, expect, it, vi } from "vitest";

const role = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ getSql: () => async () => [], getSystemSql: () => async () => [] }));
vi.mock("@/server/db-role-check", () => ({ checkDbRole: role, lastDbRoleCheck: () => null }));
vi.mock("@/server/shutdown", () => ({ isShuttingDown: () => false }));
import { GET } from "@/app/api/health/route";

afterEach(() => {
  vi.unstubAllEnvs();
  role.mockReset();
});

it("la comprobación de disponibilidad consulta el rol y no divulga su nombre", async () => {
  const req = new Request("http://localhost/api/health?ready=1");
  for (const result of [null, { user: "ejemplo", safe: false }]) {
    role.mockResolvedValueOnce(result);
    const res = await GET(req);
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("ejemplo");
  }
  role.mockResolvedValueOnce({ user: "ejemplo", safe: true });
  expect(await (await GET(req)).json()).toMatchObject({ ok: true, rls: true });
});

it("un resultado desconocido bloquea el modo estricto sin cambiar la respuesta básica predeterminada", async () => {
  vi.stubEnv("DB_ROLE_STRICT", "true");
  expect((await GET(new Request("http://localhost/api/health"))).status).toBe(503);
  vi.stubEnv("DB_ROLE_STRICT", "false");
  expect((await GET(new Request("http://localhost/api/health"))).status).toBe(200);
});

it("en modo estricto vuelve a comprobar el rol al cambiar de estado y evita respuestas en caché", async () => {
  vi.stubEnv("DB_ROLE_STRICT", "true");
  const req = new Request("http://localhost/api/health");
  role.mockResolvedValueOnce({ safe: true })
    .mockResolvedValueOnce({ safe: false })
    .mockRejectedValueOnce(new Error("detalle privado del servidor"))
    .mockResolvedValueOnce({ safe: true });
  for (const status of [200, 503, 503, 200]) {
    const res = await GET(req);
    expect(res.status).toBe(status);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).not.toContain("detalle privado");
  }
  expect(role).toHaveBeenCalledTimes(4);
});
