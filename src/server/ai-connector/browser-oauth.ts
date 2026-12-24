import { boundedText } from "@/lib/bounded-body";

/**
 * Solo para endpoints públicos que no autentican con cookies. La política
 * predeterminada permite clientes web sin credenciales de navegador.
 * OAUTH_BROWSER_ORIGINS restringe el acceso a una lista de orígenes exactos.
 */
function allowed(req: Request) {
  const origin = req.headers.get("origin");
  if (origin === null) return true;
  try {
    const url = new URL(origin);
    if (url.origin !== origin || !["http:", "https:"].includes(url.protocol)) return false;
    const list = process.env.OAUTH_BROWSER_ORIGINS?.trim();
    return !list || origin === process.env.APP_BASE_URL || list.split(",").some(s => s.trim() === origin);
  } catch {
    return false;
  }
}

function denied() {
  return Response.json({ error: "invalid_request" }, { status: 403, headers: { Vary: "Origin" } });
}

function cors(res: Response, req: Request) {
  res.headers.set("Cache-Control", "no-store");
  res.headers.append("Vary", "Origin");
  const origin = req.headers.get("origin");
  if (origin) res.headers.set("Access-Control-Allow-Origin", origin);
  return res;
}

export async function preflight(req: Request) {
  if (!allowed(req)) return denied();
  return cors(new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type, authorization",
    },
  }), req);
}

export function browserOAuth(handler: (req: Request) => Promise<Response>) {
  return async (req: Request) => {
    if (!allowed(req)) return denied();
    return cors(await handler(req), req);
  };
}

export async function oauthText(req: Request) {
  const body = await boundedText(req, 128 * 1024);
  if (typeof body === "string") return body;
  return Response.json({ error: "invalid_request", error_description: "Solicitud demasiado grande" }, { status: 413 });
}
