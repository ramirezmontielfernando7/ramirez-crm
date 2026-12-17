import { apiError } from "@/lib/api";
import { splitLinkToken } from "@/lib/payments";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { runWithOrganization } from "@/lib/request-context";
import { orgHasPagos } from "@/server/modules";
import { isOrgActive } from "@/server/platform-admin/org-status";
import { PaymentsError, startCheckout } from "@/server/payments/store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

/**
 * 051 — PÚBLICA (sin sesión): quien recibió el link toca «Pagar» y se le crea
 * el cobro en Stripe. La clave es el token del link (lleva la organización y
 * 30 caracteres al azar); lo que sale es solo la dirección de Stripe. Con
 * freno por IP para que nadie llene la cuenta de Stripe del negocio de cobros
 * vacíos.
 */
export async function POST(req: Request, { params }: Params) {
  const { token } = await params;
  const parts = splitLinkToken(token);
  if (!parts) return apiError(404, "not_found", "Este link no existe.");
  const limit = checkRateLimit(`pay:${clientIp(req.headers)}`, { windowMs: 10 * 60 * 1000, max: 20 });
  if (!limit.allowed) return apiError(429, "rate_limited", "Demasiados intentos. Espera unos minutos.");
  const { organizationId } = parts;
  if (!(await isOrgActive(organizationId)) || !(await orgHasPagos(organizationId))) {
    return apiError(404, "not_found", "Este link no existe.");
  }
  const attempt = req.headers.get("x-payment-attempt");
  if (attempt && !/^[a-f0-9-]{36}$/.test(attempt)) return apiError(400, "invalid", "Intento inválido");
  try {
    const result = await runWithOrganization(organizationId, () =>
      startCheckout(organizationId, token, attempt ?? undefined),
    );
    return Response.json(result);
  } catch (err) {
    if (err instanceof PaymentsError) {
      const status = err.code === "link_not_found" ? 404 : err.code === "stripe_failed" ? 502 : 409;
      return apiError(status, err.code, err.message);
    }
    throw err;
  }
}
