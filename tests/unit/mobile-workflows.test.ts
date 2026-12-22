import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CampaignAction } from "@/components/campaigns/campaigns-client";
import { TimeGrid } from "@/components/bookings/time-grid";
import type { Booking } from "@/components/bookings/booking-look";
import { SettingsShell } from "@/components/settings/settings-nav";
import { planTransfer } from "@/components/settings/team-client";

const location = vi.hoisted(() => ({ path: "/settings/personalization/navegacion" }));
vi.mock("next/navigation", () => ({ usePathname: () => location.path }));
vi.mock("@/components/ui/page-shell", () => ({ PageShell: ({ children }: { children: ReactNode }) => children }));

describe("Confirmación de cartera", () => {
  const ana = { userId: "u1", name: "Ana", assignedCount: 6 };
  const otra = { userId: "u2", name: "Ana", assignedCount: 10 };
  const members = [ana, otra];

  it("elige el destinatario por identificador incluso si los nombres coinciden", () => {
    expect(planTransfer(members, ana, "u2")).toEqual({ from: ana, to: otra });
  });

  it("solo la opción de liberar la cartera permite un destino vacío", () => {
    expect(planTransfer(members, ana, "")).toEqual({ from: ana, to: null });
    expect(planTransfer(members, ana, "u1")).toBeNull();
    expect(planTransfer(members, ana, "ausente")).toBeNull();
  });
});

describe("Jerarquía móvil de ajustes", () => {
  it.each(["marca", "navegacion"])("nombra el regreso a Ajustes en %s", (slug) => {
    location.path = "/settings/personalization/" + slug;
    const html = renderToStaticMarkup(createElement(SettingsShell, null, "Detalle"));
    const head = html.split('data-testid="settings-detail-head"')[1]?.split("</div>")[0];
    expect(head).toContain('href="/settings"');
    expect(head).toContain("Volver a Ajustes</a>");
    expect(head).not.toContain("Apariencia");
  });
});

describe("Resumen accesible de las citas", () => {
  it.each([
    ["no_show", "No asistió"], ["agendada", "Agendada"],
    ["cancelada", "Cancelada"], ["realizada", "Realizada"],
  ] as const)("identifica %s con nombre completo y hora del negocio", (status, label) => {
    const day = "2026-12-22";
    const name = "José Pérez de la Fuente 4";
    const b: Booking = {
      id: "b", kind: "session", status, source: "manual",
      scheduledAtUtc: day + "T16:00:00Z", durationMinutes: 30, date: day, time: "11:00", weekday: "martes",
      contact: { id: "c", name }, conversationId: null, connector: null, meetingLink: null,
      linkPending: false, isTest: false, notes: null,
    };
    const html = renderToStaticMarkup(createElement(TimeGrid, {
      days: [day, "2026-12-23"], bookings: [b], timezone: "America/Cancun", weeklyHours: {},
      today: day, nowMinutes: 30, tzLabel: "GMT-5", selectedId: null, ready: true,
      onSelect: vi.fn(), onOpenDay: vi.fn(), onEmptySlot: vi.fn(),
    }));
    const text = `${name}, 11:00 a 11:30, ${label}`;
    expect(html).toContain(`aria-label="${text}"`);
    expect(html).toContain(`data-booking-summary="${text}"`);
  });
});

describe("Acción principal de cada campaña", () => {
  it.each([["sending", "Pausar"], ["paused", "Revisar"], ["draft", "Abrir"]] as const)(
    "%s muestra %s sin controles anidados", (status, action) => {
      const html = renderToStaticMarkup(createElement(CampaignAction, {
        campaign: { id: "c-2", name: "Renovación", status }, busy: true, onPause: vi.fn(),
      }));
      expect(html).toContain(`aria-label="${action} Renovación"`);
      if (status === "sending") {
        expect(html).toContain("disabled");
        expect(html).not.toContain("href=");
      } else {
        expect(html).toContain('href="/campaigns/c-2"');
        expect(html).not.toContain("<button");
      }
    }
  );
});
