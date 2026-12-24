"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Inbox } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { KIND_LABEL, NOTE_MAX, REQUEST_STATUSES, STATUS_LABEL, type RequestDto, type RequestStatus } from "@/lib/platform-requests";
import { cn } from "@/lib/utils";
import { api, fecha } from "./api";

/**
 * 053 — Plataforma → Solicitudes: lo que los negocios piden (conexión de
 * WhatsApp, cambio de plan, ayuda) con su estado: nueva, en proceso, resuelta.
 */

type Data = { total: number; hasMore: boolean; requests: RequestDto[]; open: { new: number; inProgress: number } };
type Filter = RequestStatus | "all";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "new", label: STATUS_LABEL.new },
  { key: "in_progress", label: STATUS_LABEL.in_progress },
  { key: "resolved", label: STATUS_LABEL.resolved },
  { key: "all", label: "Todas" },
];

export function RequestsClient() {
  const params = useSearchParams();
  const filter = FILTERS.find((f) => f.key === params.get("status"))?.key ?? "new";
  const oldest = params.get("order") === "oldest";
  const raw = Number(params.get("page"));
  const page = Number.isSafeInteger(raw) && raw > 0 && raw <= 1_000_000 ? raw : 1;
  const after = params.get("after");
  const drafts = useRef(new Map<string, Draft>());
  const navigate = useCallback((status: Filter, oldest: boolean, page: number, after?: string) => {
    const url = new URL(location.href);
    url.searchParams.set("status", status);
    url.searchParams.set("order", oldest ? "oldest" : "recent");
    url.searchParams.set("page", String(page));
    if (after) url.searchParams.set("after", after);
    else url.searchParams.delete("after");
    window.history.replaceState(null, "", url);
  }, []);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);


  const currentLoad = useRef<() => Promise<void>>(async () => {});
  const reading = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    const params = new URLSearchParams({ page: String(page), order: oldest ? "oldest" : "recent" });
    if (after) params.set("after", after);
    if (filter !== "all") params.set("status", filter);
    const r = await api<Data>(`/api/platform/requests?${params}`, { signal: controller.signal }).catch(() => null);
    if (controller.signal.aborted) return;
    if (r?.data) {
      if (!r.data.requests.length && (page > 1 || after)) {
        navigate(filter, oldest, Math.max(1, Math.min(page - 1, Math.ceil(r.data.total / 50))));
        return;
      }
      setData(r.data);
      setError(null);
    } else setError(r?.error ?? "No se pudo cargar la lista. Revisa tu conexión.");
  }, [page, filter, oldest, after, navigate]);
  useEffect(() => {
    setData(null);
    setError(null);
    void load();
    return () => reading.current?.abort();
  }, [load]);
  useEffect(() => {
    currentLoad.current = load;
  }, [load]);

  async function patch(id: string, body: Patch) {
    const r = await api<{ request: RequestDto; current?: RequestDto }>(`/api/platform/requests/${id}`, { method: "PATCH", body: JSON.stringify(body) }).catch(() => null);
    const current = r?.conflict?.current;
    if (current) setData((prev) => prev && {
      ...prev, requests: prev.requests.map((row) => row.id === id ? current : row),
    });
    if (!r?.data) return r?.error ?? "No se pudo confirmar el cambio. Comprueba la conexión y vuelve a consultar la solicitud.";
    await currentLoad.current();
    return null;
  }

  const counts: Record<Filter, number | null> = {
    new: data?.open.new ?? null,
    in_progress: data?.open.inProgress ?? null,
    resolved: null,
    all: null,
  };

  return (
    <div className="space-y-4" data-testid="platform-requests">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Estado de la solicitud">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            role="tab"
            aria-selected={filter === f.key}
            onClick={() => { navigate(f.key, oldest, 1); }}
            data-testid={`requests-filter-${f.key}`}
            className={cn("rounded-full border px-3 py-1 text-sm", filter === f.key ? "border-foreground font-semibold" : "text-text-2 hover:border-foreground")}
          >
            {f.label}
            {counts[f.key] ? ` (${counts[f.key]})` : ""}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => { navigate(filter, !oldest, 1); }}>{oldest ? "Más antiguas primero" : "Más recientes primero"}</Button>
        <Button size="sm" variant="outline" disabled={page === 1} onClick={() => navigate(filter, oldest, page - 1)}>Anterior</Button>
        <span aria-live="polite">{data?.requests.length ? `${(page - 1) * 50 + 1}–${(page - 1) * 50 + data.requests.length} de ${data.total}` : `Página ${page}`}</span>
        <Button size="sm" variant="outline" disabled={!data?.hasMore} onClick={() => navigate(filter, oldest, page + 1, data?.requests.at(-1)?.id)}>Siguiente</Button>
        <Button size="sm" variant="ghost" onClick={() => void load()}>{error ? "Reintentar" : "Actualizar"}</Button>
      </div>
      {error && <p className="text-sm text-danger-text" role="alert">{error}</p>}
      {data === null && !error && <p className="text-sm text-text-2">Cargando…</p>}
      {data?.requests.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-10 text-text-2">
          <Inbox className="h-6 w-6" aria-hidden />
          <p className="text-sm">No hay solicitudes aquí.</p>
        </div>
      )}
      <ul className="space-y-3">
        {data?.requests.map((r) => (
          <RequestRow key={r.id} r={r} onPatch={patch} drafts={drafts} />
        ))}
      </ul>
    </div>
  );
}

