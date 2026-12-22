import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { EraseError, eraseOwnOrganization } from "@/server/platform-admin/self-erase";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const schema = z.object({
  confirm: z.string().max(40),
  password: z.string().min(1, "Escribe tu contraseña actual.").max(128),
}).strict();

/** Irreversible. El propietario debe confirmar frase y contraseña en la misma solicitud.
 * Si quedan archivos pendientes, el servidor indica aceptación con HTTP 202. */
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
        password: body.data.password,
        ip: clientIp(req.headers),
      });
      return Response.json({ ok: true, ...result }, {
        status: result.cleanupPending ? 202 : 200,
        headers: { "Cache-Control": "no-store" },
      });
    } catch (err) {
      if (err instanceof EraseError) return apiError(err.status, err.code, err.message);
      throw err;
    }
  },
  { permission: "data.erase" }
);
