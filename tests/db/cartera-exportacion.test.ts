import { afterEach, expect, it, vi } from "vitest";
import { and, count, eq, sql } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { sessionContext, type SessionContext } from "@/lib/auth/session";
import { getDb, getSystemDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { runWithOrganization } from "@/lib/request-context";
import { reassignAllFrom } from "@/server/assignment/assign";
import { buildDataExportStream } from "@/server/data-export/stream";
import { DELETE } from "@/app/api/settings/team/[id]/route";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

const h = vi.hoisted(() => ({ session: null as SessionContext | null }));
vi.mock("@/lib/auth/session", async (original) => ({
  ...await original<typeof import("@/lib/auth/session")>(),
  requireSession: async () => h.session,
}));

const orgs: string[] = [];
const users: string[] = [];
afterEach(async () => {
  h.session = null;
  await borrarOrganizaciones(orgs.splice(0));
  for (const id of users.splice(0)) await getSystemDb().delete(schema.user).where(eq(schema.user.id, id));
}, 60_000); // La limpieza en cascada del historial masivo tiene un presupuesto independiente.

it("traspasa 6.000 fichas y al dar de baja libera toda la cartera con historial", async () => {
  const { id: org } = await crearOrganizacion("Traspaso");
  orgs.push(org);
  const db = getSystemDb();
  async function alta(role: "owner" | "asesor") {
    const id = newId("user");
    const memberId = newId("member");
    users.push(id);
    await db.insert(schema.user).values({ id, name: role, email: id + "@x.test", emailVerified: true });
    await db.insert(schema.member).values({ id: memberId, organizationId: org, userId: id, role });
    return { id, memberId };
  }
  const actor = await alta("owner");
  const a = await alta("asesor");
  const b = await alta("asesor");
  h.session = sessionContext(actor.id, org, "owner");
  await db.execute(sql`insert into contact (id,organization_id,wa_identity,name,assigned_user_id)
    select ${org}::text || n, ${org}, 'qa' || n, 'Cartera', ${a.id} from generate_series(1,6000) n`);
  const result = await runWithOrganization(org, () => reassignAllFrom({
    organizationId: org, fromUserId: a.id, toUserId: b.id, actorUserId: actor.id,
  }));
  if (!result.ok || !result.batchId) throw new Error("No se traspasó la cartera");
  expect(result.changed).toHaveLength(6000);
  const e = schema.contactAssignmentEvent;
  const [moved] = await db.select({ n: count() }).from(e).where(and(
    eq(e.organizationId, org), eq(e.batchId, result.batchId), eq(e.fromUserId, a.id), eq(e.toUserId, b.id),
  ));
  expect(moved?.n).toBe(6000);
  const response = await DELETE(new Request("http://localhost/api/settings/team/" + b.memberId, { method: "DELETE" }),
    { params: Promise.resolve({ id: b.memberId }) });
  expect(response.status).toBe(200);
  const [released] = await db.select({ n: count() }).from(e).where(and(
    eq(e.organizationId, org), eq(e.fromUserId, b.id), eq(e.source, "sistema"),
  ));
  expect(released?.n).toBe(6000);
  expect(await db.select().from(schema.member).where(eq(schema.member.id, b.memberId))).toHaveLength(0);
}, 60_000);

it("mensajes.csv mantiene microsegundos y desempata por ID sin repetir mensajes al paginar", async () => {
  const { id: org } = await crearOrganizacion("Exportación");
  orgs.push(org);
  const contactId = newId("contact");
  const conversationId = newId("conversation");
  const session = sessionContext(newId("user"), org, "owner");
  await runWithOrganization(org, async () => {
    const db = getDb();
    await db.insert(schema.contact).values({ id: contactId, organizationId: org, waIdentity: "qa", name: "Ana" });
    await db.insert(schema.conversation).values({ id: conversationId, organizationId: org, contactId });
    // Las filas 2.000 y 2.001 coinciden al microsegundo, igual que 4.000 y 4.001.
    await db.execute(sql`insert into message (id,organization_id,conversation_id,direction,text,created_at)
      select ${conversationId}::text || lpad(n::text, 5, '0'), ${org}, ${conversationId}, 'out', 'testigo' || n,
        timestamp '2026-12-21 03:01:02.123456' + (n / 2) * interval '1 second'
      from generate_series(1,4001) n`);
    const bytes = new Uint8Array(await new Response(buildDataExportStream(session)).arrayBuffer());
    const csv = strFromU8(unzipSync(bytes)["mensajes.csv"]!);
    expect(csv.match(/testigo\d+/g)).toEqual(Array.from({ length: 4001 }, (_, i) => "testigo" + (i + 1)));
  });
});
