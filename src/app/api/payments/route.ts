import { withAuth } from "@/lib/api";
import { moduleOff } from "@/server/modules";
import { overview } from "@/server/payments/store";

export const dynamic = "force-dynamic";

/** 051 — Todo lo de la sección Pagos: conexión, links, cobros y suscripciones. */
export const GET = withAuth(
  async (session) => {
    const off = await moduleOff(session.organizationId, "pagos");
    if (off) return off;
    return Response.json(await overview(session.access));
  },
  { permission: "payments.read" }
);

