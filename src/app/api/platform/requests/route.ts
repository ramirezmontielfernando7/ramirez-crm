import { REQUEST_STATUSES, type RequestStatus } from "@/lib/platform-requests";
import { countOpenRequests, listPlatformRequests } from "@/server/platform-admin/requests";
import { withPlatformAdmin } from "@/server/platform-admin/http";

export const dynamic = "force-dynamic";

/** 053 — Bandeja de solicitudes (solo administradores). `?status=` filtra. */
export const GET = withPlatformAdmin(async (_admin, _ip, req) => {
  const raw = new URL(req.url).searchParams.get("status");
  const status = REQUEST_STATUSES.includes(raw as RequestStatus) ? (raw as RequestStatus) : undefined;
  const [requests, open] = await Promise.all([listPlatformRequests({ status }), countOpenRequests()]);
  return Response.json({ requests, open });
});
