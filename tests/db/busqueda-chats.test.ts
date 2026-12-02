import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSystemDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { resetEnvCacheForTests } from "@/lib/env";
import { runWithOrganization } from "@/lib/request-context";
import { embeddingsMock } from "@/server/dev/embeddings-mock";
import { indexOrganization } from "@/server/chat-search/indexer";
import { searchChats } from "@/server/chat-search/search";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

/**
 * 052 — Búsqueda por significado en chats contra Postgres REAL (RLS):
 * se indexa lo viejo, la transcripción de una nota de voz entra al índice,
 * un asesor solo encuentra SUS chats, otra organización no ve nada, y los
 * chats de prueba no se indexan. Sin servicio de embeddings queda el texto.
 */

type Org = Awaited<ReturnType<typeof crearOrganizacion>>;
let A: Org;
let B: Org;
let server: Server;
let dueno: string;
let asesor: string;
let embedCaido = false;
const sys = () => getSystemDb();
const as = <T>(org: string, fn: () => Promise<T>) => runWithOrganization(org, fn);
const HACE_UN_RATO = new Date(Date.now() - 60 * 60 * 1000);

async function persona(org: string, rol: "owner" | "advisor"): Promise<string> {
  const id = newId("user");
  await sys().insert(schema.user).values({ id, name: rol, email: `${id}@chats.test`, emailVerified: true });
  await sys().insert(schema.member).values({ id: newId("member"), organizationId: org, userId: id, role: rol });
  return id;
}

async function chat(
  org: string,
  opts: { asignado?: string; prueba?: boolean; mensajes: { dir?: "in" | "out"; text?: string; transcript?: string }[] }
) {
  const contactId = newId("contact");
  const tel = `52155${Math.floor(Math.random() * 1e8).toString().padStart(8, "0")}`;
  await sys().insert(schema.contact).values({
    id: contactId,
    organizationId: org,
    waIdentity: tel,
    phone: tel,
    name: "Cliente " + tel.slice(-4),
    assignedUserId: opts.asignado ?? null,
  });
  const conversationId = newId("conversation");
  await sys().insert(schema.conversation).values({
    id: conversationId,
    organizationId: org,
    contactId,
    isTest: opts.prueba ?? false,
    lastMessageAt: HACE_UN_RATO,
  });
  let i = 0;
  for (const m of opts.mensajes) {
    let mediaAssetId: string | null = null;
    if (m.transcript) {
      mediaAssetId = newId("mediaAsset");
      await sys().insert(schema.mediaAsset).values({
        id: mediaAssetId,
        organizationId: org,
        kind: "audio",
        payload: { transcript: { text: m.transcript, model: "whisper", at: HACE_UN_RATO.toISOString() } },
      });
    }
    await sys().insert(schema.message).values({
      id: newId("message"),
      organizationId: org,
      conversationId,
      direction: m.dir ?? "in",
      type: m.transcript ? "audio" : "text",
      text: m.text ?? null,
      mediaAssetId,
      status: "delivered",
      createdAt: new Date(HACE_UN_RATO.getTime() + i++ * 1000),
    });
  }
  return { contactId, conversationId };
}

const accesoDe = (org: string, userId: string, seesAll: boolean) => ({ organizationId: org, userId, seesAll });

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (embedCaido) return void res.writeHead(503).end("caído");
      const r = embeddingsMock(JSON.parse(raw || "{}"));
      res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(r.json));
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  process.env.EMBEDDINGS_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.EMBEDDINGS_MODEL = "intfloat/multilingual-e5-small";
  process.env.KB_DOCS_MIN_SIMILARITY = "0.2";
  resetEnvCacheForTests();
  A = await crearOrganizacion("Chats A");
  B = await crearOrganizacion("Chats B");
  dueno = await persona(A.id, "owner");
  asesor = await persona(A.id, "advisor");
});

afterAll(async () => {
  await borrarOrganizaciones([A.id, B.id]);
  await new Promise<void>((ok) => server.close(() => ok()));
});

