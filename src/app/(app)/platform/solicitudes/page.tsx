import { notFound } from "next/navigation";
import { RequestsClient } from "@/components/platform/requests-client";
import { currentPlatformAdmin } from "@/server/platform-admin/admins";

export const dynamic = "force-dynamic";

/** 053 — Plataforma → Solicitudes (conexión, plan y ayuda que piden los negocios). */
export default async function PlatformRequestsPage() {
  if (!(await currentPlatformAdmin())) notFound();
  return <RequestsClient />;
}
