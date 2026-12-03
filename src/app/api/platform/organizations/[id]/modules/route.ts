import { z } from "zod";
import { parseBody } from "@/lib/api";
import { actorOf, withPlatformAdmin } from "@/server/platform-admin/http";
import { planToggles } from "@/lib/platform-modules";
import { changeOrganizationModules } from "@/server/platform-admin/organizations";
import { getPlanProfiles } from "@/server/plan-catalog/store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schema = z
  .object({
    campaigns: z.boolean().optional(),
    agenda: z.boolean().optional(),
    atribucion: z.boolean().optional(),
    instagram: z.boolean().optional(),
    messenger: z.boolean().optional(),
    // Nulo: vuelve a seguir a CAMPAIGN_SEND_RATE (o 10).
    campaignSendRate: z.number().int().min(1).max(80).nullable().optional(),
    // 030 (PR 4): módulos que antes eran de todas, y el menú personalizable.
    knowledge: z.boolean().optional(),
    agent: z.boolean().optional(),
    lab: z.boolean().optional(),
    teamChat: z.boolean().optional(),
    results: z.boolean().optional(),
    customNav: z.boolean().optional(),
    // 033: Tareas y Notas (dentro de «Trabajo»; Citas sigue siendo `agenda`).
    trabajo: z.boolean().optional(),
    // 038: Asistente interno (premium; apagado por defecto).
    asistente: z.boolean().optional(),
    // Conexión directa: complemento oculto (fuera de los 13 y de los planes).
    conexionDirecta: z.boolean().optional(),
    // 046: «Mi número» (requiere la conexión directa; 422 sin ella) y cuántos números caben.
    miNumero: z.boolean().optional(),
    miNumeroMax: z.number().int().min(0).max(200).optional(),
    // 047: Conector de IA (complemento oculto; apagado por defecto).
    conectorIa: z.boolean().optional(),
    // 051: Pagos con Stripe (complemento oculto; apagado por defecto).
    pagos: z.boolean().optional(),
    // 053: Formularios web (complemento oculto; apagado por defecto).
    formularios: z.boolean().optional(),
    // 040: aplicar la plantilla de un plan (los 13 a la vez); los
    // interruptores sueltos que vengan junto a ella la ajustan.
    plan: z.enum(["inicio", "esencial", "pro", "ultra"]).optional(),
  })
  .strict();

/**
 * Fase 3, PR 3 — Encender o apagar los módulos opcionales de una organización
 * (Campañas, Agenda, Atribución, Instagram, Messenger; desde el 030 PR 4
 * también Conocimientos, Agente, Laboratorio, Chat de equipo, Resultados y el
 * menú personalizable) y el ritmo de sus campañas. El Laboratorio requiere el
 * Agente (422 si se pide sin él; apagar el Agente lo apaga). Solo el
 * administrador de plataforma (404 a los demás); cada cambio queda en la
 * bitácora.
 */
export const POST = withPlatformAdmin(async (admin, ip, req, { params }: Params) => {
  const { id } = await params;
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;
  const { plan, ...change } = body.data;
  // 048: la plantilla es lo que trae el plan HOY (editable en «Planes y precios»).
  const modules = await changeOrganizationModules(id, plan ? { ...planToggles(plan, await getPlanProfiles()), ...change } : change, actorOf(admin), ip);
  return Response.json({ modules });
});
