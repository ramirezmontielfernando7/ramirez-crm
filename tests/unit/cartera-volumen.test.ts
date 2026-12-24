import { describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";
import { reassignAllFrom, releaseAllFrom } from "@/server/assignment/assign";

const h = vi.hoisted(() => ({ getDb: vi.fn(), publish: vi.fn() }));
vi.mock("@/lib/db", async (original) => ({
  ...await original<typeof import("@/lib/db")>(),
  getDb: h.getDb,
}));
vi.mock("@/server/events/bus", () => ({ publish: h.publish }));

// Drizzle real y transporte simulado. Cuenta los parámetros que recibiría
// postgres-js, incluidos los nulos de la bitácora.
function cartera(total: number, fallarEn?: number) {
  const inserts: number[] = [];
  const reads: string[] = [];
  h.publish.mockClear();
  const client = {
    options: { parsers: {}, serializers: {} },
    begin: vi.fn((fn: (tx: unknown) => Promise<unknown>) => fn(client)),
    unsafe(query: string, params: unknown[]) {
      if (query.startsWith('insert into "contact_assignment_event"')) {
        inserts.push(params.length);
        if (fallarEn === inserts.length) throw new Error("fallo de historial");
      }
      return {
        values: () => {
          reads.push(query);
          if (query.includes('from "member"')) return [["miembro"]];
          if (query.includes('from "contact"')) {
            return Array.from({ length: total }, (_, i) => ["c" + i, "origen"]);
          }
          return [];
        },
      };
    },
  };
  h.getDb.mockReturnValue(drizzle(client as unknown as Sql));
  return { inserts, reads, begin: client.begin };
}

describe("traspaso de una cartera grande", () => {
  it("agrupa el historial sin desbordar parámetros y respeta el dueño al bloquear", async () => {
    const { inserts, reads, begin } = cartera(6000);
    const result = await reassignAllFrom({
      organizationId: "org", fromUserId: "origen", toUserId: "destino", actorUserId: "admin",
    });
    expect(result.ok && result.changed.length).toBe(6000);
    expect(begin).toHaveBeenCalledTimes(1);
    expect(reads.some((q) => /from "member".*for share/.test(q))).toBe(true);
    expect(reads.some((q) => /from "contact".*where .*assigned_user_id.*for update/.test(q))).toBe(true);
    expect(inserts.length).toBeGreaterThan(1);
    expect(Math.max(...inserts)).toBeLessThan(65534);
    expect(h.publish).toHaveBeenCalledTimes(1);
  });

  it("un fallo del segundo bloque aborta la operación sin notificar", async () => {
    cartera(501, 2);
    await expect(releaseAllFrom("org", "origen", "admin")).rejects.toThrow();
    expect(h.publish).not.toHaveBeenCalled();
  });

  it("la baja permite aplazar el aviso hasta el commit exterior", async () => {
    cartera(501);
    const avisos: (() => void)[] = [];
    const result = await releaseAllFrom("org", "origen", "admin", (fn) => avisos.push(fn));
    expect(result.ok && result.changed.length).toBe(501);
    expect(h.publish).not.toHaveBeenCalled();
    avisos.forEach((fn) => fn());
    expect(h.publish).toHaveBeenCalledTimes(1);
  });
});
