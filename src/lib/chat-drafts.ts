// Una instancia por bandeja montada. No se comparte entre sesiones ni se
// persiste contenido de clientes en el dispositivo.
export function createChatDrafts() {
  const drafts = new Map<string, string>();
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    read(id: string) {
      return drafts.get(id) ?? "";
    },
    write(id: string, update: string | ((previous: string) => string)) {
      const value = typeof update === "string" ? update : update(drafts.get(id) ?? "");
      if (value) drafts.set(id, value);
      else drafts.delete(id);
      listeners.forEach((notify) => notify());
    },
  };
}
