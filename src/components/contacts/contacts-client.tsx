"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  ChevronLeft,
  ChevronRight,
  Download,
  ListChecks,
  MessageSquareText,
  Pencil,
  Plus,
  Search,
  SearchX,
  Send,
  Upload,
  UserRound,
  Users,
  X,
} from "lucide-react";
import type { ContactDto } from "@/lib/types";
import { fetchJson, jsonInit } from "@/lib/fetch-json";
import { WA_CONSENT_LABEL, WA_CONSENT_VALUES, type TagDto, type WaConsent } from "@/lib/tags";
import { cn, initials, phoneCompact } from "@/lib/utils";
import { dayShort } from "@/lib/relative-day";
import { assignContacts, useAssignees } from "@/components/assignment/use-assignees";
import { stageDot } from "@/lib/tags";
import { ContactAvatar } from "@/components/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SOURCE_LABELS } from "@/server/contact-source";
import { priorityRank } from "@/server/leads/priority";
import { PriorityBadge } from "@/components/pipeline/priority-picker";
import { useViewer } from "@/components/viewer-context";
import { TagChip } from "@/components/tags/tag-chip";
import { ContactTagsCard } from "@/components/tags/contact-tags-card";
import { CONTACT_IMPORT_FINISHED } from "@/lib/contact-import";
import { ImportDialog } from "./import-dialog";
import { BulkDialog } from "./bulk-dialog";
import { NewContactDialog } from "./new-contact-dialog";
import { StartConversation } from "./start-conversation";
import { changeSelection, MAX_SELECTION, pageSelection } from "./selection";
import { PageShell } from "@/components/ui/page-shell";
import { EmptyState } from "@/components/ui/empty-state";

const PAGE_SIZE = 50;

/** Nielsen 4: en celular cada acción del contacto lleva su nombre bajo el icono. */
const ROW_ICON = "max-md:h-auto max-md:w-full max-md:flex-col max-md:gap-0.5 max-md:px-1 max-md:py-1.5";

