"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ClipboardList, Copy, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PageShell } from "@/components/ui/page-shell";
import { fetchJson, jsonInit } from "@/lib/fetch-json";
import { FIELD_TYPES, FIELD_TYPE_LABEL, MAX_FIELDS, SOURCE_OPTIONS, type FormDto, type FormField, type SubmissionDto } from "@/lib/forms";

type Stage = { id: string; name: string };
type Draft = {
  id: string | null;
  name: string;
  title: string;
  description: string;
  fields: (FormField & { optionsText: string })[];
  buttonText: string;
  successMessage: string;
  consentText: string;
  stageId: string;
  source: FormDto["source"];
  active: boolean;
};

const emptyDraft = (): Draft => ({
  id: null,
  name: "",
  title: "Déjanos tus datos y te contactamos",
  description: "",
  fields: [],
  buttonText: "Enviar",
  successMessage: "¡Gracias! Te contactamos muy pronto.",
  consentText: "",
  stageId: "",
  source: "otro",
  active: true,
});

const draftOf = (f: FormDto): Draft => ({
  id: f.id,
  name: f.name,
  title: f.title,
  description: f.description ?? "",
  fields: f.fields.map((x) => ({ ...x, optionsText: (x.options ?? []).join("\n") })),
  buttonText: f.buttonText,
  successMessage: f.successMessage,
  consentText: f.consentText ?? "",
  stageId: f.stageId ?? "",
  source: f.source,
  active: f.active,
});

