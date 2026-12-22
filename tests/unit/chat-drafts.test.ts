import { expect, it } from "vitest";
import { createChatDrafts } from "../../src/lib/chat-drafts";

it("aísla conversaciones, bandejas y una recuperación tardía de envío", () => {
  const drafts = createChatDrafts();
  drafts.write("a", "Privado");
  expect(drafts.read("b")).toBe("");
  expect(createChatDrafts().read("a")).toBe("");
  drafts.write("b", "Otro cliente");
  expect(drafts.read("a")).toBe("Privado");
  drafts.write("a", "");
  drafts.write("a", "Texto nuevo");
  drafts.write("a", current => "Fallido\n" + current);
  expect(drafts.read("a")).toBe("Fallido\nTexto nuevo");
  expect(drafts.read("b")).toBe("Otro cliente");
});
