import { redirect } from "next/navigation";
import { FormsClient } from "@/components/forms/forms-client";
import { can } from "@/lib/auth/permissions";
import { getSessionOrNull } from "@/lib/auth/session";
import { requireModulePage } from "@/server/modules/page";

export const dynamic = "force-dynamic";

/**
 * 053 — Formularios web: los formularios del negocio y sus envíos. Complemento
 * oculto: sin el módulo `formularios` (lo enciende /platform) la pantalla no
 * existe (404), igual que sus rutas.
 */
export default async function FormulariosPage() {
  const session = await getSessionOrNull();
  if (!session) redirect("/login");
  await requireModulePage("formularios");
  if (!can(session, "forms.read")) redirect("/inbox");
  return <FormsClient canManage={can(session, "forms.manage")} />;
}
