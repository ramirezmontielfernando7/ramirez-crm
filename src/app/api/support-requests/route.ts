import { z } from "zod";
import { parseBody, withAuth } from "@/lib/api";
import { apiError } from "@/lib/api";
import { checkRateLimit } from "@/lib/rate-limit";
import { SUPPORT_BODY_MAX, SUPPORT_TITLE_MAX } from "@/lib/platform-requests";
import { createPlatformRequest, noticeToPlatform, requesterInfo } from "@/server/platform-admin/requests";

export const dynamic = "force-dynamic";

const bodySchema = z
  .object({ title: z.string().trim().min(3).max(SUPPORT_TITLE_MAX), body: z.string().trim().max(SUPPORT_BODY_MAX).optional() })
  .strict();

/**
 * 053 — «Pedir ayuda»: cualquier persona del equipo levanta una solicitud a la
 * plataforma. Llega a la bandeja de Solicitudes y a «Avisos». Máximo 5 por hora
 * por persona. Solo lo que la persona escribe: nunca contenido de chats.
 */
export const POST = withAuth(async (session, req: Request) => {
  const parsed = await parseBody(req, bodySchema);
  if (!parsed.ok) return parsed.response;
  const limit = checkRateLimit(`support-request:${session.userId}`, { windowMs: 60 * 60_000, max: 5 });
  if (!limit.allowed) return apiError(429, "support_rate_limited", "Ya enviaste varias solicitudes. Te contactamos pronto.");
  const { org, user: who } = await requesterInfo(session.organizationId, session.userId);
  const id = await createPlatformRequest({
    kind: "support",
    org,
    user: who,
    title: parsed.data.title,
    body: parsed.data.body ?? null,
  });
  if (!id) return apiError(500, "internal", "No se pudo enviar. Intenta de nuevo.");
  await noticeToPlatform(session.organizationId, `🆘 Solicitud de ayuda de «${org.name}»: ${parsed.data.title}. Respóndele a ${who?.email ?? "su Propietario"}.`);
  return Response.json({ ok: true });
});
