import { cn } from "@/lib/utils";

/**
 * 0089 — La señal «Oportunidad abierta»: este contacto ya es una venta en
 * serio (se marcó desde el chat). Se muestra en la fila de la Bandeja y en el
 * encabezado del chat; el concepto va en el tooltip para no ensanchar la fila.
 */
export function OpportunityBadge({ title, className }: { title: string; className?: string }) {
  return (
    <span
      data-testid="opportunity-badge"
      title={title ? `Oportunidad abierta: ${title}` : "Oportunidad abierta"}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-full border border-brand-soft bg-brand-tint px-2 text-[11px] font-semibold leading-none text-brand-text",
        className
      )}
    >
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-brand" />
      Oportunidad abierta
    </span>
  );
}
