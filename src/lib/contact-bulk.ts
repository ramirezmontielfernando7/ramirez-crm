/** 0091: la papelera es recuperable; no es un borrado de datos personales. */
export const BULK_ACTIONS = ["pause", "trashLead", "trashContact"] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];
export const BULK_LABELS: Record<BulkAction, { title: string; description: string; verb: string; undo: string }> = {
  pause: {
    title: "Deshabilitar prospectos",
    description: "Pausa el seguimiento en el embudo y excluye de campañas. Los contactos siguen visibles.",
    verb: "PAUSAR",
    undo: "Reactivar prospectos",
  },
  trashLead: {
    title: "Eliminar prospectos",
    description: "Mueve las fichas del embudo a la papelera. Los contactos se quedan, fuera de campañas.",
    verb: "ELIMINAR",
    undo: "Recuperar prospectos",
  },
  trashContact: {
    title: "Eliminar contactos y sus fichas",
    description: "Los retira de Contactos, del embudo y de campañas. No borra chats, cobros ni consentimientos.",
    verb: "ELIMINAR",
    undo: "Recuperar contactos",
  },
};

export type BulkScope =
  | { kind: "selection"; ids: string[] }
  | { kind: "batch" | "tag" | "history"; id: string };

export type BulkRequest = { action: BulkAction; scope: BulkScope };
export type BulkTicket = { id: string; expires: number; signature: string };
export type BulkOptions = {
  batches: { id: string; fileName: string; createdAt: string; memberCount: number; createdCount: number }[];
  tags: { id: string; name: string }[];
  history: { id: string; action: BulkAction; label: string; createdAt: string; affected: number }[];
};
export type BulkPreview = {
  ticket: BulkTicket;
  label: string;
  matched: number;
  eligible: number;
  leads: number;
  existing: number;
  shared: number;
  noLead: number;
  unchanged: number;
  sample: string[];
  phrase: string;
};
