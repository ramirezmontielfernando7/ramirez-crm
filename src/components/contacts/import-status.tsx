"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useViewer } from "@/components/viewer-context";
import {
  CONTACT_IMPORT_FINISHED, CONTACT_IMPORT_STARTED, importPercent, isImportActive,
  type ImportProgress,
} from "@/lib/contact-import";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";
import type { ImportSummary } from "@/server/contacts-io/import";

const ResultDialog = dynamic(() => import("./import-dialog").then((mod) => mod.ImportResultDialog));
const dismissedKey = "dashfort:contact-import-dismissed";
const fmt = new Intl.NumberFormat("es-MX");
const number = (n: number) => fmt.format(n);

function statusText({ status, counts: c }: ImportProgress) {
  switch (status) {
    case "queued": return "Archivo recibido · En espera";
    case "retry": return "Reintentando la importación…";
    case "contacts": return `${c.pipelineTotal === null ? "" : "Paso 1 de 2 · "}Contactos: ${number(c.processed)} de ${number(c.total)}`;
    case "tags": return "Guardando etiquetas y consentimientos…";
    case "pipeline": return `Paso 2 de 2 · Pipeline: ${number(c.pipelineProcessed)} de ${number(c.pipelineTotal ?? 0)}`;
    case "done": return `${number(c.created)} nuevos · ${number(c.updated)} existentes · ${number(c.omitted)} omitidos`;
    case "failed": return "No se guardaron cambios. Vuelve a importar el archivo desde Contactos.";
  }
}

