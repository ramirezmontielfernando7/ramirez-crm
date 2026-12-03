"use client";

import { useCallback, useEffect, useState } from "react";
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

type Data = { requests: RequestDto[]; open: { new: number; inProgress: number } };
type Filter = RequestStatus | "all";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "new", label: STATUS_LABEL.new },
  { key: "in_progress", label: STATUS_LABEL.in_progress },
  { key: "resolved", label: STATUS_LABEL.resolved },
  { key: "all", label: "Todas" },
];

export function RequestsClient() {
  const [filter, setFilter] = useState<Filter>("new");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await api<Data>(`/api/platform/requests${filter === "all" ? "" : `?status=${filter}`}`);
    if (r.data) {
      setData(r.data);
      setError(null);
    } else setError(r.error ?? "No se pudo cargar");
  }, [filter]);
  useEffect(() => {
    void load();
  }, [load]);

  async function patch(id: string, body: { status?: RequestStatus; note?: string | null }) {
    const r = await api<{ request: RequestDto }>(`/api/platform/requests/${id}`, { method: "PATCH", body: JSON.stringify(body) });
    if (!r.data) setError(r.error ?? "No se pudo guardar");
    await load();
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
            onClick={() => setFilter(f.key)}
            data-testid={`requests-filter-${f.key}`}
            className={cn("rounded-full border px-3 py-1 text-sm", filter === f.key ? "border-foreground font-semibold" : "text-text-2 hover:border-foreground")}
          >
            {f.label}
            {counts[f.key] ? ` (${counts[f.key]})` : ""}
          </button>
        ))}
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
          <RequestRow key={r.id} r={r} onPatch={patch} />
        ))}
      </ul>
    </div>
  );
}

function RequestRow({ r, onPatch }: { r: RequestDto; onPatch: (id: string, body: { status?: RequestStatus; note?: string | null }) => Promise<void> }) {
  const [note, setNote] = useState(r.note ?? "");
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
      <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={NOTE_MAX} rows={2} placeholder="Nota interna (opcional)" aria-label="Nota interna" />
      <div className="flex flex-wrap gap-2">
        {REQUEST_STATUSES.filter((s) => s !== r.status).map((s) => (
          <Button key={s} size="sm" variant={s === "resolved" ? "default" : "outline"} onClick={() => onPatch(r.id, { status: s, note: note.trim() || null })} data-testid={`request-${r.id}-to-${s}`}>
            {s === "resolved" ? "Marcar resuelta" : s === "in_progress" ? "Pasar a en proceso" : "Reabrir"}
          </Button>
        ))}
        {note.trim() !== (r.note ?? "") && (
          <Button size="sm" variant="ghost" onClick={() => onPatch(r.id, { note: note.trim() || null })}>
            Guardar nota
          </Button>
        )}
      </div>
    </li>
  );
}
