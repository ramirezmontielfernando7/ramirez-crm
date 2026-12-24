"use client";

import { batchDate } from "@/lib/operation-date";

import { useState } from "react";
import { fetchJson, jsonInit } from "@/lib/fetch-json";
import type { BulkOptions } from "@/lib/contact-bulk";
import { SOURCE_LABELS } from "@/server/contact-source";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type Distribution = {
  filters: string;
  assignees: { userId: string; name: string; assignedCount: number }[];
  tags: { id: string; name: string }[];
  stages: string[];
};
type Summary = { matched: number; changed: number; previous: number; counts: number[]; signature: string; expires: number };
const fmt = (n: number) => n.toLocaleString("es-MX");
const field = "mt-1 block h-10 w-full min-w-0 rounded-lg border bg-card px-2 text-sm";
export function BulkAssign({ filters, assignees, tags, stages, options, selected, busy, setBusy, onBack, onSaved, onClose }: Distribution & {
  options: BulkOptions; selected: string[]; busy: boolean; setBusy: (v: boolean) => void;
  onBack: () => void; onSaved: () => void; onClose: () => void;
}) {
  const [params, setParams] = useState(() => {
    const p = new URLSearchParams(filters);
    p.delete("archived");
    return p;
  });
  const [batch, setBatch] = useState("");
  const [manual, setManual] = useState(!!selected.length);
  const [users, setUsers] = useState<string[]>([]);
  const [reassign, setReassign] = useState(false);
  const [summary, setSummary] = useState<Summary>();
  const [done, setDone] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const phrase = "ASIGNAR " + summary?.changed;
  function update(key: string, value: string) {
    const p = new URLSearchParams(params);
    if (value) p.set(key, value);
    else p.delete(key);
    setParams(p);
  }
  function select(key: string, title: string, choices: string[][]) {
    return <label className="min-w-0">{title}
      <select className={field} value={params.get(key) ?? ""} onChange={e => update(key, e.target.value)}>
        <option value="">Cualquiera</option>
        {choices.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>;
  }
  async function submit() {
    if (busy) return;
    setBusy(true);
    setError("");
    const r = await fetchJson<Summary>("/api/contacts/bulk/assign", jsonInit("POST", {
      users, filters: params.toString(), batch: batch || undefined, ids: manual ? selected : undefined, reassign,
      approval: summary ? { expires: summary.expires, signature: summary.signature, confirm } : undefined,
    }));
    setBusy(false);
    if (!r.ok) {
      setSummary(undefined);
      setConfirm("");
      setError(r.status === 0 ? "Se perdió la conexión. Verifica las asignaciones antes de repetir." : r.error);
      return;
    }
    if (summary) { setDone(true); onSaved(); }
    setSummary(r.data);
  }
  return <div className="space-y-4">
    <h3 className="font-semibold">{done ? "Reparto guardado" : summary ? "Revisar reparto" : "Asignar a asesores"}</h3>
    {error && <p role="alert" className="text-danger-text">{error}</p>}
    {summary ? <>
      <div className="rounded-xl bg-brand-tint p-4" role="status">
        <strong className="text-xl">{fmt(summary.changed)} {done ? "asignados" : "por asignar"}</strong>
        <p>{fmt(summary.matched)} coincidencias · {fmt(summary.matched - summary.changed)} sin cambios · {fmt(summary.previous)} cambian de asesor</p>
      </div>
      {users.map((id, i) => <div key={id} className="flex justify-between gap-2 border-b pb-2">
        <span>{assignees.find(a => a.userId === id)?.name}</span><strong>+{fmt(summary.counts[i] ?? 0)}</strong>
      </div>)}
      {!done && (summary.changed ? <label className="block">Escribe <strong>{phrase}</strong> para confirmar
        <Input className="mt-2" value={confirm} onChange={e => setConfirm(e.target.value)} disabled={busy} />
      </label> : <p>No hay cambios. Revisa los filtros y si los contactos ya tienen asesor.</p>)}
    </> : <fieldset disabled={busy} className="min-w-0 space-y-4">
      <p className="text-xs text-muted-foreground">Se combinan los filtros en todas las páginas. Se excluyen archivados, papelera, grupos y contactos privados o de prueba.</p>
      {!!selected.length && <label className="block"><input type="checkbox" checked={manual} onChange={e => setManual(e.target.checked)} /> Solo los {selected.length} seleccionados</label>}
      <label className="block">Base importada
        <select className={field} value={batch} onChange={e => setBatch(e.target.value)}>
          <option value="">Todas las bases</option>
          {options.batches.map(b => <option key={b.id} value={b.id}>{b.fileName} · {batchDate(b.createdAt)} · {fmt(b.memberCount)}</option>)}
        </select>
      </label>
      <details className="rounded-lg border p-3">
        <summary className="cursor-pointer">Etiquetas · {params.has("untagged") ? "Sin etiquetas" : params.getAll("tag").map(id => tags.find(t => t.id === id)?.name ?? id).join(", ") || "Todas"}</summary>
        <p className="my-2 text-xs">Basta con tener una de las etiquetas marcadas.</p>
        <div className="max-h-40 space-y-2 overflow-auto">
          <label className="block"><input type="checkbox" checked={params.has("untagged")} onChange={e => {
            const p = new URLSearchParams(params);
            p.delete("tag");
            if (e.target.checked) p.set("untagged", "true"); else p.delete("untagged");
            setParams(p);
          }} /> Sin etiquetas</label>
          {tags.map(t => <label key={t.id} className="block"><input type="checkbox" checked={params.getAll("tag").includes(t.id)} onChange={e => {
            const p = new URLSearchParams(params);
            p.delete("untagged");
            if (e.target.checked) p.append("tag", t.id); else p.delete("tag", t.id);
            setParams(p);
          }} /> {t.name}</label>)}
        </div>
      </details>
      <div className="grid gap-3 sm:grid-cols-2">
        {select("source", "Fuente", (["anuncio","organico","referido","conocido","otro","desconocida"] as const).map(s => [s, SOURCE_LABELS[s]]))}
        {select("origin", "Origen WhatsApp", [["coexistence","Coexistencia"],["agenda","Agenda"],["historial","Historial"],["ambos","Agenda e historial"]])}
        {select("stage", "Etapa", stages.map(s => [s,s]))}
        {select("consent", "Consentimiento", [["opt_in","Acepta"],["opt_out","Rechaza"],["desconocido","Sin confirmar"]])}
        {select("assignee", "Asesor actual", [["none","Sin asignar"], ...assignees.map(a => [a.userId,a.name])])}
        <label>Nombre o teléfono<Input className="mt-1" value={params.get("q") ?? ""} onChange={e => update("q", e.target.value)} /></label>
      </div>
      <label className="block rounded-lg border p-3"><input type="checkbox" checked={reassign} onChange={e => setReassign(e.target.checked)} /> Incluir contactos que ya tienen asesor</label>
      <div>
        <strong>Destinatarios · {users.length}</strong>
        <p className="mb-2 text-xs text-muted-foreground">Elige uno o varios. Se reparten por turnos en el orden en que los marques.</p>
        {!assignees.length && <p>No hay integrantes disponibles para recibir esta asignación. Revisa los miembros del equipo y sus permisos.</p>}
        <div className="max-h-48 overflow-auto">
          {assignees.map(a => <label key={a.userId} className="flex items-center gap-2 border-b py-2">
            <input type="checkbox" checked={users.includes(a.userId)} onChange={e => setUsers(e.target.checked ? [...users,a.userId] : users.filter(id => id !== a.userId))} />
            {a.name}<span className="ml-auto text-xs">{fmt(a.assignedCount ?? 0)} actuales</span>
          </label>)}
        </div>
      </div>
    </fieldset>}
    <div className="flex flex-wrap justify-end gap-2">
      {done ? <Button onClick={onClose}>Listo</Button> : <>
        <Button variant="outline" disabled={busy} onClick={() => { if (!summary) return onBack(); setSummary(undefined); setConfirm(""); }}>Volver</Button>
        <Button disabled={busy || !users.length || (!!summary && (!summary.changed || confirm.trim() !== phrase))} onClick={() => void submit()}>
          {busy ? "Procesando…" : summary ? "Confirmar reparto" : "Ver reparto"}
        </Button>
      </>}
    </div>
  </div>;
}
