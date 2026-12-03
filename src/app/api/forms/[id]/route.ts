import { apiError, parseBody, withAuth } from "@/lib/api";
import { formBodySchema, toFormInput } from "@/lib/forms-schema";
import { deleteForm, FormsError, updateForm } from "@/server/forms/store";
import { moduleOff } from "@/server/modules";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = withAuth(
  async (session, req: Request, { params }: Ctx) => {
    const off = await moduleOff(session.organizationId, "formularios");
    if (off) return off;
    const { id } = await params;
    const body = await parseBody(req, formBodySchema);
    if (!body.ok) return body.response;
    const checked = toFormInput(body.data);
    if (!checked.ok) return apiError(422, "invalid_fields", checked.error);
    try {
      return Response.json({ form: await updateForm(session.organizationId, id, checked.input) });
    } catch (err) {
      if (err instanceof FormsError) return apiError(404, err.code, err.message);
      throw err;
    }
  },
  { permission: "forms.manage" }
);

export const DELETE = withAuth(
  async (session, _req: Request, { params }: Ctx) => {
    const off = await moduleOff(session.organizationId, "formularios");
    if (off) return off;
    const { id } = await params;
    if (!(await deleteForm(session.organizationId, id))) return apiError(404, "not_found", "Ese formulario no existe.");
    return Response.json({ ok: true });
  },
  { permission: "forms.manage" }
);
