import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { can } from "@/lib/auth/permissions";
import { checkRateLimit } from "@/lib/rate-limit";
import { BulkError, distributeContacts } from "@/server/contacts-io/bulk";

const id = z.string().trim().min(1).max(100);
const schema = z.object({
  users: z.array(id).min(1).max(100),
  ids: z.array(id).min(1).max(500).optional(),
  batch: id.optional(),
  filters: z.string().max(8000),
  reassign: z.boolean(),
  approval: z.object({
    expires: z.number().int().positive(),
    signature: z.string().regex(/^[a-f0-9]{64}$/),
    confirm: z.string().trim().max(40),
  }).strict().optional(),
}).strict();

export const POST = withAuth(async (session, req: Request) => {
  if (!can(session, "assignment.manage") || !session.access.seesAll)
    return apiError(403, "forbidden", "No puedes repartir esta base.");
  if (req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
    return apiError(415, "json_expected", "Se requiere JSON");
  if (!checkRateLimit(`distribution:${session.organizationId}:${session.userId}`, { windowMs: 60000, max: 30 }).allowed)
    return apiError(429, "limit", "Espera un minuto.");
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;
  try {
    return Response.json(await distributeContacts(session.access, body.data), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof BulkError) return apiError(err.status, "bulk_rejected", err.message);
    throw err;
  }
}, { permission: "contacts.bulk" });
