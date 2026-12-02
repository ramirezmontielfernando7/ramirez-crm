/**
 * 052 — Reglas puras de la búsqueda por significado en chats: cómo se arman
 * las ventanas de mensajes que se indexan y cómo se muestran los resultados.
 * Sin base de datos ni red (`tests/unit/chat-search.test.ts`).
 */

/** Mensajes seguidos por ventana. */
export const WINDOW_MESSAGES = 12;
/** Máximo de caracteres por ventana (la tabla permite 4 000; los modelos e5 cortan en ~512 tokens). */
export const WINDOW_MAX_CHARS = 1800;
/** Cada mensaje se recorta a esto dentro de la ventana. */
export const MESSAGE_MAX_CHARS = 600;
/** Un mensaje más nuevo que esto aún no se indexa: da tiempo a que llegue la transcripción de una nota de voz. */
export const INDEX_DELAY_MS = 10 * 60 * 1000;
/** Resultados máximos que devuelve la búsqueda. */
export const SEARCH_MAX_RESULTS = 10;
/** Fragmento que se enseña de cada resultado. */
export const SNIPPET_MAX_CHARS = 500;

export type IndexMessage = {
  createdAt: Date;
  direction: "in" | "out";
  /** Texto del mensaje (o `null` si solo trae un adjunto). */
  text: string | null;
  /** Transcripción de la nota de voz, si la hay. */
  transcript: string | null;
};

export type ChatWindow = {
  content: string;
  messageCount: number;
  firstAt: Date;
  lastAt: Date;
};

/** La línea de un mensaje dentro de una ventana; `null` si no trae nada que buscar. */
export function messageLine(m: IndexMessage): string | null {
  const body = (m.text?.trim() || (m.transcript?.trim() ? `(nota de voz) ${m.transcript.trim()}` : "")).replace(/\s+/g, " ");
  if (!body) return null;
  const who = m.direction === "in" ? "Cliente" : "Equipo";
  const clipped = body.length > MESSAGE_MAX_CHARS ? `${body.slice(0, MESSAGE_MAX_CHARS)}…` : body;
  return `${who}: ${clipped}`;
}

/**
 * Parte una conversación (mensajes ya en orden) en ventanas de hasta
 * `WINDOW_MESSAGES` mensajes y `WINDOW_MAX_CHARS` caracteres. Los mensajes sin
 * texto ni transcripción se saltan, y no cuentan para el límite.
 */
export function buildWindows(messages: IndexMessage[]): ChatWindow[] {
  const out: ChatWindow[] = [];
  let lines: string[] = [];
  let size = 0;
  let first: Date | null = null;
  let last: Date | null = null;
  const flush = () => {
    if (lines.length > 0 && first && last) {
      out.push({ content: lines.join("\n"), messageCount: lines.length, firstAt: first, lastAt: last });
    }
    lines = [];
    size = 0;
    first = null;
    last = null;
  };
  for (const m of messages) {
    const line = messageLine(m);
    if (!line) continue;
    if (lines.length >= WINDOW_MESSAGES || (lines.length > 0 && size + line.length + 1 > WINDOW_MAX_CHARS)) flush();
    lines.push(line);
    size += line.length + 1;
    first ??= m.createdAt;
    last = m.createdAt;
  }
  flush();
  return out;
}

/** ¿Esta ventana quedó llena? (una ventana llena no se vuelve a abrir al llegar mensajes nuevos). */
export function windowIsFull(w: Pick<ChatWindow, "messageCount" | "content">): boolean {
  return w.messageCount >= WINDOW_MESSAGES || w.content.length >= WINDOW_MAX_CHARS - MESSAGE_MAX_CHARS;
}

export function snippet(content: string): string {
  return content.length > SNIPPET_MAX_CHARS ? `${content.slice(0, SNIPPET_MAX_CHARS)}…` : content;
}
