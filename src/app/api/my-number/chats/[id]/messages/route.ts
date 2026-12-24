import { boundedJson } from "@/lib/bounded-body";
import { z } from "zod";
import { apiError, withAuth } from "@/lib/api";
import { answer } from "@/server/mi-numero/http";
import { MESSAGE_PAGE, messageCursorFrom } from "@/server/mi-numero/message-page";
import { myChatMessages } from "@/server/mi-numero/chats";
import { miNumeroOff } from "@/server/mi-numero/numbers";
import { sendFromMyNumber } from "@/server/mi-numero/send";
import { numberSendError } from "@/server/mi-numero/send-http";
import { CHAT_TEXT_MAX, CHAT_TEXT_TOO_LONG } from "@/lib/message-length";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Mi número (046), PR 4 — Los mensajes de uno de MIS chats (abrirlo lo deja leído). */
export const GET = withAuth(async (session, req: Request, { params }: Params) => {
  const off = await miNumeroOff(session.organizationId);
  if (off) return off;
  const { id } = await params;
  return answer(async () => {
    // DF-15: por bloques; `more` = puede haber mensajes anteriores.
    const messages = await myChatMessages(session.organizationId, session.userId, id, messageCursorFrom(req.url));
    return Response.json({ messages, more: messages.length >= MESSAGE_PAGE });
  });
});

// Sale por el dispositivo del número: el límite es el de la app de WhatsApp.
const Body = z.object({ text: z.string().trim().min(1).max(CHAT_TEXT_MAX) });

/** Mi número (046), PR 5 — Contestar uno de MIS chats por mi número. */
export const POST = withAuth(async (session, req: Request, { params }: Params) => {
  const off = await miNumeroOff(session.organizationId);
  if (off) return off;
  const { id } = await params;
  const read = await boundedJson(req).catch(() => null);
  if (read && !read.ok) return read.response;
  const parsed = Body.safeParse(read?.data);
  if (!parsed.success) return apiError(422, "invalid", CHAT_TEXT_TOO_LONG);
  return answer(async () => {
    try {
      const r = await sendFromMyNumber(session.organizationId, session.userId, id, { text: parsed.data.text });
      return Response.json({ messageId: r.messageId, ...(r.queuedUntil ? { queuedUntil: r.queuedUntil.toISOString() } : {}) }, { status: 201 });
    } catch (err) {
      return numberSendError(err);
    }
  });
});
