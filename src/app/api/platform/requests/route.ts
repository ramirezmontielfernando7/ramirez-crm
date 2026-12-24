import { REQUEST_STATUSES, type RequestStatus } from "@/lib/platform-requests";
import { countOpenRequests, listPlatformRequests, requestTotal } from "@/server/platform-admin/requests";
import { withPlatformAdmin } from "@/server/platform-admin/http";

export const dynamic = "force-dynamic";

/** 053 — Bandeja de solicitudes (solo administradores). `?status=` filtra. */
export const GET = withPlatformAdmin(async (_admin, _ip, req) => {
  const raw = new URL(req.url).searchParams.get("status");
  const status = REQUEST_STATUSES.includes(raw as RequestStatus) ? (raw as RequestStatus) : undefined;
  const params = new URL(req.url).searchParams;
  const rawPage = Number(params.get("page"));
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 && rawPage <= 1000000 ? rawPage : 1;
  const size = params.has("page") ? 50 : 200;
  const [requests, open, total] = await Promise.all([
    listPlatformRequests({
      status, oldest: params.get("order") === "oldest", after: params.get("after") || undefined,
      offset: (page - 1) * size, limit: size + 1,
    }),
    countOpenRequests(),
    requestTotal(status),
  ]);
  return Response.json({ requests: requests.slice(0, size), open, total, hasMore: requests.length > size });
});
