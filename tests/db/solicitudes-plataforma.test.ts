import { afterAll, describe, expect, it } from "vitest";
import { eq, like } from "drizzle-orm";
import { getSystemDb, schema } from "@/lib/db";
import { requestTotal, countOpenRequests, createPlatformRequest, listPlatformRequests, updatePlatformRequest } from "@/server/platform-admin/requests";

/**
 * 053 — La bandeja de solicitudes contra Postgres real: crear, listar por
 * estado, pasar a «en proceso» y «resuelta» (con fecha) y reabrir.
 */
const MARCA = "prueba-053:";

afterAll(async () => {
  await getSystemDb().delete(schema.platformRequest).where(like(schema.platformRequest.title, `${MARCA}%`));
});

describe("053 — solicitudes de la plataforma", () => {
  it("nace «nueva», se atiende y se resuelve con fecha; reabrir limpia la fecha", async () => {
    const id = await createPlatformRequest({
      kind: "support",
      org: { id: "org_x", name: "Negocio X" },
      user: { id: "usr_x", email: "dueno@x.test" },
      title: `${MARCA} no me llegan mensajes`,
      body: "Desde ayer",
    });
    expect(id).toBeTruthy();

    const nuevas = await listPlatformRequests({ status: "new" });
    const mia = nuevas.find((r) => r.id === id);
    expect(mia?.orgName).toBe("Negocio X");
    expect(mia?.kind).toBe("support");
    expect((await countOpenRequests()).new).toBeGreaterThanOrEqual(1);

    const enProceso = await updatePlatformRequest(id!, { status: "in_progress", note: "lo reviso" });
    expect(enProceso?.status).toBe("in_progress");
    expect(enProceso?.note).toBe("lo reviso");
    expect(enProceso?.resolvedAt).toBeNull();
    expect(await updatePlatformRequest(id!, { revision: mia!.updatedAt, note: "obsoleta" })).toBeNull();
    expect((await updatePlatformRequest(id!, { revision: enProceso!.updatedAt, note: "lo reviso" }))?.status).toBe("in_progress");

    const resuelta = await updatePlatformRequest(id!, { status: "resolved" });
    expect(resuelta?.resolvedAt).not.toBeNull();
    expect((await listPlatformRequests({ status: "new" })).some((r) => r.id === id)).toBe(false);

    const reabierta = await updatePlatformRequest(id!, { status: "new" });
    expect(reabierta?.resolvedAt).toBeNull();
    expect(reabierta?.note).toBe("lo reviso");
  });

  it("una solicitud que no existe responde null", async () => {
    expect(await updatePlatformRequest("prq_noexiste", { status: "resolved" })).toBeNull();
  });

  it("el estado y el tipo solo aceptan los valores permitidos (restricción de la BD)", async () => {
    await expect(
      getSystemDb().insert(schema.platformRequest).values({ id: "prq_mal", kind: "otro" as never, title: `${MARCA} x` })
    ).rejects.toThrow();
    await getSystemDb().delete(schema.platformRequest).where(eq(schema.platformRequest.id, "prq_mal"));
  });
});

it("el cursor de solicitudes conserva los empates y el total después de resolver la fila límite", async () => {
  const pending = await requestTotal("new");
  const createdAt = new Date("2099-01-01T00:00:00.000Z");
  const rows = Array.from({ length: 201 }, (_, n) => ({
    id: "prq_cursor_" + String(n).padStart(3, "0"),
    title: MARCA + " cursor " + n,
    kind: "support" as const,
    createdAt,
  }));
  await getSystemDb().insert(schema.platformRequest).values(rows);
  expect(await requestTotal("new")).toBe(pending + 201);
  const page = await listPlatformRequests({ status: "new", limit: 50 });
  const after = page.at(-1)!.id;
  await updatePlatformRequest(after, { status: "resolved" });
  const next = await listPlatformRequests({ status: "new", limit: 50, after });
  expect(next.map((r) => r.id)).toEqual(rows.slice(101, 151).reverse().map((r) => r.id));
  expect(await requestTotal("new")).toBe(pending + 200);
});
