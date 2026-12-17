import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { PAYMENT_PERMISSIONS } from "@/lib/auth/permissions";
import { moduleOff } from "@/server/modules";
import { paymentMembers, savePaymentPermissions } from "@/server/payments/permissions";

export const dynamic = "force-dynamic";

// Administrar Stripe nunca concede la capacidad de delegar permisos del equipo.
export const GET = withAuth(async (session) => {
  const off = await moduleOff(session.organizationId, "pagos");
  if (off) return off;
  return Response.json({ members: await paymentMembers(session.organizationId) });
}, { permission: "users.manage" });

const change = z.object({
  memberId: z.string().min(1).max(128),
  role: z.enum(["coordinador", "asesor"]),
  permissions: z.array(z.enum(PAYMENT_PERMISSIONS)).max(PAYMENT_PERMISSIONS.length)
    .refine((ps) => new Set(ps).size === ps.length),
  revision: z.number().int().min(0).max(2147483646),
}).strict();

export const PUT = withAuth(async (session, req: Request) => {
  const off = await moduleOff(session.organizationId, "pagos");
  if (off) return off;
  const body = await parseBody(req, change);
  if (!body.ok) return body.response;
  const result = await savePaymentPermissions(session.organizationId, session.userId, body.data);
  if (result === "missing") return apiError(404, "missing", "Miembro no encontrado.");
  if (result === "invalid") return apiError(422, "invalid", "Permisos incompatibles con el rol o sin lectura.");
  if (result === "conflict") return apiError(409, "conflict", "El rol o los permisos cambiaron. Recarga antes de guardar.");
  return Response.json({ revision: body.data.revision + 1 });
}, { permission: "users.manage" });
