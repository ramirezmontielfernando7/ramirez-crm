"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, CirclePause, ContactRound, History, ListChecks, Trash2, X } from "lucide-react";
import { BULK_ACTIONS, BULK_LABELS, type BulkAction, type BulkOptions, type BulkPreview, type BulkRequest, type BulkScope } from "@/lib/contact-bulk";
import { fetchJson, jsonInit } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { BulkAssign, type Distribution } from "./bulk-assign";
import { Input } from "@/components/ui/input";

const names = { batch: "Carga", tag: "Etiqueta", selection: "Selección", history: "Recuperar" };
const icons = { pause: CirclePause, trashLead: Trash2, trashContact: ContactRound };
const fmt = (n: number) => n.toLocaleString("es-MX");
const date = (v: string) => new Date(v).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" });

export function BulkDialog({ selected, initialTag, onClose, onSaved, distribution }: {
  distribution?: Distribution;
  selected: string[];
  initialTag: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [assigning, setAssigning] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [options, setOptions] = useState<BulkOptions | null>(null);
  const [mode, setMode] = useState<BulkScope["kind"]>(selected.length ? "selection" : initialTag ? "tag" : "batch");
  const [id, setId] = useState(initialTag);
  const [action, setAction] = useState<BulkAction>("pause");
  const [review, setReview] = useState<{ request: BulkRequest; preview: BulkPreview } | null>(null);
  const [confirmed, setConfirmed] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    let live = true;
    void fetchJson<BulkOptions>("/api/contacts/bulk").then((response) => {
      if (!live) return;
      if (response.ok) setOptions(response.data);
      else setError(response.error);
    });
    return () => { live = false; el?.close(); };
  }, []);

  const history = options?.history.find((h) => h.id === id);
  const undo = mode === "history";
  const chosen = undo && history ? history.action : action;
  const heading = undo ? BULK_LABELS[chosen].undo : BULK_LABELS[chosen].title;
  const preview = review?.preview;
  const back = () => { setReview(null); setConfirmed(""); setError(""); };

  async function inspect() {
    if (busy) return;
    setBusy(true);
    setError("");
    const scope: BulkScope = mode === "selection" ? { kind: mode, ids: selected } : { kind: mode, id };
    const request = { scope, action: chosen };
    const res = await fetchJson<BulkPreview>("/api/contacts/bulk", jsonInit("POST", { step: "preview", ...request }));
    if (res.ok) setReview({ request, preview: res.data });
    else setError(res.error);
    setBusy(false);
  }

  async function save() {
    if (busy || !review || !review.preview.eligible || confirmed.trim() !== review.preview.phrase) return;
    setBusy(true);
    setError("");
    const res = await fetchJson<{ affected: number }>("/api/contacts/bulk", jsonInit("POST", {
      step: "apply", ...review.request, ticket: review.preview.ticket, confirm: confirmed.trim(),
    }));
    if (res.ok) {
      setResult(res.data.affected);
      onSaved();
    } else {
      back();
      setError(res.status === 0 ? "Sin conexión. Antes de repetir, revisa Recuperar para saber si ya se aplicó." : res.error);
    }
    setBusy(false);
  }

  return (
    <dialog ref={dialog} aria-labelledby="bulk-title" onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}
      className="fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-[560px] overflow-y-auto rounded-2xl border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/40">
      <div className="flex items-center gap-3 border-b px-4 py-3 sm:px-6">
        <span className="rounded-xl bg-brand-tint p-2 text-brand-text"><ListChecks className="h-5 w-5" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <h2 id="bulk-title" className="text-base font-semibold">{result !== null ? "Cambio guardado" : preview ? "Revisar antes de aplicar" : "Gestión masiva"}</h2>
          <p className="text-xs text-muted-foreground">{preview ? heading : "Contactos y prospectos"}</p>
        </div>
        <Button variant="ghost" size="icon" disabled={busy} aria-label="Cerrar" onClick={onClose}><X className="h-4 w-4" /></Button>
      </div>
      <div className="space-y-4 p-4 text-sm sm:p-6">
        {error && <p role="alert" className="rounded-lg bg-danger-tint p-3 text-danger-text">{error}</p>}
        {distribution && options && result === null && !preview && !assigning && (
          <Button className="w-full" onClick={() => { setError(""); setAssigning(true); }}>Asignar a asesores</Button>
        )}
        {assigning && distribution && options ? (
          <BulkAssign {...distribution} options={options} selected={selected} busy={busy} setBusy={setBusy}
            onBack={() => setAssigning(false)} onSaved={onSaved} onClose={onClose} />
        ) : result !== null ? (
          <div role="status" className="space-y-3">
            <div className="flex items-center gap-2 font-semibold text-brand-text"><Check className="h-5 w-5" /> {fmt(result)} registros actualizados</div>
            <p className="text-muted-foreground">{undo ? "Se revirtió esta acción. Otras pausas, archivos y bajas se conservan." : "Puedes deshacerlo en Gestión masiva → Recuperar, aunque cambien las etiquetas."}</p>
          </div>
        ) : preview ? (
          <>
            <div className="break-words font-medium">{preview.label}</div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              {([["En el grupo", preview.matched], ["Cambiarán", preview.eligible], ["Sin cambios", preview.matched - preview.eligible]] as const).map(([label, n], i) =>
                <div key={label} className={cn("rounded-xl p-2.5 sm:p-3", i === 1 ? "bg-brand-tint text-brand-text" : "bg-muted")}>
                  {label}<strong className="mt-1 block text-lg font-semibold tabular-nums">{fmt(n)}</strong>
                </div>
              )}
            </div>
            <div className="space-y-1 text-[13px] text-muted-foreground">
              {preview.existing > 0 && <p>Se protegen {fmt(preview.existing)} contactos que ya existían.</p>}
              {preview.shared > 0 && <p>Se protegen {fmt(preview.shared)} contactos incluidos en otra carga.</p>}
              {preview.noLead > 0 && <p>{fmt(preview.noLead)} sin ficha de prospecto.</p>}
              {preview.unchanged > 0 && <p>{fmt(preview.unchanged)} ya en papelera o deshabilitados.</p>}
              {chosen === "trashContact" && <p>Fichas vinculadas a los contactos que cambiarán: {fmt(preview.leads)}.</p>}
            </div>
            {!!preview.eligible && <>
              <div className="rounded-xl border px-3 py-2.5 text-[13px]">
                <div className="mb-1 font-medium">Algunos de los afectados</div>
                {preview.sample.map((name, i) => <div key={i} className="truncate text-muted-foreground">{name}</div>)}
              </div>
              <p className="text-[13px]">{undo ? "Solo se deshace la acción elegida. Se respetan otras pausas y los consentimientos. Los registros activos podrían volver a participar en campañas." : BULK_LABELS[chosen].description}</p>
              {mode === "tag" && <p className="text-[13px] font-medium">Afecta a todos los elegibles de la etiqueta, aunque provengan de otras cargas.</p>}
              <label className="block space-y-2">
                <span>Para confirmar, escribe <strong className="select-all font-mono">{preview.phrase}</strong></span>
                <Input aria-label="Confirmación" value={confirmed} disabled={busy} autoComplete="off" onChange={(e) => setConfirmed(e.target.value)} />
              </label>
            </>}
            {!preview.eligible && <p role="status">No hay registros que cambiar. Elige otra acción o grupo.</p>}
          </>
        ) : options ? (
          <>
            <div className="grid grid-cols-4 gap-0.5 rounded-xl bg-muted p-1">
              {(["batch", "tag", "selection", "history"] as const).map((key) =>
                <button key={key} type="button" aria-pressed={mode === key}
                  className={cn("min-h-10 rounded-lg text-xs font-medium sm:text-sm", mode === key ? "bg-card text-brand-text shadow-sm" : "text-muted-foreground")}
                  disabled={busy} onClick={() => { setMode(key); setId(key === "tag" ? initialTag : ""); setError(""); }}>
                  {names[key]}
                </button>
              )}
            </div>
            {mode === "selection" ? (
              <p>{selected.length ? `${fmt(selected.length)} contactos seleccionados en la lista.` : "Marca uno o más contactos en la lista y vuelve a abrir Gestión masiva."}</p>
            ) : (
              <label className="block space-y-2">
                <span className="font-medium">{undo ? "Cambio que quieres deshacer" : mode === "tag" ? "Etiqueta de contactos" : "Base importada"}</span>
                <select className="block h-11 w-full min-w-0 truncate rounded-lg border border-input bg-card px-2 text-sm" aria-label={names[mode]}
                  disabled={busy} value={id} onChange={(e) => setId(e.target.value)}>
                  <option value="">{undo ? "Selecciona una acción…" : mode === "tag" ? "Selecciona una etiqueta…" : "Selecciona una carga…"}</option>
                  {mode === "batch" && options.batches.map((b) => <option key={b.id} value={b.id}>{b.fileName} · {date(b.createdAt)} · {fmt(b.createdCount)} nuevos de {fmt(b.memberCount)} · {b.id.slice(-6)}</option>)}
                  {mode === "tag" && options.tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  {undo && options.history.map((h) => <option key={h.id} value={h.id}>{BULK_LABELS[h.action].undo} · {h.label} · {date(h.createdAt)} · {fmt(h.affected)}</option>)}
                </select>
                <span className="block text-xs leading-relaxed text-muted-foreground">
                  {mode === "batch" ? "Solo altas exclusivas de esa carga. Para archivos anteriores, usa una etiqueta manual o selecciona los contactos." :
                    mode === "tag" ? "Incluye todas las páginas de la etiqueta, sin otros filtros. Para deshacer un archivo, usa Carga." :
                      !options.history.length ? "No hay acciones pendientes de recuperar." : "Se recuperan solo los registros que conservan ese cambio."}
                </span>
              </label>
            )}
            {!undo && <fieldset className="space-y-2" disabled={busy}>
              <legend className="mb-2 font-medium">¿Qué quieres hacer?</legend>
              {BULK_ACTIONS.map((key) => {
                const Icon = icons[key];
                return <label key={key} className={cn("flex cursor-pointer items-start gap-2.5 rounded-xl border p-3", action === key && "border-brand bg-brand-tint")}>
                  <input className="mt-1 accent-brand" type="radio" name="action" value={key} checked={action === key} onChange={() => setAction(key)} />
                  <span className="flex-1"><span className="block font-medium">{BULK_LABELS[key].title}</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{BULK_LABELS[key].description}</span></span>
                  <Icon aria-hidden className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
                </label>;
              })}
            </fieldset>}
            <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground"><History className="h-4 w-4 shrink-0" aria-hidden />Los cambios son reversibles. No se envían mensajes ni se borran conversaciones.</p>
          </>
        ) : !error ? <p role="status">Cargando opciones…</p> : null}
      </div>
      {!assigning && <div className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3 sm:px-6">
        {result !== null ? <Button onClick={onClose}>Listo</Button> : preview ? (
          <>
            <Button variant="outline" disabled={busy} onClick={back}><ArrowLeft className="mr-1.5 h-4 w-4" />Volver</Button>
            {!!preview.eligible && <Button variant={chosen !== "pause" && !undo ? "destructive" : "default"}
              disabled={busy || confirmed.trim() !== preview.phrase} onClick={() => void save()}>
              {busy ? "Guardando…" : undo ? "Restaurar" : chosen === "pause" ? "Deshabilitar" : "Mover a papelera"}
            </Button>}
          </>
        ) : (
          <>
            <Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button disabled={!options || busy || (mode === "selection" ? !selected.length : !id)}
              onClick={() => void inspect()}>{busy ? "Revisando…" : "Ver resumen"}</Button>
          </>
        )}
      </div>}
    </dialog>
  );
}
