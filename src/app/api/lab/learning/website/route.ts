import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { learnFromWebsite } from "@/server/learning/website";
import { moduleOff } from "@/server/modules";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const schema = z.object({ url: z.string().trim().min(3).max(500) });

/** 050 PR B — «Aprender de mi sitio web»: lee el sitio y guarda lo aprendido. */
export const POST = withAuth(async (session, req: Request) => {
  const off = await moduleOff(session.organizationId, "lab");
  if (off) return off;
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;
  const r = await learnFromWebsite(session.organizationId, body.data.url);
  if (r.ok) return Response.json(r);
  const status = r.error === "invalid_url" ? 400 : r.error === "quota_exceeded" ? 429 : r.error === "org_inactive" ? 403 : 422;
  return apiError(status, r.error, r.message);
}, { permission: "agent.manage" });