type Draft = { text: string; revision: string };
type Patch = { status?: RequestStatus; note?: string | null; revision: string };

function RequestRow({ r, onPatch, drafts }: { r: RequestDto; drafts: React.MutableRefObject<Map<string, Draft>>; onPatch: (id: string, body: Patch) => Promise<string | null> }) {
  const [draft, applyDraft] = useState<Draft | null>(() => drafts.current.get(r.id) ?? null);
  function setDraft(next: Draft | null) {
    if (next) drafts.current.set(r.id, next);
    else drafts.current.delete(r.id);
    applyDraft(next);
  }
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const note = draft?.text ?? r.note ?? "";
  const dirty = note.trim() !== (r.note ?? "");
  const conflict = !!draft && draft.revision !== r.updatedAt;
  async function save(status?: RequestStatus) {
    if (saving || conflict) return;
    setSaving(true);
    try {
      const error = await onPatch(r.id, { revision: draft?.revision ?? r.updatedAt,
        ...(status ? { status } : {}), ...(dirty ? { note: note.trim() || null } : {}) });
      setFailure(error);
      if (!error && drafts.current.get(r.id) === draft) setDraft(null);
    } finally { setSaving(false); }
  }
  return (
    <li className="space-y-2 rounded-lg border bg-card p-4" data-testid={`request-${r.id}`} data-status={r.status}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-3">
        <span className="rounded-full bg-subtle px-2 py-0.5 font-medium text-text-2">{KIND_LABEL[r.kind]}</span>
        <span>{STATUS_LABEL[r.status]}</span>
        <span>· {fecha(r.createdAt)}</span>
        {r.orgName && <span>· {r.orgName}</span>}
        {r.fromEmail && <span>· {r.fromEmail}</span>}
      </div>
      <p className="text-[15px] font-semibold break-words">{r.title}</p>
      {r.body && <p className="whitespace-pre-wrap break-words text-sm text-text-2">{r.body}</p>}
      <Textarea value={note} disabled={saving} onChange={(e) => setDraft({ text: e.target.value, revision: draft?.revision ?? r.updatedAt })} maxLength={NOTE_MAX} rows={2} placeholder="Nota interna (opcional)" aria-label="Nota interna" />
      <div className="flex flex-wrap gap-2">
        {failure && <p role="alert" className="text-danger-text">{failure}</p>}
        {draft && draft.revision !== r.updatedAt && (
          <div className="w-full"><p>Nota actual del equipo: {r.note || "Sin nota"}</p>
            <Button onClick={() => { setDraft(null); setFailure(null); }}>Descartar mi borrador</Button>
            <Button onClick={() => { setDraft({ text: note, revision: r.updatedAt }); setFailure(null); }}>Conservar mi versión para guardar</Button>
          </div>
        )}
        {REQUEST_STATUSES.filter((s) => s !== r.status).map((s) => (
          <Button key={s} size="sm" variant={s === "resolved" ? "default" : "outline"} disabled={saving || conflict} onClick={() => void save(s)} data-testid={`request-${r.id}-to-${s}`}>
            {s === "resolved" ? "Marcar resuelta" : s === "in_progress" ? "Pasar a en proceso" : "Reabrir"}
          </Button>
        ))}
        {note.trim() !== (r.note ?? "") && (
          <Button size="sm" variant="ghost" disabled={saving || conflict} onClick={() => void save()}>
            Guardar nota
          </Button>
        )}
      </div>
    </li>
  );
}
