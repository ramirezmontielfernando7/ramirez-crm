/**
 * 053 — Reglas puras de la bandeja de solicitudes de la plataforma: tipos,
 * estados y sus nombres en español. Sin base de datos ni red.
 */

export const REQUEST_KINDS = ["connection", "plan", "support", "other"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

export const REQUEST_STATUSES = ["new", "in_progress", "resolved"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const KIND_LABEL: Record<RequestKind, string> = {
  connection: "Conexión de WhatsApp",
  plan: "Cambio de plan",
  support: "Ayuda",
  other: "Otra",
};

export const STATUS_LABEL: Record<RequestStatus, string> = {
  new: "Nueva",
  in_progress: "En proceso",
  resolved: "Resuelta",
};

export const SUPPORT_TITLE_MAX = 120;
export const SUPPORT_BODY_MAX = 2000;
export const NOTE_MAX = 1000;

/** Una solicitud pasa a «resuelta» con fecha; al reabrirla se limpia. */
export function resolvedAtFor(status: RequestStatus, now: Date): Date | null {
  return status === "resolved" ? now : null;
}

export type RequestDto = {
  id: string;
  kind: RequestKind;
  status: RequestStatus;
  orgName: string | null;
  orgId: string | null;
  fromEmail: string | null;
  title: string;
  body: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
};
