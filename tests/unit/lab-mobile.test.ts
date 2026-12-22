import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AgentCreator } from "@/components/lab/agent-creator";
import { LabClient } from "@/components/lab/lab-client";
import { agentConfigSchema } from "@/server/agents/config";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/use-events", () => ({ useEvents: () => undefined }));

// Contratos del marcado inicial. El solapamiento y el teclado se comprueban en navegador.
describe("Laboratorio en pantallas estrechas", () => {
  it("presenta una sola barra de prueba sin depender del portal de la cabecera", () => {
    const html = renderToStaticMarkup(createElement(LabClient));
    expect(html).toContain('aria-label="Configurar prueba"');
    expect(html).toContain('for="lab-sim-agent"');
    expect(html.match(/id="lab-sim-agent"/g)).toHaveLength(1);
    expect(html.match(/data-testid="lab-run"/g)).toHaveLength(1);
    expect(html).toContain("Probar con 5 clientes");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="lab-run"/);
  });

  it("mantiene el campo y el envío juntos, fuera del historial desplazable", () => {
    const html = renderToStaticMarkup(createElement(AgentCreator, {
      config: agentConfigSchema.parse({}),
      onField: vi.fn(),
    }));
    expect(html).toContain('role="log"');
    const form = html.slice(html.indexOf("<form"), html.indexOf("</form>"));
    expect(form).toContain('for="creator-input"');
    expect(form).toContain('id="creator-input"');
    expect(form).toContain('aria-label="Enviar"');
    expect(form).toMatch(/<button[^>]*disabled=""/);
    expect(html).toMatch(/role="log"[^>]*><p[^>]*>[^<]+<\/p><div><\/div><\/div><form/);
  });
});
