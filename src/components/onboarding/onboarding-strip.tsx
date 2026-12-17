"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { ONBOARDING_STEP, currentStep, doneCount, type OnboardingState } from "@/lib/onboarding";

/**
 * Revisión primer cliente (2026-11-29) — En el celular la Bandeja es una sola
 * columna y la tarjeta «Primeros pasos» (que vive en el panel de la derecha)
 * nunca se ve. Esta franja dice en qué paso va y lleva directo a hacerlo; la
 * guía completa queda en Tutoriales. Solo en pantallas chicas.
 */
export function OnboardingStrip({ state, onHide }: { state: OnboardingState; onHide: () => void }) {
  const key = currentStep(state);
  if (!key) return null;
  const step = ONBOARDING_STEP[key];
  const total = state.steps.length;
  const done = doneCount(state);
  return (
    <div data-onboarding-strip className="flex shrink-0 items-center gap-3 border-b bg-brand-tint px-4 py-2.5 md:hidden">
      <div className="min-w-0 flex-1">
        <p className="text-[11.5px] font-semibold uppercase tracking-wide text-brand-ink">
          Primeros pasos · {done} de {total} {done === 1 ? "listo" : "listos"}
        </p>
        <p className="text-[13.5px] font-medium leading-snug text-foreground">{step.title}</p>
      </div>
      <div className="flex flex-col items-center gap-1">
      <Link
        href={step.href ?? "/ayuda"}
        className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-full bg-primary px-3.5 text-[12.5px] font-semibold text-primary-foreground"
      >
        {step.cta ?? "Ver guía"}
        <ChevronRight className="h-3.5 w-3.5" aria-hidden />
      </Link>
      <button type="button" className="py-1 text-xs font-medium text-brand-ink" onClick={onHide}>Configurar después</button>
      </div>
    </div>
  );
}
