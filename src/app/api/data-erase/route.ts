import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { EraseError, eraseOwnOrganization } from "@/server/platform-admin/self-erase";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const schema = z.object({ confirm: z.string().max(40) }).strict();

/**
 * «Borrar todos mis datos»: IRREVERSIBLE. Solo el Propietario (`data.erase`),
 * escribiendo la frase de confirmación. Borra el negocio, sus cuentas y sus
 * archivos al momento; en la bitácora de plataforma queda una fila mínima.
 */
export const POST = withAuth(
  async (session, req: Request) => {
    const body = await parseBody(req, schema);
    if (!body.ok) return body.response;
    const limit = checkRateLimit(`data-erase:${session.organizationId}`, { windowMs: 60 * 60_000, max: 5 });
    if (!limit.allowed) return apiError(429, "erase_rate_limited", "Demasiados intentos. Vuelve a intentar más tarde.");
    try {
      const result = await eraseOwnOrganization({
        organizationId: session.organizationId,
        userId: session.userId,
        confirm: body.data.confirm,
        ip: clientIp(req.headers),
      });
      return Response.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof EraseError) return apiError(err.status, err.code, err.message);
      throw err;
    }
  },
  { permission: "data.erase" }
);
