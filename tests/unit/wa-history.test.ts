import { describe, expect, it } from "vitest";
import { historyContent } from "@/server/whatsapp/coexistence";

describe("Historial de coexistencia", () => {
  const base = { id: "wamid.history", timestamp: "1722800000" };

  it("conserva el texto visible sin exponer el código del botón", () => {
    const msg = historyContent({ ...base, type: "button", button: { text: "Conectar", payload: "interno" } });
    expect(msg).toMatchObject({ type: "text", text: { body: "Conectar" } });
    expect(historyContent({ ...base, type: "button", button: { payload: "interno" } })).toMatchObject({ type: "unsupported", text: undefined });
  });

  it("recupera textos de notificaciones e interacciones sin inventar mensajes", () => {
    expect(historyContent({ ...base, type: "template", text: { body: "Aviso" } })?.text?.body).toBe("Aviso");
    expect(historyContent({ ...base, type: "interactive", interactive: { body: { text: "Confirma" } } })?.text?.body).toBe("Confirma");
    expect(historyContent({ ...base, type: "reaction" })).toBeNull();
  });
});
