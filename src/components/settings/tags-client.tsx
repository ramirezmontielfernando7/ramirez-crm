"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, GitMerge, Pencil, Tag, Trash2 } from "lucide-react";
import { fetchJson, jsonInit } from "@/lib/fetch-json";
import { TAG_NAME_MAX, type TagColor, type TagDto } from "@/lib/tags";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TagChip } from "@/components/tags/tag-chip";
import { ColorPicker } from "@/components/tags/color-picker";
import { TagMergePanel } from "@/components/settings/tag-merge-panel";
import { SettingsHeader } from "@/components/settings/settings-header";
import { EmptyState } from "@/components/ui/empty-state";

/** 021 — Configuración → Etiquetas: el catálogo de etiquetas del negocio. */
export function TagsClient() {
  const [tags, setTags] = useState<TagDto[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [color, setColor] = useState<TagColor>("azul");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string; color: TagColor } | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  /** Las automáticas de importación (de sistema): aparte y plegadas. */
  const [systemTags, setSystemTags] = useState<TagDto[]>([]);
  const [systemOpen, setSystemOpen] = useState(false);
  const [merging, setMerging] = useState<string | null>(null);
  /** V-ETIQ-01: si falla solo la lectura de las automáticas se avisa, no desaparece. */
  const [systemError, setSystemError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    const [res, sys] = await Promise.all([
      fetchJson<{ tags: TagDto[] }>("/api/contact-tags"),
      fetchJson<{ tags: TagDto[] }>("/api/contact-tags?system=only"),
    ]);
    if (!res.ok) {
      setLoadError(`No se pudieron cargar las etiquetas: ${res.error}`);
      return;
    }
    setLoadError(null);
    setTags(res.data.tags);
    if (sys.ok) {
      setSystemTags(sys.data.tags);
      setSystemError(null);
    } else {
      setSystemError(`No se pudieron cargar las automáticas de importación: ${sys.error}`);
    }
  }, []);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  async function create() {
    setCreating(true);
    setCreateError(null);
    const res = await fetchJson("/api/contact-tags", jsonInit("POST", { name, color }));
    setCreating(false);
    if (!res.ok) {
      setCreateError(res.error);
      return;
    }
    setName("");
    void refetch();
  }

  async function saveEdit() {
    if (!editing) return;
    const res = await fetchJson(
      `/api/contact-tags/${editing.id}`,
      jsonInit("PATCH", { name: editing.name, color: editing.color })
    );
    if (!res.ok) {
      setRowError({ id: editing.id, message: res.error });
      return;
    }
    setEditing(null);
    setRowError(null);
    void refetch();
  }

  async function remove(tag: TagDto) {
    const n = tag.contactCount ?? 0;
    const ok = window.confirm(
      n > 0
        ? `¿Borrar la etiqueta "${tag.name}"? Se quitará de ${n} contacto(s); los contactos NO se borran.`
        : `¿Borrar la etiqueta "${tag.name}"?`
    );
    if (!ok) return;
    const res = await fetchJson(`/api/contact-tags/${tag.id}`, { method: "DELETE" });
    if (!res.ok) {
      setRowError({ id: tag.id, message: `No se borró: ${res.error}` });
      return;
    }
    setRowError(null);
    void refetch();
  }

  return (
    <div className="space-y-6">
      <SettingsHeader
        title="Etiquetas"
        description="Agrupan contactos para filtrarlos, exportarlos o elegir a quién le llega una campaña. Las que crea cada importación («Import: archivo») se ven al final, en «Automáticas de importación»."
      />

      <Card>
        <CardHeader>
          <CardTitle>Nueva etiqueta</CardTitle>
          <CardDescription>Ej.: VIP, Clientes 2025, Interesados en promoción.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="tag-name">Nombre</Label>
            <Input
              id="tag-name"
              value={name}
              maxLength={TAG_NAME_MAX}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && name.trim()) void create();
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Color</Label>
            <ColorPicker value={color} onChange={setColor} />
          </div>
          {createError && (
            <p role="alert" className="text-sm text-danger-text">
              {createError}
            </p>
          )}
          <Button disabled={!name.trim() || creating} onClick={() => void create()}>
            {creating ? "Creando…" : "Crear etiqueta"}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Etiquetas</CardTitle>
          <CardDescription>
            Borrar una etiqueta la quita de sus contactos; los contactos se quedan.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loadError ? (
            <p role="alert" className="text-sm text-danger-text">
              {loadError}
            </p>
          ) : tags === null ? (
            <p className="text-sm text-muted-foreground">Cargando…</p>
          ) : tags.length === 0 ? (
            <EmptyState compact icon={Tag} title="Todavía no hay etiquetas" description="Crea la primera arriba: VIP, Clientes 2025, Interesados…" />
          ) : (
            <ul className="divide-y">
              {tags.map((t) => (
                <li key={t.id} className="py-3">
                  {editing?.id === t.id ? (
                    <div className="space-y-2">
                      <Input
                        value={editing.name}
                        maxLength={TAG_NAME_MAX}
                        aria-label="Nuevo nombre"
                        onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                      />
                      <ColorPicker value={editing.color} onChange={(c) => setEditing({ ...editing, color: c })} />
                      <div className="flex gap-2">
                        <Button size="sm" disabled={!editing.name.trim()} onClick={() => void saveEdit()}>
                          Guardar
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditing(null);
                            setRowError(null);
                          }}
                        >
                          Cancelar
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2">
                        <span className="min-w-0 max-w-full [&>*]:max-w-full [&>*]:truncate">
                          <TagChip tag={t} />
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {t.contactCount ?? 0} contacto(s)
                        </span>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Editar ${t.name}`}
                          onClick={() => setEditing({ id: t.id, name: t.name, color: t.color ?? "gris" })}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Fusionar ${t.name} en otra`}
                          onClick={() => setMerging(merging === t.id ? null : t.id)}
                        >
                          <GitMerge className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Borrar ${t.name}`}
                          onClick={() => void remove(t)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  )}
                  {merging === t.id && (
                    <TagMergePanel
                      source={t}
                      targets={tags}
                      onCancel={() => setMerging(null)}
                      onDone={() => {
                        setMerging(null);
                        void refetch();
                      }}
                    />
                  )}
                  {rowError?.id === t.id && (
                    <p role="alert" className="mt-1.5 text-sm text-danger-text">
                      {rowError.message}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {systemError && (
        <p role="alert" data-testid="system-tags-error" className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm">
          <span className="text-danger-text">{systemError}</span>
          <Button size="sm" variant="outline" onClick={() => void refetch()}>
            Reintentar
          </Button>
        </p>
      )}
      {systemTags.length > 0 && (
        <Card data-testid="system-tags">
          <CardHeader>
            <button
              type="button"
              className="flex w-full items-center gap-2 text-left"
              aria-expanded={systemOpen}
              data-testid="system-tags-toggle"
              onClick={() => setSystemOpen((o) => !o)}
            >
              {systemOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              <CardTitle>Automáticas de importación ({systemTags.length})</CardTitle>
            </button>
            {systemOpen && (
              <CardDescription>
                Las crea cada importación para saber de qué base vino un contacto; no salen en la Bandeja,
                los filtros ni los selectores, y Audiencias las sigue mostrando. Aquí solo se pueden
                fusionar en otra etiqueta o borrar.
              </CardDescription>
            )}
          </CardHeader>
          {systemOpen && (
            <CardContent>
              <ul className="divide-y">
                {systemTags.map((t) => (
                  <li key={t.id} className="py-3" data-testid="system-tag-row">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2">
                        <TagChip tag={t} />
                        <span className="text-xs text-muted-foreground">{t.contactCount ?? 0} contacto(s)</span>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Fusionar ${t.name} en otra`}
                          onClick={() => setMerging(merging === t.id ? null : t.id)}
                        >
                          <GitMerge className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" aria-label={`Borrar ${t.name}`} onClick={() => void remove(t)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                    {merging === t.id && (
                      <TagMergePanel
                        source={t}
                        targets={tags ?? []}
                        onCancel={() => setMerging(null)}
                        onDone={() => {
                          setMerging(null);
                          void refetch();
                        }}
                      />
                    )}
                    {rowError?.id === t.id && (
                      <p role="alert" className="mt-1.5 text-sm text-danger-text">
                        {rowError.message}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </CardContent>
          )}
        </Card>
      )}
    </div>
  );
}
