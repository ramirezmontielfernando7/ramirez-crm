/** La respuesta reciente prevalece. Sin solapamiento se vuelve a paginar desde ella. */
export function refreshWindow<T extends { id: string }>(loaded: T[], recent: T[]): T[] {
  const pivot = loaded.findIndex((m) => m.id === recent[0]?.id);
  if (pivot <= 0) return recent;
  const incoming = new Set(recent.map((m) => m.id));
  return [...loaded.slice(0, pivot).filter((m) => !incoming.has(m.id)), ...recent];
}
