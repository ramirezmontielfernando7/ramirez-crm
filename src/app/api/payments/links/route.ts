import { z } from "zod";
import { apiError, forbidden, parseBody, withAuth } from "@/lib/api";
import { CONCEPT_MAX } from "@/lib/payments";
import { moduleOff } from "@/server/modules";
import { createLink, PaymentsError } from "@/server/payments/store";

export const dynamic = "force-dynamic";

/** 051 — Crear un link de pago desde la sección Pagos (sin chat). */
export const POST = withAuth(
  async (session, req: Request) => {
    const off = await moduleOff(session.organizationId, "pagos");
    if (off) return off;
    // Una liga sin contacto no puede quedar fuera del alcance de quien la crea.
    if (!session.access.seesAll) return forbidden();
    const body = await parseBody(
      req,
      z
        .object({
          concept: z.string().trim().min(1).max(CONCEPT_MAX),
          amountCents: z.number().int(),
          kind: z.enum(["one_time", "monthly"]).default("one_time"),
        })
        .strict()
    );
    if (!body.ok) return body.response;
    try {
      const link = await createLink({ organizationId: session.organizationId, userId: session.userId, ...body.data });
      return Response.json({ link }, { status: 201 });
    } catch (err) {
      if (err instanceof PaymentsError) return apiError(422, err.code, err.message);
      throw err;
    }
  },
  { permission: "payments.create" }
);