/** 053 — Formularios web: crear, compartir y ver los envíos. */
export function FormsClient({ canManage }: { canManage: boolean }) {
  const [forms, setForms] = useState<FormDto[] | null>(null);
  const [stages, setStages] = useState<Stage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [submissions, setSubmissions] = useState<SubmissionDto[] | null>(null);

  const load = useCallback(async () => {
    const r = await fetchJson<{ forms: FormDto[]; stages: Stage[] }>("/api/forms");
    if (r.ok) {
      setForms(r.data.forms);
      setStages(r.data.stages);
      setError(null);
    } else setError(r.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    const body = {
      name: draft.name,
      title: draft.title,
      description: draft.description || null,
      fields: draft.fields.map(({ optionsText, ...f }) => ({
        ...f,
        ...(f.type === "select" ? { options: optionsText.split("\n").map((o) => o.trim()).filter(Boolean) } : {}),
      })),
      buttonText: draft.buttonText,
      successMessage: draft.successMessage,
      consentText: draft.consentText || null,
      stageId: draft.stageId || null,
      source: draft.source,
      active: draft.active,
    };
    const r = await fetchJson(draft.id ? `/api/forms/${draft.id}` : "/api/forms", jsonInit(draft.id ? "PATCH" : "POST", body));
    setSaving(false);
    if (!r.ok) return setError(r.error);
    setDraft(null);
    await load();
  }

  async function toggle(f: FormDto) {
    const r = await fetchJson(`/api/forms/${f.id}`, jsonInit("PATCH", { ...bodyOf(f), active: !f.active }));
    if (!r.ok) setError(r.error);
    await load();
  }

  async function remove(f: FormDto) {
    if (!window.confirm(`¿Borrar «${f.name}»? Se borran sus envíos; los contactos que ya entraron se quedan.`)) return;
    const r = await fetchJson(`/api/forms/${f.id}`, { method: "DELETE" });
    if (!r.ok) setError(r.error);
    await load();
  }

  async function view(f: FormDto) {
    if (viewing === f.id) return setViewing(null);
    setViewing(f.id);
    setSubmissions(null);
    const r = await fetchJson<{ submissions: SubmissionDto[] }>(`/api/forms/${f.id}/submissions`);
    if (r.ok) setSubmissions(r.data.submissions);
    else setError(r.error);
  }

  async function copy(f: FormDto) {
    try {
      await navigator.clipboard.writeText(f.url);
      setCopied(f.id);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setError("No se pudo copiar el enlace. Selecciónalo y cópialo manualmente.");
    }
  }

  const setField = (i: number, patch: Partial<Draft["fields"][number]>) =>
    setDraft((d) => d && { ...d, fields: d.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });

  return (
    <PageShell
      pillar="campaigns"
      title="Formularios"
      icon={ClipboardList}
      actions={
        canManage && !draft ? (
          <Button onClick={() => setDraft(emptyDraft())} data-testid="forms-new">
            <Plus className="h-4 w-4" aria-hidden /> Nuevo formulario
          </Button>
        ) : undefined
      }
    >
      <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-6 sm:px-0">
        <p className="text-sm text-text-2">
          Crea un formulario y comparte su enlace en tu sitio, redes o anuncios. Elige en qué etapa del embudo recibir las oportunidades.
        </p>
        {error && (
          <p className="text-sm text-danger-text" role="alert">
            {error}
          </p>
        )}

        {draft && (
          <section className="space-y-4 rounded-xl border bg-card p-4" data-testid="form-editor">
            <h2 className="text-[15px] font-semibold">{draft.id ? "Editar formulario" : "Nuevo formulario"}</h2>
            <div className="space-y-1.5">
              <Label htmlFor="fe-name">Nombre (solo lo ves tú)</Label>
              <Input id="fe-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={80} placeholder="Ej. Página de inicio" data-testid="form-editor-name" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fe-title">Título que ve la persona</Label>
              <Input id="fe-title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} maxLength={100} data-testid="form-editor-title" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fe-desc">Texto de apoyo (opcional)</Label>
              <Textarea id="fe-desc" rows={2} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} maxLength={400} />
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">Preguntas</p>
              <p className="text-xs text-text-3">Nombre y WhatsApp siempre se piden. Agrega las que necesites.</p>
              {draft.fields.map((f, i) => (
                <div key={f.key} className="space-y-2 rounded-lg border p-3" data-testid={`form-editor-field-${i}`}>
                  <div className="flex flex-wrap gap-2">
                    <Input className="min-w-0 flex-1" value={f.label} onChange={(e) => setField(i, { label: e.target.value })} maxLength={80} placeholder="Pregunta" aria-label="Pregunta" data-testid={`form-editor-field-label-${i}`} />
                    <select value={f.type} onChange={(e) => setField(i, { type: e.target.value as FormField["type"] })} className="h-10 rounded-md border bg-surface px-2 text-sm" aria-label="Tipo de pregunta">
                      {FIELD_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {FIELD_TYPE_LABEL[t]}
                        </option>
                      ))}
                    </select>
                    <Button variant="ghost" size="sm" onClick={() => setDraft({ ...draft, fields: draft.fields.filter((_, j) => j !== i) })} aria-label="Quitar pregunta">
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </Button>
                  </div>
                  {f.type === "select" && <Textarea rows={3} value={f.optionsText} onChange={(e) => setField(i, { optionsText: e.target.value })} placeholder={"Una opción por línea\nEj. Cotización\nInformes"} aria-label="Opciones" />}
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} /> Obligatoria
                  </label>
                </div>
              ))}
              {draft.fields.length < MAX_FIELDS && (
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="form-editor-add-field"
                  onClick={() => {
                    let n = draft.fields.length + 1;
                    while (draft.fields.some((f) => f.key === `p${n}`)) n++;
                    setDraft({ ...draft, fields: [...draft.fields, { key: `p${n}`, label: "", type: "text", required: false, optionsText: "" }] });
                  }}
                >
                  <Plus className="h-4 w-4" aria-hidden /> Agregar pregunta
                </Button>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="fe-btn">Texto del botón</Label>
                <Input id="fe-btn" value={draft.buttonText} onChange={(e) => setDraft({ ...draft, buttonText: e.target.value })} maxLength={30} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fe-stage">Etapa inicial de la oportunidad</Label>
                <select id="fe-stage" value={draft.stageId} onChange={(e) => setDraft({ ...draft, stageId: e.target.value })} className="h-10 w-full rounded-md border bg-surface px-2 text-sm">
                  <option value="">La primera etapa</option>
                  {stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fe-source">Fuente del contacto</Label>
                <select id="fe-source" value={draft.source} onChange={(e) => setDraft({ ...draft, source: e.target.value as Draft["source"] })} className="h-10 w-full rounded-md border bg-surface px-2 text-sm">
                  {SOURCE_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fe-ok">Mensaje al enviar</Label>
              <Input id="fe-ok" value={draft.successMessage} onChange={(e) => setDraft({ ...draft, successMessage: e.target.value })} maxLength={200} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fe-consent">Casilla de permiso para escribirle por WhatsApp (opcional)</Label>
              <Input id="fe-consent" value={draft.consentText} onChange={(e) => setDraft({ ...draft, consentText: e.target.value })} maxLength={300} placeholder="Acepto recibir mensajes por WhatsApp" />
              <p className="text-xs text-text-3">Si escribes este texto, el formulario mostrará una casilla de consentimiento. Los contactos que la marquen podrán incluirse en campañas. Si la casilla queda sin marcar o no configuras el texto, el consentimiento quedará sin confirmar.</p>
            </div>
            <div className="flex gap-2">
              <Button onClick={() => void save()} disabled={saving || !draft.name.trim() || !draft.title.trim()} data-testid="form-editor-save">
                {saving ? "Guardando…" : "Guardar"}
              </Button>
              <Button variant="outline" onClick={() => setDraft(null)}>
                Cancelar
              </Button>
            </div>
          </section>
        )}

        {forms === null && !error && <p className="text-sm text-text-2">Cargando…</p>}
        {forms?.length === 0 && !draft && (
          <EmptyState icon={ClipboardList} title="Aún no tienes formularios" description={canManage ? "Crea el primero y comparte su link." : undefined} />
        )}
        <ul className="space-y-3">
          {forms?.map((f) => (
            <li key={f.id} className="rounded-xl border bg-card p-4" data-testid={`form-${f.id}`} data-active={f.active}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words text-[15px] font-semibold">{f.name}</p>
                  <p className="text-xs text-text-3">
                    {f.active ? "Activo" : "Apagado"} · {f.submissions === 1 ? "1 envío" : `${f.submissions} envíos`}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => void copy(f)} data-testid={`form-copy-${f.id}`}>
                    <Copy className="h-3.5 w-3.5" aria-hidden /> {copied === f.id ? "¡Copiado!" : "Copiar link"}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void view(f)} data-testid={`form-view-${f.id}`}>
                    Envíos
                  </Button>
                  {canManage && (
                    <>
                      <Button variant="outline" size="sm" onClick={() => setDraft(draftOf(f))}>
                        Editar
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => void toggle(f)} data-testid={`form-toggle-${f.id}`}>
                        {f.active ? "Apagar" : "Encender"}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => void remove(f)} aria-label={`Borrar ${f.name}`}>
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </Button>
                    </>
                  )}
                </div>
              </div>
              <p className="mt-2 break-all rounded-md bg-subtle px-2 py-1 text-xs text-text-2" data-testid={`form-url-${f.id}`}>
                {f.url}
              </p>
              {viewing === f.id && (
                <div className="mt-3 border-t pt-3" data-testid={`form-submissions-${f.id}`}>
                  {submissions === null ? (
                    <p className="text-sm text-text-2">Cargando…</p>
                  ) : submissions.length === 0 ? (
                    <p className="text-sm text-text-2">Este formulario aún no tiene envíos.</p>
                  ) : (
                    <ul className="space-y-2">
                      {submissions.map((s) => (
                        <li key={s.id} className="rounded-md border p-2 text-sm">
                          <p className="text-xs text-text-3">{new Date(s.createdAt).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" })}</p>
                          {Object.entries(s.answers).map(([k, v]) => (
                            <p key={k} className="break-words">
                              <span className="text-text-3">{k}: </span>
                              {v}
                            </p>
                          ))}
                          {s.contactId && (
                            <Link href={`/inbox?contact=${s.contactId}`} className="mt-1 inline-block text-xs underline">
                              Abrir contacto
                            </Link>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </PageShell>
  );
}

function bodyOf(f: FormDto) {
  return {
    name: f.name,
    title: f.title,
    description: f.description,
    fields: f.fields,
    buttonText: f.buttonText,
    successMessage: f.successMessage,
    consentText: f.consentText,
    stageId: f.stageId,
    source: f.source,
    active: f.active,
  };
}
