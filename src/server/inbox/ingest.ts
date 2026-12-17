import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { companyChat, scoped } from "@/lib/db/tenant";
import { newId } from "@/lib/db/ids";
import { normalizeMx } from "@/lib/meta/client";
import { publish } from "@/server/events/bus";
import { logActivitySafe } from "@/server/activity/log";
import { resolveWhatsAppNumber } from "@/server/credentials/resolve";
import { latest } from "@/lib/db/latest";
import { recordUnrouted, unroutedReasonFor } from "@/server/webhooks/unrouted";
import { ensureAssetAvailable } from "@/server/whatsapp/media";
import { transcribeInBackground, transcriptOf } from "@/server/media-understanding";
import type { Channel } from "@/lib/channels";
import type {
  WebhookMediaPayload,
  WebhookMessage,
  WebhookValue,
} from "@/server/inbox/webhook";
import {
  getOrCreateContactByIdentity,
  resolveIdentity,
  type ResolvedIdentity,
} from "@/server/inbox/identity";
import { applyStatusUpdate } from "@/server/inbox/status";
import { handleStopKeyword } from "@/server/inbox/opt-out";
import { maybeSendAutoReply } from "@/server/auto-replies/run";
import {
  anuncioDeWhatsapp,
  type AnuncioDeOrigen,
} from "@/server/attribution/referral";
import { registrarAnuncioDeOrigen } from "@/server/attribution/store";
import { createLeadForContact, onLeadActivity } from "@/server/inbox/lead-activity";
import { maybeRunAgentTurn } from "@/server/ai/trigger";
import { autoReturnOnInbound } from "@/server/direct-connection/mode";
import { announceHandoff } from "@/server/inbox/handoff-notice";
import { joinDirectEcho } from "@/server/direct-connection/echo";
import { logger } from "@/lib/log";
import { runWithOrganization } from "@/lib/request-context";

import { ingestCustomerReaction } from "./message-annotations";

const log = logger("webhook");

/** Tipos de contenido soportados; el resto se ignora sin error. */
const SUPPORTED_TYPES = new Set([
  "text",
  "image",
  "audio",
  "video",
  "document",
  "sticker",
  "location",
  "contacts",
]);

/** Tipos con archivo binario en Graph (008). */
const BINARY_MEDIA_TYPES = new Set([
  "image",
  "video",
  "audio",
  "document",
  "sticker",
] as const);

type MediaInput = {
  kind: (typeof schema.mediaAsset.$inferSelect)["kind"];
  waMediaId: string | null;
  mimeType: string | null;
  fileName: string | null;
  caption: string | null;
  payload: unknown;
  fetchStatus: "available" | "pending";
};

/**
 * 008 — Extrae el adjunto de un mensaje del webhook (entrante o echo).
 * Tolerante: payload incompleto → null (el mensaje se conserva sin adjunto).
 */
export function mediaInputFrom(msg: WebhookMessage): MediaInput | null {
  if (msg.type === "location" && msg.location) {
    const { latitude, longitude } = msg.location;
    if (typeof latitude !== "number" || typeof longitude !== "number") {
      return null;
    }
    return {
      kind: "location",
      waMediaId: null,
      mimeType: null,
      fileName: null,
      caption: null,
      payload: msg.location,
      fetchStatus: "available",
    };
  }
  if (msg.type === "contacts" && Array.isArray(msg.contacts) && msg.contacts.length) {
    return {
      kind: "contacts",
      waMediaId: null,
      mimeType: null,
      fileName: null,
      caption: null,
      payload: msg.contacts,
      fetchStatus: "available",
    };
  }
  if ((BINARY_MEDIA_TYPES as Set<string>).has(msg.type)) {
    const media = msg[msg.type as "image" | "video" | "audio" | "document" | "sticker"] as
      | WebhookMediaPayload
      | undefined;
    if (!media?.id) return null;
    return {
      kind: msg.type as MediaInput["kind"],
      waMediaId: media.id,
      mimeType: media.mime_type ?? null,
      fileName: media.filename ?? null,
      caption: media.caption ?? null,
      payload: null,
      fetchStatus: "pending",
    };
  }
  return null;
}

