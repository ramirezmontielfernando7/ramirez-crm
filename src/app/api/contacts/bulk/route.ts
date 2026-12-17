import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { BULK_ACTIONS } from "@/lib/contact-bulk";
import { checkRateLimit } from "@/lib/rate-limit";
import { applyBulk, BulkError, getBulkOptions, previewBulk } from "@/server/contacts-io/bulk";

export const dynamic = "force-dynamic";
const id = z.string().min(1).max(100);
const scope = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("selection"), ids: z.array(id).min(1).max(500) }).strict(),
  z.object({ kind: z.literal("tag"), id }).strict(),
  z.object({ kind: z.literal("batch"), id }).strict(),
  z.object({ kind: z.literal("history"), id }).strict(),
]);
const input = z.discriminatedUnion("step", [
  z.object({ step: z.literal("preview"), action: z.enum(BULK_ACTIONS), scope }).strict(),
  z.object({
    step: z.literal("apply"), action: z.enum(BULK_ACTIONS), scope,
    ticket: z.object({
      id: z.string().regex(/^cba_[a-z0-9]{20}$/), expires: z.number().int().positive(),
      signature: z.string().regex(/^[a-f0-9]{64}$/),
    }).strict(),
    confirm: z.string().trim().min(1).max(64),
  }).strict(),
]);

export const GET = withAuth(async (session) => {
  return Response.json(await getBulkOptions(session.access), { headers: { "Cache-Control": "no-store" } });
}, { permission: "contacts.bulk" });

export const POST = withAuth(async (session, req: Request) => {
  if (req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return apiError(415, "json_expected", "Se requiere JSON");
  }
  const limit = checkRateLimit(`bulk:${session.organizationId}:${session.userId}`, { windowMs: 60_000, max: 45 });
  if (!limit.allowed) return apiError(429, "rate_limited", "Espera un momento antes de volver a intentarlo.");
  const body = await parseBody(req, input);
  if (!body.ok) return body.response;
  const data = body.data;
  const request = { action: data.action, scope: data.scope };
  try {
    return Response.json(data.step === "preview"
      ? await previewBulk(session.access, request)
      : await applyBulk(session.access, request, data.ticket, data.confirm));
  } catch (err) {
    if (err instanceof BulkError) return apiError(err.status, "bulk_rejected", err.message);
    throw err;
  }
}, { permission: "contacts.bulk" });
