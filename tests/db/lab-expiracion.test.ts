import { expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { cleanupOrphanRuns } from "@/instrumentation-node";
import { getSystemDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

it("arrancar otra réplica conserva la corrida viva y solo recupera la vencida una vez", async () => {
  const { id: organizationId } = await crearOrganizacion("Laboratorio");
  const id = newId("testRun");
  const db = getSystemDb();
  const table = schema.agentTestRun;
  const read = async () => (await db.select().from(table).where(eq(table.id, id)))[0]!;
  try {
    await db.insert(table).values({ organizationId, id, status: "running" });
    await cleanupOrphanRuns();
    expect((await read()).status).toBe("running");
    await db.update(table).set({ startedAt: new Date(Date.now() - 11 * 60_000) }).where(eq(table.id, id));
    await Promise.all([cleanupOrphanRuns(), cleanupOrphanRuns()]);
    const ended = await read();
    expect(ended.status).toBe("failed");
    expect(ended.finishedAt).not.toBeNull();
    await cleanupOrphanRuns();
    expect((await read()).finishedAt).toEqual(ended.finishedAt);
  } finally {
    await borrarOrganizaciones([organizationId]);
  }
});
