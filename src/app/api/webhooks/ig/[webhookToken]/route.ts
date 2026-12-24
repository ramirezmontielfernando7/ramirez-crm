import { boundedText } from "@/lib/bounded-body";
import { after } from "next/server";
import { getEnv, isMockEnabled } from "@/lib/env";
import { checkMetaSignature, isValidWebhookToken } from "@/server/inbox/webhook";
import { processMetaInstagramPayload } from "@/server/instagram/ingest";
import {
  channelDisabledResponse,
  someOrgHasChannel,
} from "@/server/channels/enabled";
import { isValidZernioSignature, zernioSignatureFrom } from "@/server/zernio";
import { processZernioPayload, resolveZernioSecret } from "@/server/zernio/dispatch";
import { logger } from "@/lib/log";
import { acceptsWebhooks, beginTask } from "@/server/shutdown";

const log = logger("ig");

/**
 * 014 — Webhook público del canal de Instagram.
 *
 * Mismo patrón de dos capas que el de WhatsApp: el segmento [webhookToken]
 * debe coincidir (si no → 404 sin efectos), y encima la firma cuando la
 * fuente la provee. Acepta las dos fuentes por la misma URL porque sus
 * payloads son inconfundibles: Meta manda `object: "instagram"`, Zernio manda
 * un evento plano con `account`.
 */
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ webhookToken: string }> };

export async function GET(req: Request, { params }: Params) {
  if (!(await someOrgHasChannel("instagram"))) return channelDisabledResponse();
  const { webhookToken } = await params;
  const env = getEnv();
  if (!isValidWebhookToken(webhookToken, env.META_WEBHOOK_VERIFY_TOKEN)) {
    return new Response(null, { status: 404 });
  }

  // Handshake de Meta (Zernio no lo hace, pero responderlo no estorba).
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");

  if (mode === "subscribe" && token === env.META_WEBHOOK_VERIFY_TOKEN) {
    return new Response(challenge ?? "", { status: 200 });
  }
  return new Response(null, { status: 403 });
}

export async function POST(req: Request, { params }: Params) {
  if (!(await someOrgHasChannel("instagram"))) return channelDisabledResponse();
  const { webhookToken } = await params;
  const env = getEnv();
  if (!isValidWebhookToken(webhookToken, env.META_WEBHOOK_VERIFY_TOKEN)) {
    return new Response(null, { status: 404 });
  }
  // Operación 1: apagándose y sin tiempo para procesarlo → 503 y la fuente
  // lo reintenta (le llega al contenedor nuevo). Nunca un 200 sin procesar.
  if (!acceptsWebhooks()) {
    return new Response(null, { status: 503, headers: { "Retry-After": "5" } });
  }

  const rawBody = await boundedText(req, 8 * 1024 * 1024);
  if (typeof rawBody !== "string") return rawBody;

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    // Cuerpo ilegible: 200 igualmente para que la fuente no reintente en vano.
    return Response.json({ received: true });
  }

  const isMeta =
    typeof payload === "object" &&
    payload !== null &&
    (payload as { object?: string }).object === "instagram";

  if (isMeta) {
    // Meta firma cada entrega con el App Secret, igual que en WhatsApp. Sin
    // esta capa, quien conozca la URL secreta puede inyectar DMs falsos: el
    // agente los contestaria enviando un DM REAL desde la cuenta del cliente
    // al destinatario que el atacante elija.
    // Fase 3: OBLIGATORIA, igual que en WhatsApp. Sin META_APP_SECRET se
    // rechaza todo (antes la capa se apagaba); solo con los mocks fuera de
    // producción se aceptan eventos sin firma.
    const check = checkMetaSignature(rawBody, req.headers.get("x-hub-signature-256"), env.META_APP_SECRET, {
      allowUnsignedDev: isMockEnabled(),
    });
    if (!check.ok) {
      return new Response(null, { status: 401 });
    }
  } else {
    // Zernio: la firma se valida contra el secreto de ESTA cuenta, que hay que
    // resolver leyendo el cuerpo primero.
    const { secret } = await resolveZernioSecret(rawBody);
    if (!isValidZernioSignature(rawBody, zernioSignatureFrom(req.headers), secret)) {
      return new Response(null, { status: 401 });
    }
  }

  // Zernio corta a los 5 segundos y reintenta: se acusa recibo YA y se procesa
  // fuera de la ruta.
  // El apagado espera este procesamiento (se abre ANTES de agendarlo).
  const task = beginTask("webhook:ig");
  after(async () => {
    try {
      // Un evento de Zernio se reparte por plataforma: esa API entrega TODAS
      // las cuentas de la llave por un solo webhook, asi que esta URL tambien
      // puede traer mensajes de la pagina de Facebook.
      if (isMeta) {
        await processMetaInstagramPayload(payload);
      } else {
        await processZernioPayload(payload);
      }
    } catch (err) {
      log.error("error procesando payload", { err });
    } finally {
      task.end();
    }
  });

  return Response.json({ received: true });
}
