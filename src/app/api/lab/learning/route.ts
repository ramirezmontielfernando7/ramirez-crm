import { z } from "zod";
import { parseBody, withAuth } from "@/lib/api";
import { deleteLearnedKb, listKbEntries } from "@/server/agents/kb";
import { getLearning, setLearningEnabled } from "@/server/learning";
import { moduleOff } from "@/server/modules";

export const dynamic = "force-dynamic";

/** Una pasada «aprendiendo» que no avanzó en 15 min se dio por terminada (la app se reinició). */
const STALLED_MS = 15 * 60_000;

/**
 * 050 — «Aprender de mis chats»: estado del interruptor y de la última
 * pasada, más «Lo que aprendí» (el conocimiento compartido aprendido; lo
 * confirmado o editado por el dueño ya es suyo y vive en el conocimiento).
 */
export const GET = withAuth(async (session) => {
  const off = await moduleOff(session.organizationId, "lab");
  if (off) return off;
  const state = await getLearning(session.organizationId);
  const stalled = state.status === "running" && Date.now() - state.updatedAt.getTime() > STALLED_MS;
  const learned = (await listKbEntries(session.organizationId, null)).filter((e) => e.origin === "learned");
  return Response.json({
    learning: {
      enabled: state.enabled,
      status: stalled ? "idle" : state.status,
      progress: { done: state.progressDone, total: state.progressTotal },
      learnedTotal: state.learnedTotal,
      lastRunAt: state.lastRunAt?.toISOString() ?? null,
      lastError: state.lastError,
    },
    entries: learned.map((e) => ({
      id: e.id,
      kind: e.kind,
      question: e.question,
      answer: e.answer,
      content: e.content,
      status: e.status,
      count: e.learnedCount,
      learnedAt: e.learnedAt?.toISOString() ?? null,
    })),
  });
}, { permission: "agent.manage" });

const putSchema = z.object({ enabled: z.boolean() });

export const PUT = withAuth(async (session, req: Request) => {
  const off = await moduleOff(session.organizationId, "lab");
  if (off) return off;
  const body = await parseBody(req, putSchema);
  if (!body.ok) return body.response;
  const state = await setLearningEnabled(session.organizationId, body.data.enabled);
  return Response.json({ enabled: state.enabled });
}, { permission: "agent.manage" });

/** Borra todo lo aprendido (lo que el dueño confirmó o editó no se toca). */
export const DELETE = withAuth(async (session) => {
  const off = await moduleOff(session.organizationId, "lab");
  if (off) return off;
  const deleted = await deleteLearnedKb(session.organizationId);
  return Response.json({ deleted });
}, { permission: "agent.manage" });
