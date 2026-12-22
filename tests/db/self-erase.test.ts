import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { expect, it, vi } from "vitest";
import { POST } from "@/app/api/data-erase/route";
import { sessionContext, type SessionContext } from "@/lib/auth/session";
import { getSystemDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { resetEnvCacheForTests } from "@/lib/env";
import { retryErasedFiles, ERASE_PHRASE } from "@/server/platform-admin/self-erase";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

const h = vi.hoisted(() => ({ session: null as SessionContext | null }));
vi.mock("@/lib/auth/session", async (original) => ({
  ...await original<typeof import("@/lib/auth/session")>(),
  requireSession: async () => h.session,
}));

it("confirma al propietario, conserva cuentas compartidas y retoma la limpieza una sola vez", async () => {
  const media = await mkdtemp(path.join(tmpdir(), "erase-"));
  vi.stubEnv("MEDIA_DIR", media);
  resetEnvCacheForTests();
  const db = getSystemDb();
  const userId = newId("user");
  const password = "contraseña-de-prueba";
  const { id: org } = await crearOrganizacion("Eliminar");
  const { id: other } = await crearOrganizacion("Conservar");
  const audit = schema.platformAuditLog;
  const history = () => db.select().from(audit).where(eq(audit.targetOrgId, org));
  const submit = (pass?: string) => POST(new Request("http://localhost/api/data-erase", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: pass, confirm: ERASE_PHRASE }),
  }));
  try {
    await db.insert(schema.user).values({ id: userId, name: "Cuenta", email: userId + "@ejemplo.test" });
    await db.insert(schema.account).values({
      id: newId("account"), userId, accountId: userId, providerId: "credential", password: await hashPassword(password),
    });
    for (const organizationId of [org, other]) {
      await db.insert(schema.member).values({ id: newId("member"), organizationId, userId, role: "owner" });
      await mkdir(path.join(media, organizationId));
      await writeFile(path.join(media, organizationId, "archivo"), "prueba");
    }
    h.session = sessionContext(userId, org, "asesor");
    expect((await submit(password)).status).toBe(403);
    h.session = sessionContext(userId, org, "owner");
    expect((await submit()).status).toBe(422);
    expect((await submit("incorrecta")).status).toBe(403);
    expect(await history()).toHaveLength(0);
    // Una ruta no disponible simula un fallo de almacenamiento incluso como root.
    const team = path.join(media, "team-chat");
    await writeFile(team, "bloqueado");
    const response = await submit(password);
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ cleanupPending: true, accounts: 0 });
    expect(await history()).toHaveLength(1);
    expect((await submit(password)).status).toBe(404);
    await rm(team);
    await mkdir(path.join(team, org), { recursive: true });
    await retryErasedFiles();
    await retryErasedFiles();
    expect((await history()).map(row => row.action).sort()).toEqual([
      "organization.self_erase_cleanup_completed", "organization.self_erase_cleanup_requested",
    ]);
    await expect(readFile(path.join(media, org, "archivo"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(path.join(team, org))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(path.join(media, other, "archivo"), "utf8")).toBe("prueba");
    expect(await db.select().from(schema.member).where(eq(schema.member.userId, userId))).toHaveLength(1);
  } finally {
    h.session = null;
    vi.unstubAllEnvs();
    resetEnvCacheForTests();
    await rm(media, { recursive: true, force: true });
    await db.delete(audit).where(eq(audit.targetOrgId, org));
    await borrarOrganizaciones([org, other]);
    await db.delete(schema.user).where(eq(schema.user.id, userId));
  }
});
