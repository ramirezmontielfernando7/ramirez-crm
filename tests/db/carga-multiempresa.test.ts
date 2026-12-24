import { AsyncLocalStorage } from "node:async_hooks";
import { inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/contacts/route";
import { sessionContext, type SessionContext } from "@/lib/auth/session";
import { getSystemDb, schema, withTenant } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

// Solo se sustituye la cookie de Better Auth. Cada petición tiene su propia
// sesión, pasa por withAuth y usa el pool de la aplicación, incluso en paralelo.
const sessions = new AsyncLocalStorage<SessionContext>();
vi.mock("@/lib/auth/session", async (load) => {
  const real = await load<typeof import("@/lib/auth/session")>();
  return {
    ...real,
    requireSession: async () => {
      const session = sessions.getStore();
      if (!session) throw new real.UnauthorizedError();
      return session;
    },
  };
});

const perOrg = Number(process.env.CONTACTS_LOAD_PER_ORG ?? 120);
const roles = new URL(process.env.DATABASE_URL!).username === "vocero_app";
const orgs: string[] = [];
const users: string[] = [];
const clients: SessionContext[] = [];

async function pageFor(session: SessionContext, page: number) {
  const start = performance.now();
  const response = await sessions.run(session, () =>
    GET(new Request(`http://localhost/api/contacts?q=alvarez&pageSize=20&page=${page}`))
  );
  expect(response.status).toBe(200);
  const { contacts, total } = await response.json() as {
    contacts: { id: string; assignee: { id: string } | null }[];
    total: number;
  };
  const ms = performance.now() - start;
  expect(total).toBe(session.role === "owner" ? perOrg : Math.floor(perOrg / 2));
  expect(contacts).toHaveLength(20);
  for (const row of contacts) {
    expect(row.id.startsWith(session.organizationId + "_")).toBe(true);
    if (session.role === "asesor") expect(row.assignee?.id).toBe(session.userId);
  }
  return { ids: contacts.map((c) => c.id), ms };
}

describe.skipIf(!roles)("Búsquedas simultáneas con RLS y permisos por empresa", () => {
  beforeAll(async () => {
    if (!Number.isInteger(perOrg) || perOrg < 80 || perOrg > 10_000) {
      throw new Error("CONTACTS_LOAD_PER_ORG debe ser un entero entre 80 y 10000");
    }
    const sys = getSystemDb();
    for (let n = 0; n < 3; n++) {
      const { id } = await crearOrganizacion("Carga multiempresa");
      orgs.push(id);
      for (const role of ["owner", "asesor"] as const) {
        const userId = newId("user");
        users.push(userId);
        await sys.insert(schema.user).values({
          id: userId, name: role, email: userId + "@carga.test", emailVerified: true,
        });
        await sys.insert(schema.member).values({
          id: newId("member"), userId, organizationId: id, role,
        });
        clients.push(sessionContext(userId, id, role));
      }
      const advisor = users[users.length - 1];
      // Los mismos nombres e identidades en cada empresa. La mitad sin asignar.
      await sys.execute(sql`
        insert into contact (id, organization_id, name, wa_identity, assigned_user_id)
        select ${id}::text || '_' || i, ${id}, 'Álvarez ' || i, 'bsuid:carga' || i,
               case when i % 2 = 0 then ${advisor}::text end
        from generate_series(1, ${perOrg}::integer) as g(i)
      `);
      await withTenant(id, async (tx) => {
        const [row] = await tx.execute(sql`
          select current_user as rol, row_security_active('contact') as activa,
                 (select count(*)::int from contact) as visibles
        `);
        expect(row).toMatchObject({ rol: "vocero_app", activa: true, visibles: perOrg });
      });
    }
  }, 90_000);

  afterAll(async () => {
    await borrarOrganizaciones(orgs);
    if (users.length) await getSystemDb().delete(schema.user).where(inArray(schema.user.id, users));
  }, 90_000);

  it("mantiene los totales, la asignación y páginas sin repetir en seis sesiones", async () => {
    const samples: number[][] = [];
    for (let round = 0; round <= 5; round++) {
      const results = await Promise.allSettled(clients.map(async (session) => {
        const first = await pageFor(session, 1);
        const second = await pageFor(session, 2);
        expect(new Set([...first.ids, ...second.ids]).size).toBe(40);
        return [first.ms, second.ms].map(Math.round);
      }));
      const times = results.flatMap((r) => {
        if (r.status === "rejected") throw r.reason;
        return r.value;
      });
      expect(times).toHaveLength(12);
      if (round > 0) samples.push(times);
    }
    // Una vuelta de calentamiento excluida. Cada fila alterna propietario y
    // asesor por organización, dos páginas por sesión. Sin tiempos de red.
    if (process.env.CONTACTS_LOAD_PER_ORG) {
      console.info(JSON.stringify({ perOrg, concurrentSessions: clients.length, samplesMs: samples }));
    }
  }, 120_000);
});
