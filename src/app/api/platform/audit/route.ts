import { z } from "zod";
import { apiError } from "@/lib/api";
import { listPlatformAudit, recentPlanRequestCount } from "@/server/platform-admin/audit";
import { withPlatformAdmin } from "@/server/platform-admin/http";

export const dynamic = "force-dynamic";

const text = z.string().trim().min(1).max(320).optional();
const filters = z.object({
  org: text, actor: text, action: text, before: text,
  from: z.iso.date().optional(), through: z.iso.date().optional(),
  summary: z.literal("1").optional(),
});

export const GET = withPlatformAdmin(async (_admin, _ip, req) => {
  const params = new URL(req.url).searchParams;
  const parsed = filters.safeParse(Object.fromEntries(params));
  if (!parsed.success) return apiError(400, "invalid_filter", "Revisa los filtros de la bitácora.");
  const { org, actor, action, from, through, before, summary } = parsed.data;
  if (from && through && from > through) return apiError(400, "invalid_range", "La fecha inicial debe ser anterior o igual a la final.");
  const size = summary ? 5 : 200;
  const [entries, planRequests] = await Promise.all([
    listPlatformAudit({
      organizationId: org, actor, action, before, limit: size + 1,
      from: from ? new Date(from) : undefined,
      until: through ? new Date(Date.parse(through) + 86_400_000) : undefined,
    }),
    summary ? recentPlanRequestCount(org) : undefined,
  ]);
  return Response.json({
    entries: entries.slice(0, size).map((e) => ({ ...e, at: e.at.toISOString() })),
    next: entries.length > size ? entries[size - 1]!.id : null,
    planRequests,
  }, { headers: { "Cache-Control": "private, no-store" } });
});
