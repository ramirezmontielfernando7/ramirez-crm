import { expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { runWithOrganization } from "@/lib/request-context";
import { listMessages } from "@/server/inbox/queries";
import { borrarOrganizaciones, crearOrganizacion } from "./fixtures";

it("el cursor del chat recupera todos los mensajes en orden incluso con tiempos empatados", async () => {
  const { id: org } = await crearOrganizacion("Historial por páginas");
  try {
    const contactId = newId("contact");
    const conversationId = newId("conversation");
    const access = { organizationId: org, userId: newId("user"), seesAll: true };
    await runWithOrganization(org, async () => {
      const db = getDb();
      await db.insert(schema.contact).values({ id: contactId, organizationId: org, waIdentity: "qa", name: "Prueba" });
      await db.insert(schema.conversation).values({ id: conversationId, organizationId: org, contactId });
      await db.execute(sql`insert into message (id,organization_id,conversation_id,direction,text,created_at)
        select ${conversationId}::text || lpad(n::text, 4, '0'), ${org}, ${conversationId}, 'out', n::text,
          timestamp '2026-12-21 03:01:02.123100' + (n / 3) * interval '1 microsecond'
          from generate_series(1,105) n`);
      const page = (before?: string) => listMessages(access, conversationId, undefined, { take: 50, before });
      const last = await page();
      const middle = await page(last[0]!.message.id);
      const first = await page(middle[0]!.message.id);
      expect([...first, ...middle, ...last].map((r) => Number(r.message.text))).toEqual(Array.from({ length: 105 }, (_, i) => i + 1));
      expect(await page("otro-chat")).toEqual([]);
    });
  } finally {
    await borrarOrganizaciones([org]);
  }
});