function insertMedia(db: Pick<ReturnType<typeof getDb>, "insert">, organizationId: string, media: MediaInput) {
  return db
    .insert(schema.mediaAsset)
    .values({
      id: newId("mediaAsset"),
      organizationId,
      kind: media.kind,
      waMediaId: media.waMediaId,
      mimeType: media.mimeType,
      fileName: media.fileName,
      caption: media.caption,
      payload: media.payload ?? null,
      fetchStatus: media.fetchStatus,
    })
    .returning();
}

/** Un archivo diferido completa el mensaje original sin abrir ventana, crear leads ni activar IA. */
export async function completeHistoryMedia(organizationId: string, waMessageId: string, media: MediaInput) {
  if (!media.waMediaId) return;
  const m = schema.message;
  const result = await getDb().transaction(async (tx) => {
    const [row] = await tx.update(m)
      .set({ type: media.kind, ...(media.caption ? { text: media.caption } : {}) })
      .where(scoped(m.organizationId, organizationId, eq(m.waMessageId, waMessageId),
        eq(m.type, "media_placeholder"), isNull(m.mediaAssetId)))
      .returning({ id: m.id, conversationId: m.conversationId });
    if (!row) return;
    const [asset] = await insertMedia(tx, organizationId, media);
    if (!asset) throw new Error("No se pudo guardar el adjunto del historial");
    await tx.update(m).set({ mediaAssetId: asset.id })
      .where(scoped(m.organizationId, organizationId, eq(m.id, row.id)));
    return { ...row, assetId: asset.id };
  });
  if (!result) return;
  publish(organizationId, { type: "message.updated", data: { conversationId: result.conversationId, messageId: result.id } });
  void ensureAssetAvailable(organizationId, result.assetId)
    .then((ready) => { if (ready) transcribeInBackground(organizationId, ready); })
    .catch(() => log.warn("adjunto histórico pendiente de descarga", { org: organizationId, adjunto: result.assetId }));
}

/**
 * Crea el media_asset de un mensaje recién insertado y dispara la descarga en
 * segundo plano si hay binario. Jamás lanza hacia el webhook (FR-013).
 */
export async function attachMediaAsset(
  organizationId: string,
  messageId: string,
  media: MediaInput
): Promise<typeof schema.mediaAsset.$inferSelect | null> {
  try {
    const db = getDb();
    const inserted = await insertMedia(db, organizationId, media);
    const asset = inserted[0];
    if (!asset) return null;
    await db
      .update(schema.message)
      .set({ mediaAssetId: asset.id })
      .where(eq(schema.message.id, messageId));
    if (asset.fetchStatus === "pending") {
      // Descarga in-process, sin bloquear la ingesta; on-demand reintenta.
      void ensureAssetAvailable(organizationId, asset.id)
        // Notas de voz: el texto, en cuanto el audio está en disco.
        .then((ready) => { if (ready) transcribeInBackground(organizationId, ready); })
        .catch((err: unknown) =>
          log.warn("la descarga del adjunto falló; se reintenta al abrirlo", { org: organizationId, adjunto: asset.id, err })
        );
    }
    return asset;
  } catch (err) {
    log.warn("no se pudo registrar el adjunto", { mensaje: messageId, err });
    return null;
  }
}

/**
 * Alta/resolución de contacto por teléfono (alta manual / seeds). La ingesta
 * del webhook usa `getOrCreateContactByIdentity` (003) — este helper deriva la
 * identidad del teléfono normalizado y delega ahí.
 */
export async function getOrCreateContact(
  organizationId: string,
  phone: string,
  name?: string | null
) {
  const normalized = normalizeMx(phone);
  return getOrCreateContactByIdentity(organizationId, {
    identity: normalized,
    phone: normalized,
    waUserId: null,
    profileName: name ?? null,
  });
}

