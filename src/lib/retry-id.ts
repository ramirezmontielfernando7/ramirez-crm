import { customAlphabet } from "nanoid";
import { z } from "zod";

/**
 * V-NOTE-03 / V-TASK-04 — el id de un alta lo elige el navegador ANTES del
 * primer intento y lo repite en cada reintento del MISMO borrador. Si la
 * respuesta se perdió pero la fila sí se guardó, el reintento devuelve esa
 * fila en vez de crear otra. Un alta nueva (otro borrador) lleva otro id.
 * Mismo formato que `newId` (`src/lib/db/ids.ts`).
 */
const nano = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 20);

export type RetryPrefix = "nte" | "tsk";

export function newRetryId(prefix: RetryPrefix): string {
  return `${prefix}_${nano()}`;
}

export function retryIdSchema(prefix: RetryPrefix) {
  return z.string().regex(new RegExp(`^${prefix}_[0-9a-z]{20}$`), "Id inválido");
}

/**
 * El id para este intento: el mismo mientras el borrador no cambie (es un
 * reintento), uno nuevo si cambió. Tras guardar bien, quien llama pone
 * `ref.current = null` para que la siguiente alta sea otra fila.
 */
export function retryIdFor(
  ref: { current: { key: string; id: string } | null },
  prefix: RetryPrefix,
  key: string
): string {
  if (ref.current?.key !== key) ref.current = { key, id: newRetryId(prefix) };
  return ref.current.id;
}
