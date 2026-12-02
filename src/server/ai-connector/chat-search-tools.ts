import { z } from "zod";
import { CLIENT_CONTENT_NOTICE } from "@/lib/ai-connector";
import { MAX_QUERY_LENGTH } from "@/lib/inbox-list";
import { snippet, SEARCH_MAX_RESULTS } from "@/lib/chat-search";
import type { ToolSpec } from "@/server/ai-connector/tools";
import { searchChats } from "@/server/chat-search/search";
import { getConversation } from "@/server/inbox/queries";

/**
 * 052 — «Buscar en los chats por lo que dicen» (por significado). Complementa
 * a `list_chats` (que busca solo por nombre o teléfono). Solo ve los chats que
 * la persona puede ver; nunca los de «Mi número» ni los de prueba.
 */

const args = z.object({
  query: z.string().trim().min(2).max(MAX_QUERY_LENGTH),
  limit: z.number().int().min(1).max(SEARCH_MAX_RESULTS).default(5),
});

const searchChatsTool: ToolSpec<z.infer<typeof args>> = {
  name: "search_chats",
  title: "Buscar en los chats por lo que dicen",
  description:
    "Busca en el CONTENIDO de los chats de la Bandeja (mensajes de clientes y del equipo, y la transcripción de las notas de voz) por significado, " +
    "no solo por palabras exactas: «quién pidió factura» encuentra «necesito mi comprobante fiscal». " +
    "Devuelve fragmentos con su conversation_id (úsalo con read_chat para ver el chat completo). Solo los chats que la persona puede ver. " +
    "mode=text_only avisa que hoy buscó solo por palabras (el servicio de significado no estaba disponible). Para buscar por nombre o teléfono usa list_chats.",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", maxLength: MAX_QUERY_LENGTH, description: "Qué se busca, en palabras normales" },
      limit: { type: "integer", minimum: 1, maximum: SEARCH_MAX_RESULTS, default: 5 },
    },
    required: ["query"],
    additionalProperties: false,
  },
  parse: args,
  scope: "read",
  run: async ({ session }, a) => {
    const result = await searchChats(session.access, a.query, a.limit);
    const results = [];
    for (const h of result.hits) {
      const found = await getConversation(session.access, h.conversationId);
      if (!found) continue;
      results.push({
        conversation_id: h.conversationId,
        contact: { id: found.contact.id, name: found.contact.name },
        from: h.firstAt.toISOString(),
        to: h.lastAt.toISOString(),
        excerpt: snippet(h.content),
      });
    }
    return {
      data: { notice: CLIENT_CONTENT_NOTICE, mode: result.mode, results },
      summary: `buscó en los chats (${results.length} resultado(s))`,
    };
  },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- cada herramienta valida sus propios argumentos
export const CHAT_SEARCH_TOOLS: readonly ToolSpec<any>[] = [searchChatsTool];
