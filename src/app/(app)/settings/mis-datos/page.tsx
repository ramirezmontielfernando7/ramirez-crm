import { DataEraseCard } from "@/components/settings/data-erase-card";
import { DataExportCard } from "@/components/settings/data-export-card";
import { requirePagePermission } from "@/lib/auth/page-guard";
import { SettingsHeader } from "@/components/settings/settings-header";

export const dynamic = "force-dynamic";

/** Ajustes → Datos del negocio (049): descargar todo lo que tienes en Dashfort. */
export default async function MyDataPage() {
  await requirePagePermission("data.export");
  return (
    <div className="space-y-6">
      <SettingsHeader title="Datos del negocio" description="Revisa qué incluye la exportación y qué implica eliminar el negocio para todo tu equipo." />
      <DataExportCard />
      <DataEraseCard />
    </div>
  );
}
