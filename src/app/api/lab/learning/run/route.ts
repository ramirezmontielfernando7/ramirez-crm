import { apiError, withAuth } from "@/lib/api";
import { getLearning, startLearningRun } from "@/server/learning";
import { moduleOff } from "@/server/modules";

export const dynamic = "force-dynamic";

/** 050 — «Aprender ahora»: una pasada con los chats nuevos (en segundo plano). */
export const POST = withAuth(async (session) => {
  const off = await moduleOff(session.organizationId, "lab");
  if (off) return off;
  const state = await getLearning(session.organizationId);
  if (!state.enabled) return apiError(409, "learning_off", "Enciende «Aprender de mis chats» primero");
  const started = startLearningRun(session.organizationId);
  return Response.json({ started }, { status: started ? 202 : 200 });
}, { permission: "agent.manage" });
