"use client";

import { RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Auditoría Codex 2026-12 («un error no es un cero»): cuando una lectura
 * falla, se DICE que falló y se ofrece repetir SOLO esa lectura, en vez de
 * pintar una lista vacía, un 0 o «Sin asignar» como si fueran datos.
 */
export function LoadError({
  message,
  onRetry,
  className,
  testId = "load-error",
}: {
  message: string;
  onRetry: () => void;
  className?: string;
  testId?: string;
}) {
  return (
    <div
      role="alert"
      data-testid={testId}
      className={cn("flex flex-wrap items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm", className)}
    >
      <span className="text-danger-text">{message}</span>
      <Button size="sm" variant="outline" onClick={onRetry}>
        <RotateCw className="h-3.5 w-3.5" />
        Reintentar
      </Button>
    </div>
  );
}
