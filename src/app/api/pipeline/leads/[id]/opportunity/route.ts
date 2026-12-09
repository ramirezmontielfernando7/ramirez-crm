import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { companyChat, scopedContacts } from "@/lib/db/tenant";
import { getDb, schema } from "@/lib/db";
import { eq } from "drizzle-orm";
import { publish } from "@/server/events/bus";
import { openOpportunity } from "@/server/leads/opportunity";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  /** Qué se le va a vender. */
  title: z.string().trim().min(1).max(120),
  /** Etapa ABIERTA destino; ausente = se queda donde está. */
  stageId: z.string().min(1).optional(),
  amountCents: z.number().int().min(0).max(1_000_000_000_00).nullable().optional(),
  currency: z.string().length(3).nullable().optional(),
  nextStep: z.string().trim().min(1).max(200).nullable().optional(),
  nextStepAt: z.string().datetime().nullable().optional(),
});

/** «Crear oportunidad» (0089): marca la ficha del contacto como venta en serio. No envía nada. */
export const POST = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;

  const res = await openOpportunity({
    organizationId: session.organizationId,
    access: session.access,
    userId: session.userId,
    leadId: id,
    title: body.data.title,
    stageId: body.data.stageId,
    amountCents: body.data.amountCents,
    currency: body.data.currency,
    nextStep: body.data.nextStep,
    nextStepAt: body.data.nextStepAt ? new Date(body.data.nextStepAt) : null,
  });
  if (!res.ok) {
    if (res.reason === "not_found") return apiError(404, "not_found", "Lead no encontrado");
    return apiError(422, "invalid_stage", "La etapa debe ser una etapa abierta");
  }

  // La señal «Oportunidad abierta» se refleja en vivo en la bandeja.
  const [conv] = await getDb()
    .select({ id: schema.conversation.id })
    .from(schema.conversation)
    .where(
      scopedContacts(
        schema.conversation.organizationId,
        session.access,
        schema.conversation.contactId,
        eq(schema.conversation.contactId, res.lead.contactId),
        companyChat()
      )
    )
    .limit(1);
  if (conv) publish(session.organizationId, { type: "conversation.updated", data: { conversation: { id: conv.id } } });

  return Response.json({ lead: res.lead, already: res.already });
});
