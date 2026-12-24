import { count, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { TAG_COLORS } from "@/lib/tags";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { relocateLeadsFromStage } from "@/server/leads/stage-history";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  swap: z.object({
    id: z.string().min(1),
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
  }).optional(),
  name: z.string().trim().min(1).max(60).optional(),
  position: z.number().int().min(0).optional(),
  color: z.enum(TAG_COLORS).nullable().optional(),
});

export const PATCH = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;

  const db = getDb();
  // Un solo intercambio, con orden de bloqueo estable y detección de edición concurrente.
  const { swap } = body.data;
  if (swap) {
    if (swap.id === id || Object.keys(body.data).length !== 1) {
      return apiError(422, "invalid_swap", "Elige dos etapas distintas.");
    }
    return db.transaction(async (tx) => {
      const stage = schema.pipelineStage;
      const pair = scoped(stage.organizationId, session.organizationId, inArray(stage.id, [id, swap.id]));
      const rows = await tx.select().from(stage).where(pair).orderBy(stage.id).for("update");
      if (rows.length !== 2) return apiError(404, "not_found", "Etapa no encontrada");
      if (rows.some((r) => r.position !== (r.id === id ? swap.from : swap.to))) {
        return apiError(409, "stage_changed", "El orden cambió. Actualiza el embudo antes de reintentar.");
      }
      const moved = await tx.update(stage)
        .set({ position: sql`case when ${stage.id} = ${id} then ${swap.to}::integer else ${swap.from}::integer end` })
        .where(pair).returning();
      return Response.json({ stage: moved.find((r) => r.id === id) });
    });
  }
  const updated = await db
    .update(schema.pipelineStage)
    .set({
      ...(body.data.name !== undefined ? { name: body.data.name } : {}),
      ...(body.data.color !== undefined ? { color: body.data.color } : {}),
      ...(body.data.position !== undefined
        ? { position: body.data.position }
        : {}),
    })
    .where(
      scoped(
        schema.pipelineStage.organizationId,
        session.organizationId,
        eq(schema.pipelineStage.id, id)
      )
    )
    .returning();
  if (!updated[0]) return apiError(404, "not_found", "Etapa no encontrada");
  return Response.json({ stage: updated[0] });
}, { permission: "pipeline.edit" });

export const DELETE = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const moveTo = url.searchParams.get("moveTo");

  const db = getDb();
  const rows = await db
    .select()
    .from(schema.pipelineStage)
    .where(
      scoped(
        schema.pipelineStage.organizationId,
        session.organizationId,
        eq(schema.pipelineStage.id, id)
      )
    )
    .limit(1);
  const stage = rows[0];
  if (!stage) return apiError(404, "not_found", "Etapa no encontrada");
  if (stage.kind !== "open") {
    return apiError(
      409,
      "anchor_stage",
      'Las etapas ancla ("ganado" y "perdido") no se pueden eliminar'
    );
  }

  const leadsInStage = await db
    .select({ n: count() })
    .from(schema.lead)
    .where(
      // scoped-ok: borrar una etapa es de quien edita el pipeline (ve todo) y
      // necesita contar TODAS sus tarjetas, no solo las de alguien.
      scoped(
        schema.lead.organizationId,
        session.organizationId,
        eq(schema.lead.stageId, id)
      )
    );
  const n = leadsInStage[0]?.n ?? 0;

  if (n > 0) {
    if (!moveTo) {
      return apiError(
        409,
        "stage_has_leads",
        "La etapa tiene tarjetas: indica ?moveTo=<etapa destino> para reasignarlas"
      );
    }
    const dest = await db
      .select({ id: schema.pipelineStage.id })
      .from(schema.pipelineStage)
      .where(
        scoped(
          schema.pipelineStage.organizationId,
          session.organizationId,
          eq(schema.pipelineStage.id, moveTo)
        )
      )
      .limit(1);
    if (!dest[0] || moveTo === id) {
      return apiError(422, "invalid_move_to", "Etapa destino inválida");
    }
    // Por la puerta única, un evento por lead: el embudo debe poder explicar
    // por qué treinta tarjetas cambiaron de columna el mismo minuto.
    await relocateLeadsFromStage({
      organizationId: session.organizationId,
      fromStageId: id,
      toStageId: moveTo,
      actorUserId: session.userId,
    });
  }

  await db
    .delete(schema.pipelineStage)
    .where(
      scoped(
        schema.pipelineStage.organizationId,
        session.organizationId,
        eq(schema.pipelineStage.id, id)
      )
    );
  return Response.json({ deleted: true, movedLeads: n });
}, { permission: "pipeline.edit" });
