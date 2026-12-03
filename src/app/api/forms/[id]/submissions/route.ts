import { withAuth } from "@/lib/api";
import { listSubmissions } from "@/server/forms/store";
import { moduleOff } from "@/server/modules";

export const dynamic = "force-dynamic";

/** 053 — Los últimos envíos de un formulario. */
export const GET = withAuth(
  async (session, _req: Request, { params }: { params: Promise<{ id: string }> }) => {
    const off = await moduleOff(session.organizationId, "formularios");
    if (off) return off;
    const { id } = await params;
    return Response.json({ submissions: await listSubmissions(session.organizationId, id) });
  },
  { permission: "forms.read" }
);
