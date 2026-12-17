import { redirect } from "next/navigation";
import { PaymentsClient } from "@/components/payments/payments-client";
import { can } from "@/lib/auth/permissions";
import { getSessionOrNull } from "@/lib/auth/session";
import { requireModulePage } from "@/server/modules/page";

export const dynamic = "force-dynamic";

/**
 * 051 — Pagos con Stripe: links creados, pendientes, pagados y suscripciones.
 * Complemento oculto: sin el módulo `pagos` (lo enciende /platform), la
 * pantalla no existe (404), igual que sus rutas.
 */
export default async function PagosPage() {
  const session = await getSessionOrNull();
  if (!session) redirect("/login");
  await requireModulePage("pagos");
  if (!can(session, "payments.read")) redirect("/inbox");
  return <PaymentsClient requireContact={!session.access.seesAll} canCreate={can(session, "payments.create")} canManage={can(session, "payments.manage")} />;
}