export async function getOrCreateConversation(
  organizationId: string,
  contactId: string,
  opts?: { channel?: Channel; threadRef?: string | null }
) {
  const db = getDb();
  const inserted = await db
    .insert(schema.conversation)
    .values({
      id: newId("conversation"),
      organizationId,
      contactId,
      channel: opts?.channel ?? "whatsapp",
      channelThreadRef: opts?.threadRef ?? null,
    })
    .onConflictDoNothing()
    .returning();
  if (inserted[0]) return inserted[0];

  const rows = await db
    .select()
    .from(schema.conversation)
    .where(
      scoped(schema.conversation.organizationId, organizationId,
        eq(schema.conversation.contactId, contactId),
        companyChat()
      )
    )
    .limit(1);
  const existing = rows[0];
  if (!existing) throw new Error("conversación no encontrada tras upsert");
  // 014: el hilo de la plataforma puede aparecer despues (o cambiar); se
  // guarda en cuanto se conoce para poder responder.
  if (opts?.threadRef && existing.channelThreadRef !== opts.threadRef) {
    await db
      .update(schema.conversation)
      .set({ channelThreadRef: opts.threadRef, updatedAt: new Date() })
      .where(eq(schema.conversation.id, existing.id));
    existing.channelThreadRef = opts.threadRef;
  }
  return existing;
}

/**
 * Procesa el `value` de un cambio `messages` del webhook: mensajes entrantes
 * (idempotentes por wa_message_id) y actualizaciones de estado.
 */
export async function processMessagesValue(value: WebhookValue): Promise<void> {
  const phoneNumberId = value.metadata?.phone_number_id;
  if (!phoneNumberId) return;

  const credentials = await resolveWhatsAppNumber(phoneNumberId);
  if (!credentials) {
    // Caso típico: webhook/override configurado ANTES de guardar la conexión
    // en el wizard — el evento llega pero no hay a qué organización enrutarlo.
    // Fase 3: no se descarta; se guarda cifrado 7 días (sin contenido al log).
    await recordUnrouted({ source: "whatsapp", routeKind: "phone_number_id", routeKey: phoneNumberId, field: "messages", payload: value });
    return;
  }
  if (credentials.orgStatus !== "active") {
    // Fase 3, PR 2: la organización está suspendida o dada de baja.
    await recordUnrouted({ source: "whatsapp", routeKind: "phone_number_id", routeKey: phoneNumberId, field: "messages", payload: value, reason: unroutedReasonFor(credentials.orgStatus) });
    return;
  }

  const organizationId = credentials.organizationId;

  // H27: todo lo que se registre de aquí en adelante es de ESTA organización.
  // DF-03: un elemento que falla no frena a los siguientes del lote; al
  // final se lanza para que la bandeja durable reintente (lo ya registrado se
  // deduplica).
  let failures = 0;
  await runWithOrganization(organizationId, async () => {
    for (const status of value.statuses ?? []) {
      try {
        await applyStatusUpdate(organizationId, status);
      } catch (err) {
        failures++;
        log.error("no se pudo aplicar un estado de mensaje", { org: organizationId, mensaje: status.id, err });
      }
    }

    for (const msg of value.messages ?? []) {
      // Campañas v2: el toque en un botón de respuesta rápida de una
      // plantilla es una respuesta del cliente; entra como texto (así lo ve
      // también en su WhatsApp) y cuenta para la baja por palabra clave.
      const button = msg.type === "button" ? (msg.button?.text ?? msg.button?.payload ?? "").trim() : null;
      if (!button && msg.type !== "reaction" && !SUPPORTED_TYPES.has(msg.type)) continue;
      const resolved = resolveIdentity(msg, value.contacts);
      if (!resolved) {
        // Mensaje sin NINGUNA identidad utilizable (ni teléfono ni BSUID):
        // registrar y descartar — jamás reventar el webhook (003).
        log.warn("mensaje sin identidad utilizable (sin from ni from_user_id): descartado", { org: organizationId, mensaje: msg.id });
        continue;
      }
      try {
        if (msg.type === "reaction") {
          if (msg.reaction) await ingestCustomerReaction({
            organizationId, waPhoneNumberId: phoneNumberId, identity: resolved,
            eventId: msg.id, target: msg.reaction.message_id,
            emoji: msg.reaction.emoji, timestamp: msg.timestamp,
          });
          continue;
        }
        await ingestInboundMessage({
          organizationId,
          identity: resolved,
          waMessageId: msg.id,
          replyToWaMessageId: typeof msg.context?.id === "string" && msg.context.id.length <= 512 ? msg.context.id || null : null,
          type: button ? "text" : msg.type,
          text: button || (msg.text?.body ?? null),
          timestamp: msg.timestamp,
          media: mediaInputFrom(msg),
          // 018: normalizado aquí, en el adaptador del canal; la ingesta no sabe
          // de qué forma lo mandó Meta.
          anuncio: anuncioDeWhatsapp(msg.referral),
          waPhoneNumberId: phoneNumberId,
        });
      } catch (err) {
        failures++;
        log.error("no se pudo registrar un mensaje entrante", { org: organizationId, mensaje: msg.id, err });
      }
    }
  });
  if (failures > 0) throw new Error(`${failures} elemento(s) del webhook no se registraron`);
}

