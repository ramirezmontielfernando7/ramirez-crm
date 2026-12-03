import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/platform", () => ({
  isPlatformOrg: (id: string) => id === "org_plataforma",
  platformOrgId: () => "org_plataforma",
}));
vi.mock("@/lib/db", () => ({ getSystemDb: () => ({}), schema: {} }));
vi.mock("@/server/platform-admin/audit", () => ({ listPlatformAudit: vi.fn(), recordPlatformAudit: vi.fn() }));
vi.mock("@/server/team-chat/messages", () => ({ postSystemNotice: vi.fn() }));
vi.mock("@/lib/request-context", () => ({ runWithOrganization: vi.fn() }));

import { facebookOpenFor } from "@/server/whatsapp/connection-request";

describe("«Conectar con Facebook» abierto o solicitud de conexión", () => {
  afterEach(() => {
    delete process.env.META_EMBEDDED_SIGNUP_OPEN;
  });

  it("un cliente NO lo tiene abierto hasta que la plataforma lo enciende", () => {
    expect(facebookOpenFor("org_cliente")).toBe(false);
  });

  it("la organización de la plataforma sí puede probarlo", () => {
    expect(facebookOpenFor("org_plataforma")).toBe(true);
  });

  it("con META_EMBEDDED_SIGNUP_OPEN=true se abre a todos (tras aprobar la app de Meta)", () => {
    process.env.META_EMBEDDED_SIGNUP_OPEN = "true";
    expect(facebookOpenFor("org_cliente")).toBe(true);
  });
});
