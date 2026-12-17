import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getSystemDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { sessionContext, type SessionContext } from "@/lib/auth/session";
import { GET } from "@/app/api/contacts/route";
import { GET as exportar } from "@/app/api/contacts/export/route";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

const h = vi.hoisted(() => ({ session: null as SessionContext | null }));
vi.mock("@/lib/auth/session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...real,
    requireSession: async () => {
      if (!h.session) throw new real.UnauthorizedError();
      return h.session;
    },
    getSessionOrNull: async () => h.session,
  };
});

const owner = newId("user"), asesor = newId("user");
const sistema = newId("contactTag"), manual = newId("contactTag");
let org: string, otra: string;

beforeAll(async () => {
  const db = getSystemDb();
  org = (await crearOrganizacion("Filtros A")).id;
  otra = (await crearOrganizacion("Filtros B")).id;
  await db.insert(schema.user).values([owner, asesor].map((id) => ({
    id, name: "Pruebas", email: `${id}@etiquetas.test`, emailVerified: true,
  })));
  await db.insert(schema.member).values([
    { id: newId("member"), organizationId: org, userId: owner, role: "owner" },
    { id: newId("member"), organizationId: org, userId: asesor, role: "asesor" },
  ]);
  await db.insert(schema.contactTag).values([
    { id: sistema, name: "Import: lista", organizationId: org, systemOrigin: "import" },
    { id: manual, name: "Import: manual", organizationId: org },
  ]);
  for (const [name, tags] of [
    ["Libre", []], ["Solo carga", [sistema]], ["Usuario", [manual]],
    ["Ambas", [sistema, manual]], ["Archivado", []], ["Ajeno", []],
  ] as const) {
    const id = newId("contact");
    await db.insert(schema.contact).values({
      id, name, organizationId: name === "Ajeno" ? otra : org, waIdentity: id,
      archivedAt: name === "Archivado" ? new Date() : null,
      assignedUserId: name === "Solo carga" || name === "Ambas" ? asesor : null,
    });
    for (const tagId of tags) {
      await db.insert(schema.contactTagAssignment).values({ organizationId: org, contactId: id, tagId });
    }
  }
});

afterAll(async () => {
  await borrarOrganizaciones([org, otra]);
  for (const id of [owner, asesor]) await getSystemDb().delete(schema.user).where(eq(schema.user.id, id));
});

function req(query: string, csv = false) {
  return new Request(`http://localhost/api/contacts${csv ? "/export" : ""}?${query}`);
}

async function lista(query: string, rol: "owner" | "asesor" = "owner") {
  h.session = sessionContext(rol === "owner" ? owner : asesor, org, rol);
  const res = await GET(req(query));
  expect(res.status).toBe(200);
  return await res.json() as { total: number; contacts: {name: string; tags: unknown[]}[] };
}

describe("Contactos · Sin etiquetas", () => {
  it("omite solo las marcas de sistema y filtra antes de contar y paginar", async () => {
    const p1 = await lista("untagged=true&page=1&pageSize=1");
    const p2 = await lista("untagged=true&page=2&pageSize=1");
    expect([p1.total, p2.total]).toEqual([2, 2]);
    const filas = [...p1.contacts, ...p2.contacts];
    expect(filas.map((c) => c.name).sort()).toEqual(["Libre", "Solo carga"]);
    expect(filas.every((c) => !c.tags.length)).toBe(true);
    expect((await lista("untagged=false")).total).toBe(4);
    expect((await lista(`tag=${manual}`)).total).toBe(2);
  });

  it("respeta límites de asesor, búsqueda y archivados", async () => {
    expect(await lista("untagged=true", "asesor")).toMatchObject({ total: 1, contacts: [{ name: "Solo carga" }] });
    expect(await lista("untagged=true&q=lib")).toMatchObject({ total: 1, contacts: [{ name: "Libre" }] });
    expect((await lista("untagged=true&archived=true")).total).toBe(3);
  });

  it("exporta exactamente los contactos filtrados de la organización", async () => {
    h.session = sessionContext(owner, org, "owner");
    const res = await exportar(req("untagged=true", true));
    expect(res.status).toBe(200);
    const csv = await res.text();
    expect(csv).toContain("Libre");
    expect(csv).toContain("Solo carga");
    expect(csv).not.toMatch(/Usuario|Ambas|Archivado|Ajeno/);
  });

  it.each(["untagged=si", "untagged=true&tag=x", "untagged=false&untagged=true"])("rechaza filtros ambiguos: %s", async (q) => {
    h.session = sessionContext(owner, org, "owner");
    expect((await GET(req(q))).status).toBe(422);
    expect((await exportar(req(q, true))).status).toBe(422);
  });
});
