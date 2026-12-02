import { mockGuard } from "@/lib/dev-guard";
import { runDailyLearning } from "@/server/learning";

export const dynamic = "force-dynamic";

/**
 * Solo con los mocks: corre YA la revisión de cada hora de «Aprender de mis
 * chats» (en producción la lanza un temporizador). Lo usa el guion E2E para
 * probar que un chat tomado por el equipo se aprende sin esperar al día.
 */
export async function POST() {
  const guard = mockGuard();
  if (guard) return guard;
  return Response.json({ started: await runDailyLearning() });
}