/**
 * 008 — Echoes de coexistence (`smb_message_echoes`): mensajes que el dueño
 * envió A MANO desde la app de WhatsApp Business del teléfono. Se registran
 * como salientes `origin='manual'` y pausan la IA (decisión del dueño
 * 2026-08-04). JAMÁS tocan la ventana de 24 h ni disparan al agente.
 */
export async function processEchoesValue(value: WebhookValue): Promise<void> {
  const phoneNumberId = value.metadata?.phone_number_id;
  if (!phoneNumberId) return;

  const credentials = await resolveWhatsAppNumber(phoneNumberId);
  if (!credentials) {
    await recordUnrouted({ source: "whatsapp", routeKind: "phone_number_id", routeKey: phoneNumberId, field: "smb_message_echoes", payload: value });
    return;
  }
  if (credentials.orgStatus !== "active") {
    await recordUnrouted({ source: "whatsapp", routeKind: "phone_number_id", routeKey: phoneNumberId, field: "smb_message_echoes", payload: value, reason: unroutedReasonFor(credentials.orgStatus) });
    return;
  }

  // Meta documenta `message_echoes`; parser tolerante a `messages` (R1).
  const echoes = value.message_echoes ?? value.messages ?? [];
  // PR 3: de aquí en adelante, cada consulta fija `app.org_id`.
  await runWithOrganization(credentials.organizationId, () => ingestEchoes(credentials.organizationId, echoes, phoneNumberId));
}

async function ingestEchoes(organizationId: string, echoes: WebhookMessage[], waPhoneNumberId: string): Promise<void> {
  const credentials = { organizationId };
  let failures = 0;
  for (const echo of echoes) {
    if (!SUPPORTED_TYPES.has(echo.type)) continue;
    if (!echo.to) {
      log.warn("echo sin destinatario: descartado", { org: credentials.organizationId, mensaje: echo.id });
      continue;
    }
    try {
      await ingestManualEcho(credentials.organizationId, echo, { waPhoneNumberId });
    } catch (err) {
      // Un echo malformado no frena a los demás (edge case del spec); DF-03:
      // al final se lanza para que la bandeja durable lo reintente.
      failures++;
      log.error("error procesando echo", { org: credentials.organizationId, mensaje: echo.id, err });
    }
  }
  if (failures > 0) throw new Error(`${failures} echo(s) no se registraron`);
}

/**
 * Conexión directa (PR 6) — Lo que el negocio mandó desde el celular (o desde
 * Dashfort) y el DISPOSITIVO reporta en una empresa sin Meta: el mismo trato
 * que un echo de coexistence. `directId` es su `key.id`: si es un envío de
 * Dashfort, se une a esa fila y no se registra otra vez.
 */
export async function ingestDeviceEcho(organizationId: string, echo: WebhookMessage, directId: string): Promise<void> {
  await runWithOrganization(organizationId, () => ingestManualEcho(organizationId, echo, { directId, transport: "directa" }));
}

