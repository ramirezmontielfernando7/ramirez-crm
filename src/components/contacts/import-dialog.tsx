"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { nanoid } from "nanoid";
import { toCsv } from "@/lib/csv";
import { fetchJson } from "@/lib/fetch-json";
import type { ConsentAnswer, OptOutPreview, OptOutTreatment } from "@/lib/import-consent";
import { ConsentQuestion, ConsentResultLine, OptOutPanel } from "@/components/import-consent";
import { useViewer } from "@/components/viewer-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { CONTACT_IMPORT_STARTED, type ImportProgress } from "@/lib/contact-import";
import type { ImportSummary } from "@/server/contacts-io/import";

type Preview = { totalRows: number; valid: number; failed: number; emptyRows: number; optOut: OptOutPreview };

/** Debe coincidir con IMPORT_MAX_BYTES del servidor (se revisa antes de subir). */
const MAX_BYTES = 5 * 1024 * 1024;
const fmt = new Intl.NumberFormat("es-MX");

const EXAMPLE = toCsv(
  ["nombre", "teléfono", "fuente", "etiquetas"],
  [
    ["Ana López", "5215512345678", "referido", "VIP, Promo marzo"],
    ["Beto Ruiz", "+52 1 33 1234 5678", "", ""],
  ]
);

