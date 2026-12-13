import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { PayClient } from "@/components/payments/pay-client";
import { formatMoneyCents } from "@/lib/money";
import { splitLinkToken, methodsLabel } from "@/lib/payments";
import { runWithOrganization } from "@/lib/request-context";
import { orgHasPagos } from "@/server/modules";
import { confirmReturn, publicLinkOf, startCheckout } from "@/server/payments/store";
import { isOrgActive } from "@/server/platform-admin/org-status";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pagar", robots: { index: false, follow: false } };

/**
 * 051 — La página pública de un link de pago: lo que el cliente ve al abrir el
 * link que le mandaron por WhatsApp. Sin sesión; no enseña nada del negocio
 * más que su nombre, el concepto y el monto. El pago ocurre en Stripe.
 */
export default async function PayPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ ok?: string; sid?: string; cancelado?: string }>;
}) {
  const { token } = await params;
  const { ok, sid, cancelado } = await searchParams;
  const parts = splitLinkToken(token);
  const link =
    parts && (await isOrgActive(parts.organizationId)) && (await orgHasPagos(parts.organizationId))
      ? await runWithOrganization(parts.organizationId, () => publicLinkOf(parts.organizationId, token))
      : null;

  if (!link) {
    return (
      <PayShell>
        <h1 className="text-lg font-semibold">Este link no está disponible</h1>
        <p className="mt-2 text-sm text-text-3">Pídele a quien te lo mandó uno nuevo.</p>
      </PayShell>
    );
  }
  // Al volver de Stripe se confirma el pago en ese momento, sin depender del aviso automático.
  const returned =
    ok === "1" && parts && sid
      ? await runWithOrganization(parts.organizationId, () => confirmReturn(parts.organizationId, token, sid)).catch(() => null)
      : null;
  // Directo: quien abre el link llega al cobro de Stripe sin pasar por una pantalla intermedia.
  // Se queda aquí (con el botón) si volvió de Stripe, si canceló, si el link no está listo, si es el
  // vistazo previo de WhatsApp/redes (un robot) o si Stripe no pudo abrir el cobro.
  if (ok !== "1" && !cancelado && link.active && !link.paid && parts && !isLinkPreviewBot((await headers()).get("user-agent"))) {
    const orgId = parts.organizationId;
    const url = await runWithOrganization(orgId, () => startCheckout(orgId, token))
      .then((r) => r.url)
      .catch(() => null);
    if (url) redirect(url);
  }
  const amount = formatMoneyCents(link.amountCents, "MXN") ?? "";
  return (
    <PayShell>
      <p className="text-xs font-medium uppercase tracking-[0.04em] text-text-3">{link.businessName}</p>
      <h1 className="mt-1 text-lg font-semibold" data-testid="pay-concept">{link.concept}</h1>
      <p className="mt-3 text-3xl font-semibold tabular-nums" data-testid="pay-amount">
        {amount}
        {link.kind === "monthly" && <span className="ml-1 text-base font-normal text-text-3">al mes</span>}
      </p>
      <PayClient
        token={token}
        state={
          returned === "paid"
            ? "confirmed"
            : returned === "awaiting"
              ? "awaiting"
              : ok === "1"
                ? "returned"
                : !link.active
                  ? "inactive"
                  : link.paid
                    ? "paid"
                    : "ready"
        }
        methods={methodsLabel(link.kind, link.amountCents)}
        monthly={link.kind === "monthly"}
      />
    </PayShell>
  );
}

function PayShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-subtle p-4">
      <div className="w-full max-w-sm rounded-xl border bg-surface p-6 shadow-pop">{children}</div>
    </main>
  );
}

/** Los robots que arman la vista previa de un link (WhatsApp, redes, buscadores) no deben abrir cobros. */
function isLinkPreviewBot(ua: string | null): boolean {
  if (!ua) return true;
  return /bot|crawl|spider|preview|whatsapp|facebookexternalhit|facebot|slack|telegram|twitter|linkedin|discord|skype|embedly|curl|wget/i.test(ua);
}