export function ContactsClient() {
  const router = useRouter();
  const [contacts, setContacts] = useState<ContactDto[]>([]);
  const [loadedQuery, setLoadedQuery] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState("all");
  const [stages, setStages] = useState<string[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [managing, setManaging] = useState(false);
  const [editing, setEditing] = useState<ContactDto | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selection = pageSelection(selected, contacts);
  function confirmAcrossPages(action: string) {
    return selection.outside === 0 || window.confirm(
      `¿${action} la selección completa? Son ${selected.size} contactos, incluidos ${selection.outside} fuera de esta página.`
    );
  }
  const [creando, setCreando] = useState(false);
  const [escribiendo, setEscribiendo] = useState<ContactDto | null>(null);
  // 021: filtros por etiqueta, fuente y consentimiento (los mismos del CSV).
  const [tagFilter, setTagFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [originFilter, setOriginFilter] = useState("all");
  const [consentFilter, setConsentFilter] = useState<"all" | WaConsent>("all");
  /** Ronda 3: filtro por asesor (`none` = sin asignar). */
  const [assigneeFilter, setAssigneeFilter] = useState("all");
  const assignees = useAssignees();
  const [allTags, setAllTags] = useState<TagDto[]>([]);
  const [importando, setImportando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Paginación real del servidor (antes se veían solo los primeros 200). */
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const viewer = useViewer();
  const inputRef = useRef<HTMLInputElement>(null);

  // Mismo rescate que en la Bandeja: lo tecleado antes de que hidrate el JS
  // se perdía en silencio. Ver conversation-list.tsx.
  useEffect(() => {
    const typed = inputRef.current?.value ?? "";
    if (typed) setQuery(typed);
  }, []);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/pipeline/stages").catch(() => null);
      if (!res?.ok) return;
      const data = (await res.json()) as { stages: { name: string }[] };
      setStages(data.stages.map((s) => s.name));
    })();
  }, []);

  const loadTags = useCallback(async () => {
    const res = await fetchJson<{ tags: TagDto[] }>("/api/contact-tags");
    if (res.ok) setAllTags(res.data.tags);
    else setError(`No se pudieron cargar las etiquetas: ${res.error}`);
  }, []);

  useEffect(() => {
    void loadTags();
  }, [loadTags]);

  /** Los filtros activos como query string: la lista y el CSV usan los mismos. */
  const filterParams = useCallback(() => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (stage !== "all") params.set("stage", stage);
    if (showArchived) params.set("archived", "true");
    if (tagFilter === "untagged") params.set("untagged", "true");
    else if (tagFilter !== "all") params.set("tag", tagFilter);
    if (sourceFilter !== "all") params.set("source", sourceFilter);
    if (originFilter !== "all") params.set("origin", originFilter);
    if (consentFilter !== "all") params.set("consent", consentFilter);
    if (assigneeFilter !== "all") params.set("assignee", assigneeFilter);
    return params;
  }, [query, stage, showArchived, tagFilter, sourceFilter, originFilter, consentFilter, assigneeFilter]);

  const queryKey = JSON.stringify([filterParams().toString(), page]);
  const loaded = loadedQuery === queryKey;

  // Al cambiar un filtro se vuelve a la primera página.
  useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [filterParams]);

  /** Solo la consulta más reciente puede pintar filas o errores (Codex V-CON-01). */
  const reqSeq = useRef(0);
  const refetch = useCallback(async () => {
    const seq = ++reqSeq.current;
    const params = filterParams();
    params.set("page", String(page));
    params.set("pageSize", String(PAGE_SIZE));
    const res = await fetchJson<{ contacts: ContactDto[]; total?: number }>(`/api/contacts?${params}`);
    if (seq !== reqSeq.current) return; // llegó tarde: ya hay una consulta más nueva
    setLoadedQuery(queryKey);
    if (!res.ok) {
      setContacts([]);
      setError(`No se pudo cargar la lista: ${res.error}`);
      return;
    }
    setError(null);
    const data = res.data;
    setTotal(data.total ?? data.contacts.length);
    if (data.total !== undefined && page > 1 && !data.contacts.length) {
      setPage(Math.min(page, Math.max(1, Math.ceil(data.total / PAGE_SIZE))));
    }
    // A quién llamar primero: alta arriba, sin prioridad al final. El orden lo
    // decide esta lista, no el servidor, porque es una preferencia de trabajo y
    // no un dato del contacto.
    setContacts(
      [...data.contacts].sort(
        (a, b) => priorityRank(a.priority ?? null) - priorityRank(b.priority ?? null)
      )
    );
  }, [filterParams, page, queryKey]);

  // Siempre la versión vigente: un guardado que empezó con otros filtros no
  // debe disparar una consulta con los filtros viejos.
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;

  useEffect(() => {
    const refresh = () => {
      void refetchRef.current();
      void loadTags();
    };
    window.addEventListener(CONTACT_IMPORT_FINISHED, refresh);
    return () => window.removeEventListener(CONTACT_IMPORT_FINISHED, refresh);
  }, [loadTags]);

  useEffect(() => {
    const t = setTimeout(() => void refetch(), 250);
    return () => clearTimeout(t);
  }, [refetch]);

  async function patch(id: string, body: Record<string, unknown>): Promise<boolean> {
    const res = await fetchJson(`/api/contacts/${id}`, jsonInit("PATCH", body));
    if (!res.ok) {
      setError(`No se guardó el cambio: ${res.error}`);
      return false;
    }
    void refetchRef.current();
    return true;
  }

  const filtering =
    !!query.trim() ||
    stage !== "all" ||
    tagFilter !== "all" ||
    sourceFilter !== "all" ||
    originFilter !== "all" ||
    consentFilter !== "all" ||
    assigneeFilter !== "all";
  const seesTeam = viewer.can("scope.all");
  const canAssign = viewer.can("assignment.manage");

  return (
    <PageShell
      pillar="contacts"
      variant="fluid"
      actions={
        <>
          {viewer.can("contacts.import") && (
            <Button size="sm" variant="outline" onClick={() => setImportando(true)}>
              <Upload className="h-4 w-4 sm:mr-1.5" strokeWidth={1.8} />
              Importar
            </Button>
          )}
          {viewer.can("contacts.export") && (
            // Descarga directa: el navegador guarda el CSV que arma el
            // servidor con los MISMOS filtros que se ven en la lista.
            <a href={`/api/contacts/export?${filterParams()}`} download className="inline-flex">
              <Button size="sm" variant="outline" type="button" title={filtering ? "Exporta solo los filtrados" : undefined}>
                <Download className="h-4 w-4 sm:mr-1.5" strokeWidth={1.8} />
                Exportar
                {filtering && <span className="sr-only"> filtrados</span>}
              </Button>
            </a>
          )}
          <Button size="sm" onClick={() => setCreando(true)}>
            <Plus className="h-4 w-4 sm:mr-1" strokeWidth={2} />
            <span className="sm:hidden">Nuevo</span>
            <span className="hidden sm:inline">Nuevo contacto</span>
          </Button>
        </>
      }
    >
      {/* Ronda 3: buscador + filtros en cápsulas (cada una es un <select>
          nativo encima de la cápsula: teclado y teléfono funcionan solos). */}
      <div className="flex flex-wrap items-center gap-2 px-4 pb-1 pt-3 sm:px-6">
        <div data-pm="search" className="relative w-full sm:w-72">
          <Search className="absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" />
          <Input
            ref={inputRef}
            placeholder="Buscar nombre o teléfono"
            aria-label="Buscar contacto"
            defaultValue=""
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 w-full pl-8 text-sm"
          />
        </div>
        <div data-pm="filters-group" className="flex flex-wrap items-center gap-1.5">
          {stages.length > 0 && (
            <FilterChip
              label="Etapa"
              ariaLabel="Filtrar por etapa del embudo"
              value={stage}
              onChange={setStage}
              options={stages.map((s) => ({ value: s, label: s }))}
            />
          )}
          <FilterChip
            label="Etiqueta"
            ariaLabel="Filtrar por etiqueta"
            value={tagFilter}
            onChange={setTagFilter}
            options={[
              { value: "untagged", label: "Sin etiquetas" },
              ...allTags.map((t) => ({ value: t.id, label: t.name })),
            ]}
          />
          {seesTeam && canAssign && assignees.length > 0 && (
            <FilterChip
              label="Asesor"
              ariaLabel="Filtrar por asesor"
              value={assigneeFilter}
              onChange={setAssigneeFilter}
              options={[
                ...assignees.map((m) => ({ value: m.userId, label: m.name })),
                { value: "none", label: "Sin asignar" },
              ]}
            />
          )}
          <FilterChip
            label="Consentimiento"
            ariaLabel="Filtrar por consentimiento"
            value={consentFilter}
            onChange={(v) => setConsentFilter(v as "all" | WaConsent)}
            options={WA_CONSENT_VALUES.map((v) => ({ value: v, label: WA_CONSENT_LABEL[v] }))}
          />
          <FilterChip
            label="Origen"
            ariaLabel="Filtrar por origen de sincronización"
            value={originFilter}
            onChange={setOriginFilter}
            options={[
              { value: "coexistence", label: "WhatsApp · Coexistencia" },
              { value: "agenda", label: "Coexistencia · Agenda" },
              { value: "historial", label: "Coexistencia · Historial" },
              { value: "ambos", label: "Coexistencia · Agenda e historial" },
            ]}
          />
          <FilterChip
            label="Fuente"
            ariaLabel="Filtrar por fuente"
            value={sourceFilter}
            onChange={setSourceFilter}
            options={(["anuncio", "organico", "referido", "conocido", "otro", "desconocida"] as const).map((s) => ({
              value: s,
              label: SOURCE_LABELS[s],
            }))}
          />
          <button
            type="button"
            aria-pressed={showArchived}
            onClick={() => setShowArchived((v) => !v)}
            className={cn(
              "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[12.5px]",
              showArchived
                ? "border-brand-soft bg-brand-tint font-medium text-brand-text"
                : "border-dashed border-border-strong text-text-2 hover:bg-accent"
            )}
          >
            {showArchived ? "Con archivados" : "+ Archivados"}
          </button>
        </div>
        {viewer.can("contacts.bulk") && (
          <Button size="sm" variant="outline" onClick={() => setManaging(true)}>
            <ListChecks className="mr-1.5 h-4 w-4" aria-hidden /> Gestión masiva
          </Button>
        )}
        <span data-pm="total" className="ml-auto text-[12.5px] tabular-nums text-text-3">
          {loaded && contacts.length > 0 ? total.toLocaleString("es-MX") + (total === 1 ? " contacto" : " contactos") : null}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-4 pt-2 sm:px-6">
        {error && (
          <p role="alert" className="mb-3 rounded-md border border-danger-soft bg-danger-tint px-3 py-2 text-sm text-danger-text">
            {error}
          </p>
        )}
        {originFilter !== "all" && (
          <p className="mb-3 text-xs text-text-2">
            Solo se muestran sincronizaciones confirmadas de WhatsApp Business. Los contactos anteriores sin registro pueden no aparecer.
          </p>
        )}
        {!loaded ? <p role="status">Cargando contactos…</p> : contacts.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            {error ? (
              <EmptyState
                icon={SearchX}
                title="No pudimos cargar tus contactos"
                description="Tus contactos siguen guardados. Revisa tu conexión e inténtalo de nuevo."
                action={<Button variant="outline" onClick={() => void refetch()}>Reintentar</Button>}
              />
            ) : filtering ? (
              <EmptyState
                icon={SearchX}
                title="Sin resultados"
                description={<>
                  Nadie coincide con
                  {query.trim() ? ` «${query.trim()}»` : ""}
                  {query.trim() && stage !== "all" ? " en" : ""}
                  {stage !== "all" ? ` la etapa «${stage}»` : ""}
                  {tagFilter !== "all" || sourceFilter !== "all" || originFilter !== "all" || consentFilter !== "all"
                    ? " con los filtros elegidos"
                    : ""}
                  .
                </>}
              />
            ) : (
              <EmptyState
                icon={Users}
                title="Sin contactos"
                description="Cada persona que escriba a tu WhatsApp quedará registrada aquí automáticamente."
              />
            )}
          </div>
        ) : (
          <>
          {selected.size > 0 && (
            <div
              data-pm="bulk-bar"
              className="mb-3 flex flex-wrap items-center gap-3 rounded-lg bg-brand-tint px-4 py-2.5 text-sm"
            >
              <span role="status" className="font-semibold text-brand-text">
                {selected.size} {selected.size === 1 ? "seleccionado" : "seleccionados"}
                {selection.outside > 0 && ` (${selection.outside} fuera de esta página)`}
                {(!selection.canAddPage || selected.size === MAX_SELECTION) &&
                  ` · Puedes seleccionar hasta ${MAX_SELECTION} contactos.`}
              </span>
              {canAssign && assignees.length > 0 && (
                <label className="relative inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-input bg-card px-3 text-sm font-medium hover:bg-accent">
                  <UserRound className="h-4 w-4" /> Asignar
                  <select
                    aria-label="Asignar a"
                    value=""
                    onChange={async (e) => {
                      const v = e.target.value;
                      if (!v || !confirmAcrossPages(v === "none" ? "Dejar sin responsable" : "Asignar")) return;
                      const err = await assignContacts([...selected], v === "none" ? null : v);
                      if (err) setError(`No se pudo asignar: ${err}`);
                      setSelected(new Set());
                      void refetch();
                    }}
                    className="absolute inset-0 cursor-pointer opacity-0"
                  >
                    <option value="">Asignar a…</option>
                    {assignees.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.name}
                      </option>
                    ))}
                    <option value="none">Sin asignar</option>
                  </select>
                </label>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  if (!confirmAcrossPages("Archivar")) return;
                  const ids = [...selected];
                  await Promise.all(ids.map((id) => patch(id, { archived: true })));
                  setSelected(new Set());
                }}
              >
                <Archive className="h-4 w-4" /> Archivar
              </Button>
              <button
                type="button"
                className="ml-auto text-[13px] font-medium text-brand-text hover:underline"
                onClick={() => setSelected(new Set())}
              >
                Quitar selección
              </button>
            </div>
          )}
          <div role="table" aria-label="Contactos" className="overflow-hidden rounded-lg border bg-card">
            <div
              role="row"
              className="hidden items-center gap-3 border-b bg-subtle px-4 py-2.5 text-[12px] font-medium text-text-3 md:grid md:grid-cols-[24px_minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.4fr)_56px_minmax(0,1fr)_minmax(0,0.9fr)_120px]"
            >
              <span role="columnheader">
                <input
                  type="checkbox"
                  aria-label="Seleccionar todos los contactos de esta página"
                  ref={(el) => { if (el) el.indeterminate = selection.mixed; }}
                  checked={selection.all}
                  disabled={!selection.canAddPage}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    setSelected((prev) => changeSelection(prev, contacts.map((c) => c.id), checked));
                  }}
                />
              </span>
              <span role="columnheader">Nombre</span>
              <span role="columnheader">Teléfono</span>
              <span role="columnheader">Etapa</span>
              <span role="columnheader">Etiquetas</span>
              <span role="columnheader">Asesor</span>
              <span role="columnheader">Consentimiento</span>
              <span role="columnheader">Último mensaje</span>
              <span role="columnheader" className="w-[120px]">
                <span className="sr-only">Acciones</span>
              </span>
            </div>
            {contacts.map((c) => {
              const dot = stageDot(null, c.stageName);
              const tags = c.tags ?? [];
              return (
                <div
                  key={c.id}
                  role="row"
                  data-pm="row"
                  data-selected={selected.has(c.id) ? "" : undefined}
                  className="group flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3 last:border-b-0 data-[selected]:bg-brand-tint md:grid md:grid-cols-[24px_minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.4fr)_56px_minmax(0,1fr)_minmax(0,0.9fr)_120px]"
                >
                  <span role="cell">
                    <input
                      type="checkbox"
                      aria-label={`Seleccionar a ${c.name}`}
                      checked={selected.has(c.id)}
                      disabled={!selected.has(c.id) && selected.size >= MAX_SELECTION}
                      onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        setSelected((prev) => changeSelection(prev, [c.id], checked));
                      }}
                    />
                  </span>
                  <div role="cell" className="flex min-w-0 flex-1 items-center gap-2.5 md:flex-none">
                    <ContactAvatar name={c.name} seed={c.id} />
                    <div className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{c.name}</span>
                      {c.coexistence && (
                        <span
                          className="mt-0.5 inline-flex max-w-full rounded-full bg-brand-tint px-2 py-0.5 text-[11px] font-medium text-brand-text"
                          title="Sincronizado con WhatsApp Business por Coexistencia"
                        >
                          Coexistencia · {c.coexistence === "ambos" ? "Agenda e historial" : c.coexistence === "agenda" ? "Agenda" : "Historial"}
                        </span>
                      )}
                      {c.archivedAt && <Badge variant="secondary">Archivado</Badge>}
                      {c.prospectStatus && <Badge variant="secondary">
                        {c.prospectStatus === "trashed" ? "Prospecto en papelera" : "Prospecto deshabilitado"}
                      </Badge>}
                    </div>
                    {c.priority && <PriorityBadge value={c.priority} />}
                  </div>
                  <span role="cell" className="w-full text-[13px] tabular-nums md:w-auto">{phoneCompact(c.phone)}</span>
                  <span role="cell" className="min-w-0">
                    {c.stageName && (
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-subtle px-2 py-0.5 text-[12px]">
                        <span className={cn("h-2 w-2 rounded-full", dot.className)} style={dot.style} aria-hidden />
                        {c.stageName}
                      </span>
                    )}
                  </span>
                  <span role="cell" className="flex min-w-0 flex-wrap items-center gap-1">
                    {tags[0] && <TagChip tag={tags[0]} />}
                    {tags.length > 1 && <span className="text-[12px] text-text-3">+{tags.length - 1}</span>}
                  </span>
                  <span role="cell" data-pm="assignee" className="hidden md:block">
                    {c.assignee ? (
                      <span
                        title={c.assignee.name}
                        aria-label={`Asesor: ${c.assignee.name}`}
                        className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-soft text-[10px] font-bold text-brand-text"
                      >
                        {initials(c.assignee.name)}
                      </span>
                    ) : (
                      <span title="Sin asignar" className="text-[12px] text-text-3">
                        —
                      </span>
                    )}
                  </span>
                  <span role="cell" className="min-w-0">
                    {c.waConsent === "opt_in" && <Badge variant="success">Opt-in</Badge>}
                    {c.waConsent === "opt_out" && <Badge variant="destructive">Baja</Badge>}
                    {c.waConsent !== "opt_in" && c.waConsent !== "opt_out" && (
                      <Badge variant="secondary">Sin respuesta</Badge>
                    )}
                  </span>
                  <span role="cell" data-pm="last-message" className="text-[12.5px] text-text-3">
                    {dayShort(c.lastMessageAt)}
                  </span>
                  {/* Las acciones de la fila aparecen al pasar el ratón (como en
                      la maqueta, la tabla queda limpia); en el teléfono, siempre. */}
                  <div role="cell" className="grid shrink-0 grid-cols-4 items-start gap-0.5 max-md:w-full md:ml-auto md:flex md:items-center md:opacity-0 md:transition-opacity md:focus-within:opacity-100 md:group-hover:opacity-100">
                    <Button data-pm="row-secondary" variant="ghost" size="sm" className={`px-2 ${ROW_ICON}`} onClick={(e) => {
                      e.currentTarget.focus({ preventScroll: true });
                      setEditing(c);
                    }}>
                      <Pencil className="h-4 w-4 md:hidden" />
                      <span className="max-md:text-xs">Editar</span>
                    </Button>
                    {/* A quien nunca escribió hay que abrirle la conversación con
                        una plantilla: es regla de Meta, no del CRM. */}
                    <Button
                      data-pm="row-secondary"
                      variant="ghost"
                      size="icon"
                      aria-label="Escribir primero"
                      title="Escribir primero (con plantilla)"
                      onClick={() => setEscribiendo(c)}
                      className={ROW_ICON}
                    >
                      <Send className="h-4 w-4" />
                      <span className="text-xs md:hidden" aria-hidden>Plantilla</span>
                    </Button>
                    <Link href={`/inbox?contact=${c.id}`} className="max-md:block">
                      <Button variant="ghost" size="icon" aria-label="Abrir conversación" className={ROW_ICON}>
                        <MessageSquareText className="h-4 w-4" />
                        <span className="text-xs md:hidden" aria-hidden>Chat</span>
                      </Button>
                    </Link>
                    <Button
                      data-pm="row-secondary"
                      variant="ghost"
                      size="icon"
                      aria-label={c.archivedAt ? "Desarchivar" : "Archivar"}
                      onClick={() => void patch(c.id, { archived: !c.archivedAt })}
                      className={ROW_ICON}
                    >
                      {c.archivedAt ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                      <span className="text-xs md:hidden" aria-hidden>{c.archivedAt ? "Recuperar" : "Archivar"}</span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
          </>
        )}
        {loaded && contacts.length > 0 && total > 0 && (
          <nav
            aria-label="Páginas de contactos"
            className="mt-3 flex items-center justify-between gap-3 text-[12.5px] text-text-3 lg:pr-14"
          >
            <span className="tabular-nums">
              {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} de{" "}
              {total.toLocaleString("es-MX")}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="icon"
                className="h-7 w-7"
                aria-label="Anterior"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="h-7 w-7"
                aria-label="Siguiente"
                disabled={page * PAGE_SIZE >= total}
                onClick={() => setPage((p) => p + 1)}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </nav>
        )}
      </div>

      {managing && viewer.can("contacts.bulk") && (
        <BulkDialog
            distribution={canAssign && seesTeam ? {
              filters: filterParams().toString(), assignees, tags: allTags, stages,
            } : undefined}
          selected={[...selected]}
          initialTag={allTags.some((t) => t.id === tagFilter && !t.system) ? tagFilter : ""}
          onClose={() => setManaging(false)}
          onSaved={() => {
            setSelected(new Set());
            setPage(1);
            if (page === 1) void refetchRef.current();
          }}
        />
      )}

      {editing && (
        <EditDialog
          contact={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void refetchRef.current();
          }}
          onTagsChanged={() => {
            void refetch();
            void loadTags();
          }}
        />
      )}

      {importando && <ImportDialog onClose={() => setImportando(false)} />}

      {escribiendo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Escribir primero"
        >
          <div className="w-full max-w-md rounded-lg border bg-popover p-4 shadow-pop">
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h3 className="font-semibold">
                Escribir a {escribiendo.name}
              </h3>
              <Button variant="ghost" size="sm" onClick={() => setEscribiendo(null)}>
                Cerrar
              </Button>
            </div>
            <StartConversation
              contactId={escribiendo.id}
              onStarted={() => {
                const contactId = escribiendo.id;
                setEscribiendo(null);
                // La Bandeja resuelve por CONTACTO (`?contact=`), no por
                // conversación: con `?conversation=` no seleccionaría nada.
                router.push(`/inbox?contact=${contactId}`);
              }}
            />
          </div>
        </div>
      )}

      {creando && (
        <NewContactDialog
          onClose={() => setCreando(false)}
          onCreated={() => {
            setCreando(false);
            void refetch();
          }}
          onOpenExisting={(contactId) => {
            setCreando(false);
            router.push(`/inbox?contact=${contactId}`);
          }}
        />
      )}
    </PageShell>
  );
}