async function ingestManualEcho(
  organizationId: string,
  echo: WebhookMessage,
  opts: { directId?: string; transport?: "directa"; waPhoneNumberId?: string } = {}
): Promise<void> {
  const db = getDb();
  const identity = normalizeMx(echo.to!);

  const { contact } = await getOrCreateContactByIdentity(organizationId, {
    identity,
    phone: identity,
    waUserId: null,
    profileName: null,
  });
  const conversation = await getOrCreateConversation(organizationId, contact.id);

  const waTimestamp = toDate(echo.timestamp);

  // Conexión directa (PR 4): el eco de lo que una persona mandó por el
  // dispositivo vinculado se une a ese envío (sin otra burbuja, sin lead ni
  // pausa de la IA). Sin el complemento no hace nada.
  const join = await joinDirectEcho({
    organizationId,
    conversationId: conversation.id,
    waMessageId: echo.id,
    type: echo.type,
    text: echo.text?.body ?? null,
    at: waTimestamp,
    directId: opts.directId ?? null,
  });
  if (join.joined) return;

  // Idempotencia dura: los mensajes ya registrados (o echoes repetidos) no
  // duplican efectos — mismo wa_message_id → sin inserción ni handoff extra.
  const inserted = await db
    .insert(schema.message)
    .values({
      id: newId("message"),
      organizationId,
      conversationId: conversation.id,
      waMessageId: echo.id,
      direction: "out",
      type: echo.type,
      text: echo.text?.body ?? null,
      status: "sent",
      origin: "manual",
      waTimestamp,
      // PR 4: el ID del dispositivo, para sus palomitas de entrega.
      altMessageId: join.directId ?? opts.directId ?? null,
      transport: opts.transport ?? null,
    })
    .onConflictDoNothing({ target: [schema.message.waMessageId] })
    .returning();
  const message = inserted[0];
  const mediaInput = mediaInputFrom(echo);
  if (!message) {
    if (mediaInput && opts.waPhoneNumberId) await completeHistoryMedia(organizationId, echo.id, mediaInput);
    return;
  }
  const asset = mediaInput
    ? await attachMediaAsset(organizationId, message.id, mediaInput)
    : null;

  // Un chat que nace de un echo (el dueño escribió primero desde el teléfono)
  // también es un lead: sin esto llegaba sin etapa. Misma regla que el
  // entrante (primera etapa abierta) y no toca el lead que ya exista. Si el
  // pipeline no tiene etapas abiertas devuelve null: jamás tumba la ingesta.
  await createLeadForContact({
    organizationId,
    contactId: contact.id,
    at: waTimestamp,
    conversationId: conversation.id,
    source: "sistema",
  });

  // Solo lastMessageAt: un mensaje del negocio NUNCA abre la ventana de 24 h.
  await db
    .update(schema.conversation)
    .set({
      lastMessageAt: latest(schema.conversation.lastMessageAt, waTimestamp),
      // 0080: un chat que nace de un echo responde por el número que lo mandó.
      ...(opts.waPhoneNumberId
        ? { waPhoneNumberId: sql`coalesce(${schema.conversation.waPhoneNumberId}, ${opts.waPhoneNumberId})` }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(schema.conversation.id, conversation.id));

  // Pausa automática de la IA, idempotente y atómica (solo si no hay handoff).
  const paused = await db
    .update(schema.conversation)
    .set({
      aiEnabled: false,
      handoffAt: new Date(),
      handoffReason: "manual_reply",
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.conversation.id, conversation.id),
        sql`${schema.conversation.handoffAt} is null`
      )
    )
    .returning();
  if (paused[0]) {
    // 022: queda en la línea de tiempo del chat.
    await logActivitySafe({
      organizationId,
      contactId: paused[0].contactId,
      kind: "ai_handoff",
      source: "sistema",
      detail: { reason: "manual_reply" },
    });
    log.info("respuesta manual del dueño: IA pausada (manual_reply)", { org: conversation.organizationId, conversacion: conversation.id });
    // 026: el aviso de handoff (asignado + quien ve todo; no participantes).
    await announceHandoff(organizationId, conversation.id, "manual_reply");
  }

  publish(organizationId, {
    type: "message.new",
    data: {
      conversationId: conversation.id,
      message: serializeMessage(message, asset),
    },
  });
  publish(organizationId, {
    type: "conversation.updated",
    data: { conversation: { id: conversation.id } },
  });
}

/**
 * Punto de entrada común de los tres canales. PR 3: corre a nombre de la
 * organización ya enrutada (cada consulta fija `app.org_id`, cada log lleva
 * `org=`), la haya abierto o no quien llama.
 */
export async function ingestInboundMessage(
  input: Parameters<typeof ingestInboundMessageInOrg>[0]
): Promise<void> {
  return runWithOrganization(input.organizationId, () => ingestInboundMessageInOrg(input));
}

async function ingestInboundMessageInOrg(input: {
  organizationId: string;
  identity: ResolvedIdentity;
  waMessageId: string;
  replyToWaMessageId?: string | null;
  type: string;
  text: string | null;
  timestamp: string;
  media?: MediaInput | null;
  /** 014: hilo en la plataforma de origen (Zernio); null en WhatsApp. */
  threadRef?: string | null;
  /** 016/018: el anuncio que abrió la conversación, ya normalizado por el canal. */
  anuncio?: AnuncioDeOrigen | null;
  /** Conexión directa (PR 6): entró por el dispositivo vinculado (empresa sin Meta). */
  device?: { keyId: string; lid: string | null } | null;
  /** 0080: número oficial de la empresa por el que escribió el contacto (WhatsApp). */
  waPhoneNumberId?: string | null;
}): Promise<void> {
  const db = getDb();
  const { organizationId } = input;

  const { contact } = await getOrCreateContactByIdentity(
    organizationId,
    input.identity
  );
  const conversation = await getOrCreateConversation(
    organizationId,
    contact.id,
    { channel: contact.channel, threadRef: input.threadRef ?? null }
  );

  // 016/018 — Si el mensaje viene de un anuncio, capturar su origen ANTES del
  // dedup de mensaje: es idempotente por sí mismo (el primer anuncio gana) y
  // así un reintento de Meta que llegue con el referral no lo pierde por
  // haberse cortado antes en el dedup. Siempre, desde 018: la bandeja dice de
  // qué anuncio llegó cada quien; sin la bandera ATRIBUCION se guarda sin el
  // identificador de clic (lo decide `registrarAnuncioDeOrigen`). Si falla,
  // el mensaje del cliente entra igual: el anuncio es contexto, el mensaje es
  // lo que importa.
  if (input.anuncio) {
    try {
      await registrarAnuncioDeOrigen({
        organizationId,
        contactId: contact.id,
        conversationId: conversation.id,
        anuncio: input.anuncio,
      });
    } catch (err) {
      log.warn("no se registró el anuncio de origen", { org: conversation.organizationId, conversacion: conversation.id, err });
    }
  }

  const waTimestamp = toDate(input.timestamp);

  // Idempotencia dura: mismo wa_message_id → sin efectos adicionales.
  // DF-03: el mensaje y el chat (no leídos, fecha) en UNA transacción. Si la
  // segunda parte falla, la primera no queda: el reintento de la bandeja
  // durable encuentra el mensaje sin registrar y completa todo (antes el
  // dedup lo daba por hecho y el chat quedaba sin actualizar).
  const message = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(schema.message)
      .values({
        id: newId("message"),
        organizationId,
        conversationId: conversation.id,
        waMessageId: input.waMessageId,
        replyToWaMessageId: input.replyToWaMessageId ?? null,
        direction: "in",
        type: input.type,
        text: input.text,
        status: "delivered",
        waTimestamp,
        ...(input.device ? { transport: "directa" as const, altMessageId: input.device.keyId } : {}),
      })
      .onConflictDoNothing({ target: [schema.message.waMessageId] })
      .returning();
    const row = inserted[0];
    if (!row) return null; // duplicado

    await tx
      .update(schema.conversation)
      .set({
        // DF-18: solo avanzan (un mensaje retrasado no las hace retroceder).
        lastInboundAt: latest(schema.conversation.lastInboundAt, waTimestamp),
        lastMessageAt: latest(schema.conversation.lastMessageAt, waTimestamp),
        unreadCount: sql`${schema.conversation.unreadCount} + 1`,
        // 034: un mensaje entrante saca el chat del archivo.
        archivedAt: null,
        // 0080: las respuestas salen por el número por el que escribió.
        ...(input.waPhoneNumberId ? { waPhoneNumberId: input.waPhoneNumberId } : {}),
        // 041: y de la pestaña «Campañas»: pasa a la principal con «Respondió
        // a campaña X». Una sola sentencia (Postgres lee los valores de antes).
        campaignRepliedId: sql`coalesce(${schema.conversation.campaignPendingId}, ${schema.conversation.campaignRepliedId})`,
        campaignPendingId: null,
        updatedAt: new Date(),
      })
      .where(eq(schema.conversation.id, conversation.id));
    return row;
  });
  if (!message) {
    if (input.media && input.waPhoneNumberId) await completeHistoryMedia(organizationId, input.waMessageId, input.media);
    return;
  }

  // PR 6: el ID privado (`@lid`) del contacto, para reconocerlo si un día
  // llega sin teléfono. Nunca tumba la entrada (único por organización).
  if (input.device?.lid && !contact.waLid) {
    await db
      .update(schema.contact)
      .set({ waLid: input.device.lid })
      .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contact.id)))
      .catch((err: unknown) => log.warn("no se guardó el ID privado del contacto", { org: organizationId, err }));
  }

  const asset = input.media
    ? await attachMediaAsset(organizationId, message.id, input.media)
    : null;

  await onLeadActivity(organizationId, contact.id, waTimestamp, conversation.id);

  // Conexión directa (PR 5): el contacto escribió, el chat vuelve a Oficial.
  await autoReturnOnInbound(organizationId, conversation);

  publish(organizationId, {
    type: "message.new",
    data: {
      conversationId: conversation.id,
      message: serializeMessage(message, asset),
    },
  });
  publish(organizationId, {
    type: "conversation.updated",
    data: { conversation: { id: conversation.id } },
  });

  // Campañas v2: baja por palabra clave (STOP/BAJA). Si falla, el mensaje
  // ya entró: se registra y sigue el flujo normal.
  let isStop = false;
  try {
    isStop = await handleStopKeyword({ organizationId, contact, conversation, text: input.text });
  } catch (err) {
    log.error("no se pudo procesar la palabra de baja", { org: organizationId, err });
  }
  if (isStop) return;

  // 049: bienvenida / fuera de horario, sin IA. Nunca tumba la entrada.
  try {
    await maybeSendAutoReply({ organizationId, contact, conversation });
  } catch (err) {
    log.error("no se pudo procesar el mensaje automático", { org: organizationId, err });
  }

  await maybeRunAgentTurn(conversation.id);
}