function download(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * 021 — Importar contactos desde CSV. Antes de la vista previa se pregunta si
 * los contactos aceptaron recibir WhatsApp (obligatorio); la vista previa dice
 * cuántos ya pidieron no recibir y qué hacer con ellos. El resultado dice
 * exactamente qué pasó: creados, actualizados, cómo quedó el consentimiento y
 * el detalle de cada fila que no entró (descargable).
 */
export function ImportDialog({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [tagName, setTagName] = useState("");
  const [createLeads, setCreateLeads] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef<string | null>(null);
  const uploading = useRef(false);
  const [answer, setAnswer] = useState<ConsentAnswer | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [treatment, setTreatment] = useState<OptOutTreatment | null>(null);
  const canOverride = useViewer().can("contacts.consent_override");

  function tooBig(f: File): boolean {
    if (f.size <= MAX_BYTES) return false;
    setError(`El archivo pesa ${(f.size / 1024 / 1024).toFixed(1)} MB; el máximo es 5 MB. Divídelo en varios.`);
    return true;
  }

  async function runPreview(f: File) {
    if (tooBig(f)) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.set("file", f);
    const res = await fetchJson<{ preview: Preview }>("/api/contacts/import/preview", { method: "POST", body: form });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPreview(res.data.preview);
    setTreatment(null);
  }

  function pick(f: File | null) {
    requestId.current = null;
    setFile(f);
    setPreview(null);
    setTreatment(null);
    setError(null);
    // No arrastrar la declaración de consentimiento de otra base.
    setAnswer(null);
  }

  function answerConsent(a: ConsentAnswer) {
    requestId.current = null;
    const first = answer === null;
    setAnswer(a);
    if (first && file && !preview) void runPreview(file);
  }

  const needsTreatment = (preview?.optOut.count ?? 0) > 0;
  const canImport = !!file && !!answer && !!preview && preview.valid > 0 && (!needsTreatment || !!treatment) && !busy;

  async function upload() {
    if (!canImport || !file || !answer || uploading.current || tooBig(file)) return;
    uploading.current = true;
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.set("file", file);
    if (tagName.trim()) form.set("tagName", tagName.trim());
    form.set("createLeads", String(createLeads));
    form.set("consentAnswer", answer);
    form.set("optOutTreatment", treatment ?? "respect");
    form.set("background", "true");
    requestId.current ??= nanoid();
    form.set("requestId", requestId.current);
    const res = await fetchJson<{ job: ImportProgress }>("/api/contacts/import", { method: "POST", body: form });
    uploading.current = false;
    setBusy(false);
    if (!res.ok) {
      // Si se perdió la respuesta, pregunta al servidor antes de sugerir un reenvío.
      window.dispatchEvent(new Event(CONTACT_IMPORT_STARTED));
      setError(res.error);
      return;
    }
    window.dispatchEvent(new CustomEvent(CONTACT_IMPORT_STARTED, { detail: res.data.job }));
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-overlay p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Importar contactos"
    >
      <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-lg border bg-popover p-5 shadow-xl">
        <div className="mb-4 flex items-baseline justify-between gap-2">
          <h3 className="font-semibold">Importar contactos</h3>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy && !!preview}>
            Cerrar
          </Button>
        </div>

        <div className="space-y-4">
          <div className="rounded-md border bg-subtle p-3 text-xs leading-relaxed text-text-2">
            <p>
              Sube una hoja con la columna <b>teléfono</b> (con
              código de país, por ejemplo 52 para México). El nombre es opcional. Si falta, usaremos el teléfono hasta recibir un nombre real. Si quieres, agrega <b>etiquetas</b>{" "}
              (separadas por comas) y <b>fuente</b> (de dónde salió el contacto). Lo más fácil es
              descargar el ejemplo y llenarlo.
            </p>
            <p className="mt-2">
              Antes de importar te preguntaremos si estos contactos aceptaron recibir WhatsApp. Un
              contacto que ya existe conserva su nombre; si pidió no recibir mensajes, eliges qué
              hacer con él.
            </p>
            <button
              type="button"
              className="mt-2 inline-flex items-center gap-1 font-medium text-brand-text underline underline-offset-2"
              onClick={() => download("ejemplo-contactos.csv", EXAMPLE)}
            >
              <Download className="h-3.5 w-3.5" /> Descargar ejemplo
            </button>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="import-file">Archivo CSV (hasta 5 MB y 20,000 filas)</Label>
            <label
              htmlFor="import-file"
              className="flex h-9 cursor-pointer items-center gap-2 rounded-md border bg-background px-3 text-sm hover:bg-subtle focus-within:ring-2 focus-within:ring-ring"
            >
              <Upload className="h-4 w-4 shrink-0 text-text-3" aria-hidden />
              <span className={file ? "truncate" : "truncate text-text-3"}>
                {file ? file.name : "Elegir archivo…"}
              </span>
              <input
                id="import-file"
                type="file"
                accept=".csv,.txt,text/csv"
                disabled={busy}
                className="sr-only"
                onChange={(e) => pick(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>

          {file && <ConsentQuestion value={answer} onChange={answerConsent} disabled={busy} />}

          {busy && !preview && <p className="text-sm text-muted-foreground">Leyendo el archivo…</p>}
          {preview && (
            <div className="space-y-2" data-testid="import-preview">
              <p className="text-sm">
                <b>{preview.valid.toLocaleString("es-MX")}</b> contactos válidos (nuevos o existentes)
                {preview.failed > 0 && (
                  <span className="text-danger-text"> · {preview.failed} fila(s) no se importarán</span>
                )}
                {preview.emptyRows > 0 ? ` · ${preview.emptyRows} vacía(s)` : ""}.
              </p>
              <OptOutPanel
                preview={preview.optOut}
                value={treatment}
                onChange={(value) => { requestId.current = null; setTreatment(value); }}
                canOverride={canOverride}
                disabled={busy}
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="import-tag">Etiqueta para esta base</Label>
            <Input
              id="import-tag"
              value={tagName}
              disabled={busy}
              maxLength={60}
              onChange={(e) => { requestId.current = null; setTagName(e.target.value); }}
              placeholder={file ? `Import: ${file.name}` : "Import: nombre-del-archivo.csv"}
            />
            <p className="text-[11px] text-text-3">
              Todos los contactos del archivo la llevarán, para saber después de qué base vinieron.
            </p>
          </div>

          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1 accent-primary"
              checked={createLeads}
              disabled={busy}
              onChange={(e) => { requestId.current = null; setCreateLeads(e.target.checked); }}
            />
            <span>
              Crear una oportunidad en el embudo para cada contacto nuevo
              <span className="block text-[11px] text-text-3">
                Al desactivar esta opción, se importan los contactos sin crear oportunidades.
              </span>
            </span>
          </label>

          {error && (
            <p role="alert" className="rounded-md border border-danger-soft bg-danger-tint px-3 py-2 text-sm text-danger-text">
              {error}
            </p>
          )}

          <p className="text-xs text-text-2" role="status">
            {busy && preview ? "Recibiendo el archivo. Espera la confirmación antes de cerrar…"
              : "Una vez recibido el archivo, podrás seguir trabajando. El avance aparecerá arriba, en cualquier sección."}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" disabled={busy && !!preview} onClick={onClose}>
              Cancelar
            </Button>
            <Button disabled={!canImport} onClick={() => void upload()} data-testid="import-submit">
              <Upload className="mr-1.5 h-4 w-4" />
              {busy ? (preview ? "Enviando…" : "Leyendo…") : "Importar"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ImportResultDialog({ summary, pipelineRequested, onClose }: {
  summary: ImportSummary;
  pipelineRequested: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);

  function downloadIssues() {
    const rows = [
      ...summary.failures.map((f) => [f.line, f.name, f.phone, "No se importó", f.reason]),
      ...summary.warnings.map((w) => [w.line, w.name, w.phone, "Importado con aviso", w.reason]),
    ].sort((a, b) => Number(a[0]) - Number(b[0]));
    download(
      `errores-importacion-${new Date().toISOString().slice(0, 10)}.csv`,
      toCsv(["linea", "name", "phone", "resultado", "motivo"], rows)
    );
  }

  return (
    <dialog
      ref={dialog}
      aria-label="Resultado de la importación"
      onCancel={onClose}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-lg border bg-popover p-5 text-foreground shadow-xl backdrop:bg-overlay"
    >
      <h3 className="mb-4 font-semibold">Resultado de la importación</h3>
      <div className="space-y-4 break-words" data-testid="import-summary">
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="min-w-0 rounded-md border p-1.5 sm:p-3">
            <p className="text-lg font-bold tabular-nums sm:text-xl">{fmt.format(summary.created)}</p>
            <p className="text-xs text-muted-foreground">creados</p>
          </div>
          <div className="min-w-0 rounded-md border p-1.5 sm:p-3">
            <p className="text-lg font-bold tabular-nums sm:text-xl">{fmt.format(summary.updated)}</p>
            <p className="text-xs text-muted-foreground">ya existían</p>
          </div>
          <div className="min-w-0 rounded-md border p-1.5 sm:p-3">
            <p className={summary.failed > 0 ? "text-lg font-bold tabular-nums sm:text-xl text-danger-text" : "text-lg font-bold tabular-nums sm:text-xl"}>
              {fmt.format(summary.failed)}
            </p>
            <p className="text-xs text-muted-foreground">no se importaron</p>
          </div>
        </div>
        <ConsentResultLine consent={summary.consent} />
        <p className="text-sm text-text-2">
          {fmt.format(summary.totalRows)} fila(s) leídas
          {summary.emptyRows > 0 ? `, ${summary.emptyRows} vacía(s) ignorada(s)` : ""}. Etiqueta:{" "}
          <b>{summary.tag.name}</b>.
          {summary.leadsCreated > 0 ? ` ${fmt.format(summary.leadsCreated)} prospecto(s) creados en el Pipeline.` : ""}
        </p>

        {pipelineRequested && summary.leadsCreated < summary.created && (
          <p className="text-sm text-warning-text">
            Contactos nuevos sin oportunidad: {summary.created - summary.leadsCreated}. Revisa las etapas abiertas del embudo.
          </p>
        )}
        {(summary.failures.length > 0 || summary.warnings.length > 0) && (
          <div className="space-y-2">
            <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2 text-xs">
              {summary.failures.slice(0, 50).map((f) => (
                <li key={`f${f.line}`}>
                  <span className="font-medium">Línea {f.line}</span>
                  {f.name ? ` (${f.name})` : ""}: <span className="text-danger-text">{f.reason}</span>
                </li>
              ))}
              {summary.warnings.slice(0, 20).map((w) => (
                <li key={`w${w.line}`}>
                  <span className="font-medium">Línea {w.line}</span>
                  {w.name ? ` (${w.name})` : ""}: <span className="text-warning-text">{w.reason}</span>
                </li>
              ))}
            </ul>
            <Button variant="outline" size="sm" className="h-11" onClick={downloadIssues}>
              <Download className="mr-1.5 h-4 w-4" /> Descargar detalle ({summary.failures.length + summary.warnings.length})
            </Button>
          </div>
        )}

        <div className="flex justify-end">
          <Button onClick={onClose} className="h-11">Listo</Button>
        </div>
      </div>
    </dialog>
  );
}
