"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, ChevronRight } from "lucide-react";
import {
  ONBOARDING_EXTRA,
  ONBOARDING_STEP,
  currentStep,
  doneCount,
  type OnboardingState,
  type OnboardingStepKey,
} from "@/lib/onboarding";
import { cn } from "@/lib/utils";
import { openTour } from "@/lib/tour-dialog";

/** Se abre el primer paso pendiente y cada persona puede consultar los demás. */
export function OnboardingCard({
  state,
  onHide,
  className,
}: {
  state: OnboardingState;
  /** Sin él (la guía ya está en Tutoriales) no se ofrecen «Tutoriales» ni «Configurar después». */
  onHide?: () => void;
  className?: string;
}) {
  const current = currentStep(state);
  const [selected, setSelected] = useState<OnboardingStepKey | null>();
  const expanded = selected === undefined ? current : selected;
  const total = state.steps.length;
  const done = doneCount(state);


  return (
    <section
      data-onboarding
      aria-labelledby="onboarding-title"
      className={cn(
        "w-full max-w-[560px] shrink-0 overflow-hidden rounded-xl border bg-card text-left shadow-sm",
        className,
      )}
    >
      <div className="space-y-2 px-5 pb-4 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11.5px] font-semibold text-brand-ink">
            <span className="uppercase tracking-wide">Primeros pasos</span> · {done} de {total}{" "}
            {done === 1 ? "listo" : "listos"}
          </p>
          {onHide && (
            <button type="button" onClick={onHide} className="rounded-full border px-3 py-1.5 text-[13px] font-medium hover:bg-subtle">
              Configurar después
            </button>
          )}
        </div>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          aria-label="Avance de los primeros pasos"
          className="h-1.5 overflow-hidden rounded-full bg-subtle"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-300"
            style={{ width: `${(done / total) * 100}%` }}
          />
        </div>
        <h2 id="onboarding-title" className="pt-1 text-[21px] font-semibold leading-tight">
          {current ? "¡Te damos la bienvenida!" : "¡Todo listo para atender!"}
        </h2>
        <p className="text-sm text-text-2">
          Abre cualquier paso para ver los detalles. Puedes retomar la guía en Tutoriales.
        </p>
      </div>

      <ol className="border-t">
        {state.steps.map((s, i) => {
          const step = ONBOARDING_STEP[s.key];
          const open = s.key === expanded;
          return (
            <li
              key={s.key}
              data-onboarding-step={s.key}
              data-done={s.done ? "true" : undefined}
              className={cn("border-b last:border-b-0", open && "bg-[var(--accent-wash)]")}
            >
              <button
                type="button"
                aria-expanded={open}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-black/5"
                onClick={(event) => {
                  const row = event.currentTarget.parentElement;
                  setSelected(open ? null : s.key);
                  if (!open) requestAnimationFrame(() => row?.scrollIntoView({ block: "nearest" }));
                }}
              >
                <span className={cn(
                  "grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] font-medium",
                  s.done ? "bg-success text-white" : open ? "border border-primary text-brand-ink" : "border text-text-3",
                )}>
                  {s.done ? <><Check className="h-4 w-4" aria-hidden /><span className="sr-only">Listo</span></> : i + 1}
                </span>
                <span className={cn("flex-1 text-[14.5px] font-medium", s.done && (open ? "text-text-2" : "text-text-3"))}>{step.title}</span>
                {!s.done && step.minutes && (
                  <span className={cn("text-xs", open ? "text-text-2" : "text-text-3")}>{step.minutes} min</span>
                )}
                <ChevronRight aria-hidden className={cn("h-4 w-4 text-text-3", open && "rotate-90")} />
              </button>
              {open && (
                <div className="pb-4 pl-14 pr-4">
                  <p className="text-[13px] leading-5 text-text-2">{step.body || "Tu cuenta ya está activa."}</p>
                  {step.cta && step.href && (
                    <Link href={step.href} className="mt-3 inline-flex min-h-9 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90">
                      {s.done ? "Ver configuración" : step.cta}
                    </Link>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {state.extras.length > 0 && (
        <div className="border-t" data-onboarding-extras>
          <p className="px-4 pb-1 pt-3 text-[11.5px] font-semibold uppercase tracking-wide text-text-3">
            Opcional · para sacarle más jugo
          </p>
          <ul>
            {state.extras.map((x) => {
              const extra = ONBOARDING_EXTRA[x.key];
              return (
                <li key={x.key} data-onboarding-extra={x.key} data-done={x.done ? "true" : undefined}>
                  <Link
                    href={x.href ?? extra.href}
                    className="group flex items-center gap-3 px-4 py-2.5 hover:bg-subtle focus-visible:bg-subtle focus-visible:outline-none"
                  >
                    {x.done ? (
                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-success text-white">
                        <Check className="h-3 w-3" strokeWidth={2.6} aria-hidden />
                        <span className="sr-only">Listo:</span>
                      </span>
                    ) : (
                      <span className="h-5 w-5 shrink-0 rounded-full border border-dashed" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className={cn("block text-[13.5px] font-medium", x.done && "text-text-3 line-through")}>
                        {extra.title}
                      </span>
                      {!x.done && <span className="block text-[12.5px] leading-5 text-text-2">{extra.body}</span>}
                    </span>
                    {!x.done && (
                      <span className="inline-flex shrink-0 items-center text-[13px] font-medium text-brand-ink">
                        {extra.cta}
                        <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t bg-subtle px-4 py-2.5 text-[13px]">
        <button type="button" onClick={openTour} data-testid="onboarding-tour" className="font-medium text-brand-ink hover:underline">
          ▶ Recorrido de 1 minuto
        </button>
        {onHide && (
          <Link href="/ayuda" className="font-medium text-brand-ink hover:underline">
            Tutoriales
          </Link>
        )}
      </div>
    </section>
  );
}