describe("búsqueda por significado en chats", () => {
  it("indexa, encuentra por contenido (texto y nota de voz) y respeta quién ve qué", async () => {
    const factura = await chat(A.id, {
      asignado: dueno,
      mensajes: [{ text: "Hola, necesito mi factura del mes pasado" }, { dir: "out", text: "Claro, te la mando" }],
    });
    const voz = await chat(A.id, {
      asignado: asesor,
      mensajes: [{ transcript: "quiero cotizar una cocina integral para mi casa" }],
    });
    const prueba = await chat(A.id, { prueba: true, mensajes: [{ text: "factura de prueba del laboratorio" }] });
    await chat(B.id, { mensajes: [{ text: "factura secreta de la otra empresa" }] });

    const n = await as(A.id, () => indexOrganization(A.id));
    expect(n).toBeGreaterThanOrEqual(2);
    await as(B.id, () => indexOrganization(B.id));

    // El dueño ve todo en SU organización.
    const r = await as(A.id, () => searchChats(accesoDe(A.id, dueno, true), "factura"));
    expect(r.mode).toBe("semantic");
    expect(r.hits.map((h) => h.conversationId)).toContain(factura.conversationId);
    // Nunca el chat de prueba ni nada de la otra organización.
    expect(r.hits.map((h) => h.conversationId)).not.toContain(prueba.conversationId);
    expect(r.hits.every((h) => !h.content.includes("secreta"))).toBe(true);

    // La nota de voz transcrita entra al mismo índice.
    const v = await as(A.id, () => searchChats(accesoDe(A.id, dueno, true), "cotizar cocina"));
    expect(v.hits.map((h) => h.conversationId)).toContain(voz.conversationId);
    expect(v.hits[0]!.content).toContain("(nota de voz)");

    // El asesor solo encuentra los chats que tiene asignados.
    const a1 = await as(A.id, () => searchChats(accesoDe(A.id, asesor, false), "factura"));
    expect(a1.hits.map((h) => h.conversationId)).not.toContain(factura.conversationId);
    const a2 = await as(A.id, () => searchChats(accesoDe(A.id, asesor, false), "cocina"));
    expect(a2.hits.map((h) => h.conversationId)).toContain(voz.conversationId);

    // La otra organización solo ve lo suyo.
    const b = await as(B.id, () => searchChats(accesoDe(B.id, "x", true), "factura"));
    expect(b.hits.length).toBe(1);
    expect(b.hits[0]!.content).toContain("secreta");
  });

  it("los mensajes muy recientes aún no se indexan y lo nuevo se agrega sin duplicar", async () => {
    const c = await chat(A.id, { asignado: dueno, mensajes: [{ text: "primer mensaje sobre garantía" }] });
    await as(A.id, () => indexOrganization(A.id));
    const contar = async () =>
      (await sys().select().from(schema.chatChunk).where(eq(schema.chatChunk.conversationId, c.conversationId))).length;
    expect(await contar()).toBe(1);
    // Llega un mensaje nuevo (hace un rato) y otro de hace un segundo (no se indexa todavía).
    await sys().insert(schema.message).values({
      id: newId("message"), organizationId: A.id, conversationId: c.conversationId, direction: "in", type: "text",
      text: "segundo mensaje sobre garantía", status: "delivered", createdAt: new Date(HACE_UN_RATO.getTime() + 60_000),
    });
    await sys().insert(schema.message).values({
      id: newId("message"), organizationId: A.id, conversationId: c.conversationId, direction: "in", type: "text",
      text: "mensaje reciente", status: "delivered", createdAt: new Date(),
    });
    await as(A.id, () => indexOrganization(A.id));
    const filas = await sys().select().from(schema.chatChunk).where(eq(schema.chatChunk.conversationId, c.conversationId));
    expect(filas.length).toBe(1);
    expect(filas[0]!.messageCount).toBe(2);
    expect(filas[0]!.content).not.toContain("reciente");
  });

  it("sin servicio de embeddings la búsqueda sigue por texto y los vectores se completan después", async () => {
    embedCaido = true;
    const c = await chat(A.id, { asignado: dueno, mensajes: [{ text: "pregunta sobre envíos internacionales" }] });
    await as(A.id, () => indexOrganization(A.id));
    const [fila] = await sys().select().from(schema.chatChunk).where(eq(schema.chatChunk.conversationId, c.conversationId));
    expect(fila!.embedding).toBeNull();
    const r = await as(A.id, () => searchChats(accesoDe(A.id, dueno, true), "envios internacionales"));
    expect(r.mode).toBe("text_only");
    expect(r.hits.map((h) => h.conversationId)).toContain(c.conversationId);
    embedCaido = false;
    await as(A.id, () => indexOrganization(A.id));
    const [despues] = await sys().select().from(schema.chatChunk).where(eq(schema.chatChunk.conversationId, c.conversationId));
    expect(despues!.embedding).not.toBeNull();
  });
});
