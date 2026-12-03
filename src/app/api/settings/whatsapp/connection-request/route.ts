import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { requestWhatsappConnection } from "@/server/whatsapp/connection-request";

export const dynamic = "force-dynamic";

const schema = z
  .object({
    kind: z.enum(["connect", "add", "reconnect"]),
    phone: z.string().trim().min(7, "Escribe el número con lada.").max(30),
    use: z.enum(["business_app", "new_number", "unsure"]),
  })
  .strict();

/**
 * «Solicitar conexión»: avisa a la plataforma qué número quiere conectar la
 * organización. Máximo 3 por hora por organización.
 */
export const POST = withAuth(
  async (session, req: Request) => {
    const body = await parseBody(req, schema);
    if (!body.ok) return body.response;
    const limit = checkRateLimit(`wa-connection-request:${session.organizationId}`, { windowMs: 60 * 60_000, max: 3 });
    if (!limit.allowed) return apiError(429, "connection_request_rate_limited", "Ya enviaste varias solicitudes. Te contactamos pronto.");
    await requestWhatsappConnection({
      organizationId: session.organizationId,
      userId: session.userId,
      ...body.data,
      ip: clientIp(req.headers),
    });
    return Response.json({ ok: true, at: new Date().toISOString() });
  },
  { permission: "settings.manage" }
);
