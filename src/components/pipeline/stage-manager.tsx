"use client";

import { useEffect, useRef, useState } from "react";
import { fetchJson, jsonInit } from "@/lib/fetch-json";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import type { StageDto } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ColorPicker } from "@/components/tags/color-picker";
import type { TagColor } from "@/lib/tags";

/** Gestión de etapas: renombrar, reordenar, agregar, eliminar (con reasignación). */
export function StageManager({
  stages,
  onClose,
  onChanged,
}: {
  stages: StageDto[];
  onClose: () => void;
  onChanged: () => Promise<boolean>;
}) {
  const [newName, setNewName] = useState("");
  const [deleting, setDeleting] = useState<StageDto | null>(null);
  const [moveTo, setMoveTo] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  function close() {
    if (busy) return;
    if ((newName.trim() || stages.some((s) => names[s.id] !== undefined && names[s.id] !== s.name)) &&
      !window.confirm("¿Descartar los nombres sin guardar?")) return;
    onClose();
  }

  async function change(path: string, init: RequestInit, done?: () => void, stage?: StageDto) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await fetchJson<unknown>(path, init);
      if (!result.ok) {
        if (stage && result.code === "stage_has_leads") {
          setDeleting(stage);
          setMoveTo("");
        } else {
          setError(result.error);
        }
        return;
      }
      done?.();
      if (!(await onChanged().catch(() => false))) {
        setError("El cambio se guardó, pero no pudimos actualizar el embudo. Recarga la página.");
      }
    } finally {
      setBusy(false);
    }
  }

  function rename(stage: StageDto, name: string) {
    if (!name.trim() || name === stage.name) return;
    void change(`/api/pipeline/stages/${stage.id}`, jsonInit("PATCH", { name: name.trim() }), () =>
      setNames((prev) => {
        const next = { ...prev };
        delete next[stage.id];
        return next;
      })
    );
  }

  function recolor(stage: StageDto, color: TagColor | null) {
    return change(`/api/pipeline/stages/${stage.id}`, jsonInit("PATCH", { color }));
  }

  function move(stage: StageDto, dir: -1 | 1) {
    const swap = sorted[sorted.findIndex((s) => s.id === stage.id) + dir];
    if (swap) return change(`/api/pipeline/stages/${stage.id}`, jsonInit("PATCH", {
      swap: { id: swap.id, from: stage.position, to: swap.position },
    }));
  }

  function add() {
    if (newName.trim()) return change("/api/pipeline/stages", jsonInit("POST", { name: newName.trim() }), () => setNewName(""));
  }

  function remove(stage: StageDto, moveToId: string | null) {
    if (!moveToId && !window.confirm(`¿Eliminar la etapa «${stage.name}»? Si contiene tarjetas, tendrás que elegir dónde moverlas.`)) return;
    const path = `/api/pipeline/stages/${stage.id}` + (moveToId ? "?moveTo=" + encodeURIComponent(moveToId) : "");
    return change(path, { method: "DELETE" }, () => {
      setDeleting(null);
      setMoveTo("");
    }, stage);
  }

  const sorted = [...stages].sort((a, b) => a.position - b.position);

  return (
    <dialog ref={dialog} aria-labelledby="stages-title" onCancel={(e) => { e.preventDefault(); close(); }}
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-lg border bg-popover p-5 text-foreground shadow-xl backdrop:bg-overlay">
      <fieldset disabled={busy} className="min-w-0">
        <h3 id="stages-title" className="mb-4 font-semibold">Etapas del embudo</h3>
        {error && <p role="alert" className="sticky top-0 z-10 bg-popover py-2 text-sm text-destructive">{error}</p>}
        <ul className="space-y-2">
          {sorted.map((s, i) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2">
              <Input
                aria-label={`Nombre de la etapa ${s.name}`}
                value={names[s.id] ?? s.name}
                maxLength={60}
                onChange={(e) => setNames({ ...names, [s.id]: e.target.value })}
                onKeyDown={(e) => { if (e.key === "Enter") rename(s, e.currentTarget.value); }}
                className="flex-1"
              />
              {names[s.id] !== undefined && names[s.id] !== s.name && (
                <Button size="sm" disabled={!names[s.id]?.trim()} onClick={() => rename(s, names[s.id] ?? s.name)}>Guardar</Button>
              )}
              {s.kind !== "open" ? (
                <Badge variant={s.kind === "won" ? "success" : "secondary"}>
                  {s.kind === "won" ? "ganado" : "perdido"}
                </Badge>
              ) : (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Eliminar etapa ${s.name}`}
                  onClick={() => void remove(s, null)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon"
                disabled={i === 0}
                aria-label={`Subir ${s.name}`}
                onClick={() => void move(s, -1)}
              >
                <ArrowUp className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                disabled={i === sorted.length - 1}
                aria-label={`Bajar ${s.name}`}
                onClick={() => void move(s, 1)}
              >
                <ArrowDown className="h-4 w-4" />
              </Button>
              <ColorPicker
                small
                className="w-full"
                label={`Color de ${s.name}`}
                value={s.color ?? null}
                onChange={(c) => void recolor(s, c)}
                onClear={() => void recolor(s, null)}
              />
            </li>
          ))}
        </ul>

        {deleting && (
          <div className="mt-4 rounded-md border border-warning-soft bg-warning-tint p-3">
            <p className="text-sm text-warning-text">
              &quot;{deleting.name}&quot; tiene tarjetas. Elige a dónde moverlas:
            </p>
            <div className="mt-2 flex gap-2">
              <select
                aria-label="Etapa de destino"
                value={moveTo}
                onChange={(e) => setMoveTo(e.target.value)}
                className="h-9 flex-1 rounded-md border border-input bg-card px-3 text-sm"
              >
                <option value="">Etapa destino…</option>
                {sorted
                  .filter((s) => s.id !== deleting.id)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
              <Button
                variant="destructive"
                size="sm"
                disabled={!moveTo}
                onClick={() => void remove(deleting, moveTo)}
              >
                Mover y eliminar
              </Button>
            </div>
          </div>
        )}



        <div className="mt-4 flex gap-2 border-t pt-4">
          <Input
            aria-label="Nombre de la nueva etapa"
            maxLength={60}
            placeholder="Nueva etapa…"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void add();
            }}
          />
          <Button onClick={() => void add()} disabled={!newName.trim()}>
            Agregar
          </Button>
        </div>

        <div className="mt-4 flex justify-end">
          <Button variant="ghost" onClick={close}>
            Cerrar
          </Button>
        </div>
      </fieldset>
    </dialog>
  );
}