function toDate(timestamp: string): Date {
  const n = Number(timestamp);
  if (Number.isFinite(n) && n > 0) return new Date(n * 1000);
  return new Date();
}

export function serializeMessage(
  m: typeof schema.message.$inferSelect,
  media: typeof schema.mediaAsset.$inferSelect | null = null
) {
  return {
    id: m.id,
    conversationId: m.conversationId,
    direction: m.direction,
    ...(m.replyToWaMessageId ? { hasQuote: true } : {}),
    groupSender: m.groupSender,
    groupSenderId: m.groupSenderId,
    type: m.type,
    text: m.text,
    status: m.status,
    /** Motivo del fallo, ya traducido a algo accionable (`describeSendError`). */
    error: m.error,
    aiGenerated: m.aiGenerated,
    origin: m.origin,
    /** 047 — lo mandó la IA conectada de una persona (solo lo ve el equipo). */
    viaAiConnector: m.aiConnectionId !== null,
    /** «Joe»; null con `viaAiConnector` = «Asistente». */
    aiSenderName: m.aiConnectionId !== null ? m.aiSenderName : null,
    autoKind: m.autoKind === "welcome" || m.autoKind === "away" ? m.autoKind : null,
    media: media
      ? {
          assetId: media.id,
          kind: media.kind,
          mimeType: media.mimeType,
          fileName: media.fileName,
          fileSize: media.fileSize,
          caption: media.caption,
          fetchStatus: media.fetchStatus,
          payload: media.kind === "audio" ? null : media.payload,
          ...(media.kind === "audio" ? { transcript: transcriptOf(media) } : {}),
        }
      : null,
    createdAt: (m.waTimestamp ?? m.createdAt).toISOString(),
  };
}
