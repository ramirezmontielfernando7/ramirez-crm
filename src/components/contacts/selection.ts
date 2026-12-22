/** Las rutas de asignación y gestión masiva aceptan hasta 500 IDs explícitos. */
export const MAX_SELECTION = 500;

export function pageSelection(selected: ReadonlySet<string>, rows: readonly { id: string }[]) {
  const visible = rows.filter(({ id }) => selected.has(id)).length;
  return {
    all: visible > 0 && visible === rows.length,
    mixed: visible > 0 && visible < rows.length,
    outside: selected.size - visible,
    canAddPage: selected.size + rows.length - visible <= MAX_SELECTION,
  };
}

/** Marcar o desmarcar una página conserva las demás. Nunca tomar un subconjunto silenciosamente. */
export function changeSelection(selected: Set<string>, ids: string[], checked: boolean) {
  const next = new Set(selected);
  for (const id of ids) {
    if (checked) next.add(id);
    else next.delete(id);
  }
  return next.size <= MAX_SELECTION ? next : selected;
}
