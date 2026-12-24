import { boundedJson } from "@/lib/bounded-body";
import { apiError } from "@/lib/api";
import { splitFormToken } from "@/lib/forms";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { runWithOrganization } from "@/lib/request-context";
import { submitForm } from "@/server/forms/store";
import { orgHasFormularios } from "@/server/modules";
import { isOrgActive } from "@/server/platform-admin/org-status";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

/**
 * 053 — PÚBLICA (sin sesión): alguien llena el formulario de un negocio. La
 * clave es el token del link (lleva la organización y azar). Con freno por IP
 * y por formulario, y una casilla trampa (`website`) que solo llenan los
 * robots: a ellos se les responde «ok» sin guardar nada.
 */
export async function POST(req: Request, { params }: Params) {
  const { token } = await params;
  const parts = splitFormToken(token);
  if (!parts) return apiError(404, "not_found", "Este formulario no existe.");
  const ip = clientIp(req.headers);
  if (!checkRateLimit(`form:${ip}`, { windowMs: 10 * 60_000, max: 10 }).allowed || !checkRateLimit(`form-token:${token}`, { windowMs: 60 * 60_000, max: 120 }).allowed) {
    return apiError(429, "rate_limited", "Demasiados envíos. Intenta de nuevo en unos minutos.");
  }
  const { organizationId } = parts;
  if (!(await isOrgActive(organizationId)) || !(await orgHasFormularios(organizationId))) {
    return apiError(404, "not_found", "Este formulario no existe.");
  }
  let body: unknown;
  try {
    const read = await boundedJson(req);
    if (!read.ok) return read.response;
    body = read.data;
  } catch {
    return apiError(400, "bad_json", "No se pudo leer el envío.");
  }
  if (body && typeof body === "object" && typeof (body as Record<string, unknown>).website === "string" && (body as Record<string, string>).website !== "") {
    return Response.json({ ok: true, message: "¡Gracias!" });
  }
  const result = await runWithOrganization(organizationId, () => submitForm(organizationId, token, body));
  if (result.ok) return Response.json({ ok: true, message: result.message });
  if (result.code === "invalid") return Response.json({ error: { code: "invalid", message: "Revisa los datos marcados.", fields: result.errors } }, { status: 422 });
  return apiError(404, "not_found", "Este formulario no está disponible.");
}