/**
 * Cápsula de filtro (ronda 3): «+ Etapa» apagada; «Etapa: Nuevo ×» puesta.
 * El <select> nativo va encima, invisible: da teclado, lector de pantalla y
 * el selector del teléfono sin un menú propio.
 */
function FilterChip({
  label,
  ariaLabel,
  value,
  onChange,
  options,
}: {
  label: string;
  ariaLabel: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  const active = value !== "all";
  const current = options.find((o) => o.value === value)?.label ?? value;
  return (
    <span
      data-pm="filter-chip"
      data-active={active ? "" : undefined}
      className={cn(
        "relative inline-flex h-7 max-w-[16rem] items-center gap-1 rounded-full border text-[12.5px]",
        active
          ? "border-brand-soft bg-brand-tint pl-2.5 pr-1 font-medium text-brand-text"
          : "border-dashed border-border-strong px-2.5 text-text-2 hover:bg-accent"
      )}
    >
      <span className="truncate">{active ? `${label}: ${current}` : `+ ${label}`}</span>
      <select
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn("absolute inset-0 cursor-pointer opacity-0", active && "right-6")}
      >
        <option value="all">Todas</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {active && (
        <button
          type="button"
          aria-label={`Quitar filtro ${label}`}
          onClick={() => onChange("all")}
          className="relative z-10 rounded-full p-0.5 hover:bg-brand-soft"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  );
}

function EditDialog({
  contact,
  onClose,
  onSaved,
  onTagsChanged,
}: {
  contact: ContactDto;
  onClose: () => void;
  onSaved: () => void;
  /** 021: etiquetas y consentimiento se guardan al momento, aparte. */
  onTagsChanged: () => void;
}) {
  const [name, setName] = useState(contact.name);
  const [notes, setNotes] = useState(contact.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const nameChanged = name.trim() !== contact.name;
  const notesChanged = notes !== (contact.notes ?? "");

  useLayoutEffect(() => {
    const el = dialog.current;
    const trigger = document.activeElement;
    el?.showModal();
    nameInput.current?.focus();
    return () => {
      el?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  function requestClose() {
    if (inFlight.current) return;
    if ((nameChanged || notesChanged) && !window.confirm("¿Descartar los cambios sin guardar en el nombre o las notas?")) return;
    onClose();
  }

  async function save() {
    if (inFlight.current || !name.trim()) return;
    if (!nameChanged && !notesChanged) return onClose();
    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      // Guardar solo los campos editados. Un cambio de nota no debe marcar el nombre como manual.
      const res = await fetchJson(`/api/contacts/${contact.id}`, jsonInit("PATCH", {
        ...(nameChanged && { name: name.trim() }),
        ...(notesChanged && { notes }),
      }));
      if (!res.ok) {
        const target = nameChanged ? "el contacto" : "la nota";
        setError(res.status === 401 ? "Tu sesión venció. Copia los cambios antes de volver a entrar."
          : res.status === 403 || res.status === 404 ? `${res.error}. Tus cambios siguen aquí.`
          : `No pudimos guardar ${target}. Tus cambios siguen aquí. Vuelve a intentarlo.`);
        return;
      }
      onSaved();
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="edit-contact-title"
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-lg border bg-popover p-0 text-foreground shadow-xl backdrop:bg-overlay"
      onCancel={(e) => { e.preventDefault(); requestClose(); }}
      onKeyDown={(e) => {
        if (e.key !== "Tab" || e.defaultPrevented) return;
        const controls = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(
          "button, input, select, textarea, a[href], [tabindex]"
        )).filter((element) => element.tabIndex >= 0 && !element.matches(":disabled") &&
          element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible");
        const first = controls[0];
        const last = controls.at(-1);
        if (!first || !last) return;
        if (document.activeElement === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }}
      onClick={(e) => { if (e.target === e.currentTarget) requestClose(); }}
    >
      <div className="p-5">
        <h3 id="edit-contact-title" className="mb-4 font-semibold">Editar contacto</h3>
        <form id="edit-contact-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="space-y-1.5">
            <label className="text-sm font-medium" htmlFor="edit-name">
              Nombre
            </label>
            <Input
              id="edit-name"
              ref={nameInput}
              required
              maxLength={120}
              readOnly={saving}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium" htmlFor="edit-notes">
              Notas
            </label>
            <Textarea
              id="edit-notes"
              rows={4}
              maxLength={4000}
              readOnly={saving}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </form>
        <div className="mt-3 border-t pt-3">
          <p className="mb-2 text-sm text-text-2">
            Las etiquetas y el consentimiento se guardan al cambiarlos y se conservan al cerrar.
          </p>
          <ContactTagsCard contactId={contact.id} bare onChanged={onTagsChanged} />
        </div>
        {error && <p role="alert" className="mt-3 rounded-md bg-danger-tint p-2 text-sm text-danger-text">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" disabled={saving} onClick={requestClose}>
            Cerrar
          </Button>
          <Button type="submit" form="edit-contact-form" disabled={saving || !name.trim()}>
            {saving ? "Guardando…" : "Guardar nombre y notas"}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
