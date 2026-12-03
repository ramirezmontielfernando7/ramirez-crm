import { apiError, parseBody, withAuth } from "@/lib/api";
import { formBodySchema, toFormInput } from "@/lib/forms-schema";
import { createForm, listForms, listOpenStages } from "@/server/forms/store";
import { moduleOff } from "@/server/modules";

export const dynamic = "force-dynamic";

/** 053 — Los formularios del negocio y las etapas donde pueden caer los leads. */
export const GET = withAuth(
  async (session) => {
    const off = await moduleOff(session.organizationId, "formularios");
    if (off) return off;
    const [forms, stages] = await Promise.all([listForms(session.organizationId), listOpenStages(session.organizationId)]);
    return Response.json({ forms, stages });
  },
  { permission: "forms.read" }
);

export const POST = withAuth(
  async (session, req: Request) => {
    const off = await moduleOff(session.organizationId, "formularios");
    if (off) return off;
    const body = await parseBody(req, formBodySchema);
    if (!body.ok) return body.response;
    const checked = toFormInput(body.data);
    if (!checked.ok) return apiError(422, "invalid_fields", checked.error);
    const form = await createForm(session.organizationId, session.userId, checked.input);
    return Response.json({ form }, { status: 201 });
  },
  { permission: "forms.manage" }
);
