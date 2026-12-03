import type { Metadata } from "next";
import { PublicForm } from "@/components/forms/public-form";
import { splitFormToken } from "@/lib/forms";
import { runWithOrganization } from "@/lib/request-context";
import { publicFormOf } from "@/server/forms/store";
import { orgHasFormularios } from "@/server/modules";
import { isOrgActive } from "@/server/platform-admin/org-status";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Formulario", robots: { index: false, follow: false } };

/**
 * 053 — La página pública de un formulario: lo que ve quien abre el link.
 * Sin sesión; no enseña nada del CRM, solo el formulario y el nombre del
 * negocio. Apagado, borrado o sin el complemento: «no disponible».
 */
export default async function FormPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const parts = splitFormToken(token);
  const form =
    parts && (await isOrgActive(parts.organizationId)) && (await orgHasFormularios(parts.organizationId))
      ? await runWithOrganization(parts.organizationId, () => publicFormOf(parts.organizationId, token))
      : null;
  return (
    <main className="flex min-h-screen items-start justify-center bg-subtle p-4 sm:items-center">
      <div className="w-full max-w-md rounded-xl border bg-surface p-6 shadow-pop">
        {form ? (
          <PublicForm token={token} form={form} />
        ) : (
          <>
            <h1 className="text-lg font-semibold">Este formulario no está disponible</h1>
            <p className="mt-2 text-sm text-text-3">Pídele a quien te lo mandó un link nuevo.</p>
          </>
        )}
      </div>
    </main>
  );
}