/** Vive en el cascarón del CRM. Cerrar el diálogo, cambiar de página o recargar no detiene la cola. */
export function ImportStatusBanner() {
  const allowed = useViewer().can("contacts.import");
  const [job, setJob] = useState<ImportProgress | null>(null);
  const [compact, setCompact] = useState(false);
  const [stale, setStale] = useState(false);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const activeId = useRef<string | null>(null);
  const dismissed = useRef<string | null>(null);

  useEffect(() => {
    if (!allowed) return;
    try { dismissed.current = localStorage.getItem(dismissedKey); } catch { /* almacenamiento restringido */ }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;
    let lastCompleted: string | null = null;
    const show = (next: ImportProgress | null) => {
      if (next?.id === dismissed.current) next = null;
      if ((next?.id ?? null) !== activeId.current) {
        setCompact(false);
        setSummary(null);
        setDetailError(null);
        setLoading(false);
      }
      activeId.current = next?.id ?? null;
      setJob(next);
      if (next?.status === "done" && lastCompleted !== next.id) {
        lastCompleted = next.id;
        window.dispatchEvent(new Event(CONTACT_IMPORT_FINISHED));
      }
    };
    const refresh = async () => {
      clearTimeout(timer);
      request?.abort();
      if (document.hidden) return;
      const ctrl = new AbortController();
      request = ctrl;
      const res = await fetchJson<{ job: ImportProgress | null }>("/api/contacts/import", {
        cache: "no-store", signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) { show(null); return; }
        setStale(true);
        timer = setTimeout(refresh, 5000);
        return;
      }
      setStale(false);
      show(res.data.job);
      if (res.data.job && isImportActive(res.data.job)) timer = setTimeout(refresh, 1000);
    };
    const started = (event: Event) => {
      const next = (event as CustomEvent<ImportProgress | undefined>).detail;
      if (next) show(next);
      void refresh();
    };
    void refresh();
    window.addEventListener(CONTACT_IMPORT_STARTED, started);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      request?.abort();
      window.removeEventListener(CONTACT_IMPORT_STARTED, started);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [allowed]);

  if (!allowed || !job) return null;
  const active = isImportActive(job);
  const failed = job.status === "failed";
  const percent = importPercent(job);
  const status = statusText(job);

  async function viewResult(id: string) {
    setLoading(true);
    setDetailError(null);
    const res = await fetchJson<{ summary: ImportSummary }>(
      `/api/contacts/import?result=${encodeURIComponent(id)}`, { cache: "no-store" }
    );
    if (id !== activeId.current) return;
    setLoading(false);
    if (!res.ok) setDetailError(res.error);
    else setSummary(res.data.summary);
  }

  function dismiss(id: string) {
    try { localStorage.setItem(dismissedKey, id); } catch { /* oculto al menos en esta sesión */ }
    dismissed.current = id;
    activeId.current = null;
    setJob(null);
    setSummary(null);
  }

  return (
    // Fuera del área que hace scroll: el aviso se ve flotante sin cubrir acciones ni el editor del chat.
    <div className="shrink-0 px-2.5 pb-2 pt-2.5 sm:px-4 sm:py-3">
      <aside
        aria-label="Importación de contactos"
        data-testid="contact-import-status"
        data-status={job.status}
        className={cn(
          "mx-auto rounded-[22px] border bg-surface px-2.5 shadow-md sm:px-3.5",
          compact && active ? "max-w-[28rem]" : "max-w-[46rem]"
        )}
      >
        <div className="flex min-h-14 items-center gap-2.5 py-1 sm:gap-3">
          <div className={cn(
            "h-8 w-8 shrink-0 items-center justify-center rounded-[11px] bg-brand-tint sm:h-9 sm:w-9",
            active ? "flex" : "hidden sm:flex"
          )}>
            {active ? <Upload aria-hidden className="h-4 w-4 text-brand-ink" /> :
              failed ? <AlertCircle aria-hidden className="h-4 w-4 text-danger-text" /> :
                <CheckCircle2 aria-hidden className="h-4 w-4 text-success-text" />}
          </div>
            <div className="min-w-0 flex-1 py-1">
              <div className="flex items-baseline justify-between gap-x-2 text-xs">
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <span role="status" className={failed ? "font-semibold text-danger-text" : "font-semibold"}>
                    {active ? "Importando en segundo plano" : failed ? "No se pudo importar" : "Importación terminada"}
                  </span>
                  {(!compact || !active) && <span className="tabular-nums text-text-2">{status}</span>}
                </div>
                {active && <span className="shrink-0 rounded-full bg-brand-tint px-1.5 font-semibold leading-5 tabular-nums text-brand-ink sm:px-2">{percent}%<span className="hidden sm:inline"> total</span></span>}
              </div>
              {active && (
                <div
                  role="progressbar" aria-label="Avance total de la importación" aria-valuemin={0} aria-valuemax={100}
                  aria-valuenow={percent} aria-valuetext={`${percent} %. ${status}`}
                  className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-brand-soft"
                >
                  <div
                    className="h-full rounded-full bg-brand transition-[width] duration-300 motion-reduce:transition-none"
                    style={{ width: `${percent}%` }}
                  />
                </div>
              )}
              {stale && active && <p role="status" className="mt-1 text-xs text-warning-text">Reconectando para actualizar el avance…</p>}
              {detailError && <p role="alert" className="text-xs text-danger-text">{detailError}</p>}
            </div>
            {active ? (
              <Button
                variant="ghost" size="icon" className="h-11 w-11 shrink-0"
                aria-label={compact ? "Mostrar detalles del avance" : "Minimizar avance"}
                aria-expanded={!compact} onClick={() => setCompact((v) => !v)}
              >
                {compact ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
              </Button>
            ) : (
              <div className="flex shrink-0 items-center">
                {!failed && (
                  <Button variant="ghost" size="sm" className="h-11 px-1.5 text-brand-ink sm:px-3" disabled={loading}
                    onClick={() => void viewResult(job.id)}>{loading ? "Abriendo…" : "Ver resumen"}</Button>
                )}
                <Button variant="ghost" size="icon" className="h-11 w-11" aria-label="Descartar aviso" onClick={() => dismiss(job.id)}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        {summary && <ResultDialog summary={summary} pipelineRequested={job.counts.pipelineTotal !== null} onClose={() => setSummary(null)} />}
      </aside>
    </div>
  );
}
