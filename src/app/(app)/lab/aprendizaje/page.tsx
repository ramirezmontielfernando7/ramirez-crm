import { LearningClient } from "@/components/lab/learning-client";
import { requirePagePermission } from "@/lib/auth/page-guard";
import { requireModulePage } from "@/server/modules/page";

export const dynamic = "force-dynamic";

/** 050 — «Aprender de mis chats» (como el agente nativo de Meta). */
export default async function AprendizajePage() {
  await requirePagePermission("agent.manage");
  await requireModulePage("lab");
  return <LearningClient />;
}
