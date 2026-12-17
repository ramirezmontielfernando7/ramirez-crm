import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { splitLinkToken } from "@/lib/payments";
import { clientIp, checkRateLimit } from "@/lib/rate-limit";
import { runWithOrganization } from "@/lib/request-context";
import { orgHasPagos } from "@/server/modules";
import { isOrgActive } from "@/server/platform-admin/org-status";
import { account, publicBank } from "@/server/payments/spei";
import { BankCard } from "@/components/payments/spei";
export const dynamic = "force-dynamic";
export const metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
  title: "Transferencia SPEI",
};
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const org = splitLinkToken(token)?.organizationId;
  if (
    !org ||
    !checkRateLimit("spei-public:" + clientIp(await headers()), { windowMs: 60000, max: 30 }).allowed ||
    !(await isOrgActive(org)) ||
    !(await orgHasPagos(org))
  )
    notFound();
  const bank = await runWithOrganization(org, async () => publicBank(await account(org), token)).catch(() => undefined);
  if (bank === null) notFound();
  return (
    <main className="mx-auto max-w-lg space-y-5 px-4 py-10">
      <h1 className="text-2xl font-semibold">Transferencia SPEI</h1>
      {bank ? (
        <>
          <p>Usa estos datos en tu aplicación bancaria para transferir el importe acordado en pesos mexicanos.</p>
          <BankCard bank={bank} />
          <p className="text-sm text-text-3">
            Estas instrucciones son personales. Puedes volver a usar el enlace para tus próximos pagos.
          </p>
        </>
      ) : (
        <p role="alert">No pudimos consultar las instrucciones. Inténtalo más tarde.</p>
      )}
    </main>
  );
}
