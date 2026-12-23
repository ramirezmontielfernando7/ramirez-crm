"use client";

import { OpportunityBadge } from "@/components/inbox/opportunity-badge";
import {
  memo,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import dynamic from "next/dynamic";
import { useVirtualizer, type VirtualItem } from "@tanstack/react-virtual";
import {
  Bot,
  ArrowLeft,
  CheckSquare,
  Megaphone,
  MessageSquarePlus,
  Search,
  Send,
  MessageCircle,
} from "lucide-react";
import Link from "next/link";
import type { ConversationDto, StageDto } from "@/lib/types";
import { tagColorClass, type TagDto } from "@/lib/tags";
import type { MenuAnchor } from "./floating-menu";
import { etiquetaDeOrigen, titularDeOrigen } from "@/lib/anuncios";
import { campaignPendingLabel, campaignReplyLabel } from "@/lib/campaign-inbox";
import { CHANNEL_LABEL, type Channel } from "@/lib/channels";
import type { ConnectionMode } from "@/lib/direct-connection";
import { ChannelBadge } from "@/components/channel-badge";
import { contactLabel, looksLikePhone } from "@/lib/phone-search";
import { cn } from "@/lib/utils";
import { isDemoPhone } from "@/lib/demo";
import { refreshOnboarding, useOnboarding } from "@/components/onboarding/use-onboarding";
import { ContactAvatar } from "@/components/avatar";
import { Button } from "@/components/ui/button";
import { formatTime, previewText } from "./helpers";
import { useViewer } from "@/components/viewer-context";
import {
  assignContacts,
  useAssignees,
} from "@/components/assignment/use-assignees";
import { InboxListHeader } from "./inbox-mode-switch";
import { FilterMenu, type InboxFilter } from "./filter-menu";
import { numberColorFor, numberLabelFor, numberTitle, useWhatsAppNumbers } from "./use-whatsapp-numbers";
import { rowAiBadge } from "@/lib/agent-pause";
import { useAgentsPaused } from "./use-agents-paused";
import { ALL_TAGS } from "@/lib/inbox-filters";
import {
  listQueryParams,
  matchesListQuery,
  type InboxCounts,
  type ListQuery,
  type ListStatus,
} from "@/lib/inbox-list";
import {
  StageCapsule,
  TagsCapsule,
  shortName,
  type PatchRow,
} from "./chat-capsules";
import { useConversationActions } from "./conversation-actions";
import { longPressClass, useLongPress } from "./use-long-press";
import { useInboxCatalogs } from "./use-inbox-catalogs";
import { ListSearch } from "./list-search";
import { usePhone } from "@/lib/use-phone";
import { Collapse } from "@/components/motion";

// La tarjeta de «número sin registrar» solo sale al buscar un teléfono que no
// existe: su código no se baja en el arranque de la Bandeja.
const UnregisteredNumberCard = dynamic(() =>
  import("./unregistered-number").then((mod) => mod.UnregisteredNumberCard),
);

/**
 * Foco por teclado de chips y selector: el anillo de `ui/button`, acento
 * sólido separado del control (el elegido ya ES del color del acento y un
 * anillo pegado se fundiría con él). El suave de los campos
 * (`ring-brand-soft`) queda a ~1.3:1 del fondo: aquí no hay borde que cambie
 * de color para compensarlo, y se veía menos que el del navegador.
 */
const FOCO_SEPARADO =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/**
 * La base ÚNICA de los controles de la barra de filtros (cápsulas, selectores
 * y el ícono de selección): alto fijo y sin relleno vertical, así todos miden
 * lo mismo y comparten el eje aunque el contenido (un contador, la flecha
 * nativa del <select>) sea distinto o la barra envuelva a otra línea.
 */
/**
 * Las cápsulas de cada renglón (etapa, asignado, atención humana, anuncio):
 * UNA medida — 20 px de alto, texto de 10.5 px sin interlineado propio — y
 * relleno suave en vez de borde, así se leen como etiquetas y no como
 * botones, y todas comparten el eje aunque lleven punto o ícono.
 */
const CHIP =
  "inline-flex h-5 min-w-0 items-center gap-1 rounded-full px-2 text-[10.5px] font-medium leading-none";

/**
 * Fluidez PR 2: la lista es VIRTUAL. Solo existen en el DOM las filas que se
 * ven (más un margen arriba y abajo); con 5,000 chats hay ~30 filas, no 5,000.
 * El alto de cada fila se mide al pintarla (las de campaña o anuncio llevan
 * una cápsula más); 84 px es el típico y solo sirve hasta medirla.
 */
const ROW_ESTIMATE = 90;
const ROW_OVERSCAN = 8;
/**
 * Fluidez PR 4: el alto que se supone para la caja de la lista ANTES de
 * medirla (en el HTML del servidor no hay caja que medir). Con esto el
 * servidor ya pinta las primeras ~18 filas; al medirla, se ajusta.
 */
const LIST_HEIGHT_ESTIMATE = 900;
/** Fluidez PR 3: a cuántas filas del final se pide la página siguiente. */
const LOAD_MORE_THRESHOLD = 15;
/** Respiro de la búsqueda antes de preguntarle al servidor. */
const SEARCH_DEBOUNCE_MS = 250;

function EmptyState({ onSeeded }: { onSeeded: () => void }) {
  const [seeding, setSeeding] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { state: onboarding } = useOnboarding();
  const viewer = useViewer();
  const canConnect = viewer.can("settings.manage");
  // Auditoría UX 2026-11 (A1): sin WhatsApp, lo primero es conectarlo.
  const needsWhatsApp = onboarding !== null && !onboarding.whatsappConnected;

  async function seed() {
    setSeeding(true);
    const res = await fetch("/api/seed/demo", { method: "POST" }).catch(
      () => null,
    );
    setSeeding(false);
    if (res?.ok) {
      refreshOnboarding();
      onSeeded();
    } else {
      // El servidor explica en español por qué no se puede (409).
      const body = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setFailed(
        body?.error?.message ??
          "No se pudieron cargar los datos de ejemplo. Inténtalo de nuevo.",
      );
    }
  }

  return (
    <div
      data-inbox-empty
      className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"
    >
      <span className="grid h-12 w-12 place-items-center rounded-xl bg-[var(--accent-wash)] text-brand-text">
        <MessageCircle className="h-6 w-6" strokeWidth={1.7} aria-hidden />
      </span>
      <p className="text-[17px] font-semibold leading-tight text-foreground">
        Aquí llegarán tus chats
      </p>
      <p className="max-w-[260px] text-[13px] leading-5 text-text-3">
        {needsWhatsApp
          ? "Primero conecta tu WhatsApp. Los mensajes de tus clientes aparecerán aquí al momento."
          : "Cuando alguien escriba a tu WhatsApp, su chat aparecerá aquí al momento."}
      </p>
      {needsWhatsApp && canConnect && (
        <Link
          href="/settings/whatsapp"
          className="inline-flex h-9 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90"
        >
          Conectar WhatsApp
        </Link>
      )}
      {failed ? (
        <p role="alert" className="max-w-xs text-xs text-text-3">
          {failed}
        </p>
      ) : (
        <button
          type="button"
          disabled={seeding}
          onClick={() => void seed()}
          className="text-[12.5px] font-medium text-brand-ink hover:underline disabled:opacity-60"
        >
          {seeding ? "Cargando ejemplo…" : "o mira cómo se ve con datos de ejemplo"}
        </button>
      )}
    </div>
  );
}

/**
 * Auditoría UX 2026-11 (A2, punto 6): los chats de ejemplo se dicen y se
 * pueden quitar (quitarlos solo lo hace quien maneja la configuración).
 */
function DemoStrip({ onRemoved }: { onRemoved: () => void }) {
  const { state } = useOnboarding();
  const viewer = useViewer();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!state?.demo) return null;
  const canRemove = viewer.can("settings.manage");

  async function remove() {
    if (!window.confirm("¿Eliminar los chats, contactos y contenidos de demostración de la Biblioteca?")) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/seed/demo", { method: "DELETE" }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setError("No se pudo quitar el ejemplo. Inténtalo de nuevo.");
      return;
    }
    refreshOnboarding();
    onRemoved();
  }

  return (
    <div
      data-demo-strip
      className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b bg-subtle px-4 py-1.5 text-[12px] text-text-2"
    >
      <span className="rounded-full bg-[var(--accent-wash)] px-2 py-px text-[11px] font-semibold text-brand-text">
        Ejemplo
      </span>
      <span className="min-w-0 flex-1">Estos chats son de ejemplo.</span>
      {canRemove && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void remove()}
          className="font-semibold text-brand-ink hover:underline disabled:opacity-60"
        >
          {busy ? "Quitando…" : "Quitar ejemplo"}
        </button>
      )}
      {error && (
        <p role="alert" className="w-full text-danger-text">
          {error}
        </p>
      )}
    </div>
  );
}

/** Memoizado por lo mismo que `MessageThread`: el panel de Detalles no la toca. */
export const ConversationList = memo(function ConversationList({
  conversations: conversationsProp,
  loadedKey,
  counts,
  hasMore,
  loadingMore,
  onLoadMore,
  onListQuery,
  loadError = false,
  onRetry,
  channels,
  selectedId,
  onSelect,
  onSeeded,
  onPatchRow,
  onRemoved,
  topNotice,
}: {
  /** La lista no pudo cargar: se dice y se ofrece reintentar. */
  loadError?: boolean;
  onRetry?: () => void;
  /** Fluidez PR 3: lo cargado (páginas ya filtradas por el servidor). */
  conversations: ConversationDto[] | null;
  /** De qué filtros es lo cargado (`listQueryParams`); null = aún nada. */
  loadedKey: string | null;
  /** Los contadores del servidor (null = aún no llegan). */
  counts: InboxCounts | null;
  /** ¿Quedan páginas por pedir? */
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  /** Cambiaron los filtros: la lista se pide de nuevo con estos. */
  onListQuery: (q: ListQuery) => void;
  /** Canales encendidos en esta instancia (ADR-001). */
  channels: readonly Channel[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onSeeded: () => void;
  /** 034: pinta un cambio de la fila al instante (cápsulas). */
  onPatchRow: PatchRow;
  /** 034: se archivó, recuperó o eliminó un chat. */
  onRemoved: (id: string, kind: "archive" | "restore" | "delete") => void;
  /** Conexión directa (PR 5): el modo por defecto de la organización; null = sin el complemento. */
  directDefaultMode?: ConnectionMode | null;
  /** Una franja bajo el encabezado (p. ej. «Primeros pasos» en el celular). */
  topNotice?: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [stage, setStage] = useState<string>("all");
  const [inbox, setInbox] = useState<Channel | "all">("all");
  const rowRef = useRef<HTMLDivElement>(null);
  // 020: quién atiende. "all" | "mine" | "unassigned" | <userId>. Solo lo
  // ve quien ve a todo el equipo; al asesor el servidor ya le manda lo suyo.
  const viewer = useViewer();
  const seesAll = viewer.can("scope.all");
  const canAssign = viewer.can("assignment.manage");
  const assignees = useAssignees();
  const [owner, setOwner] = useState<string>("all");
  // 034: filtro por etiqueta ("all" = toda etiqueta).
  const [tag, setTag] = useState<string>(ALL_TAGS);
  // 0080: filtro por número oficial ("all" = todos). Solo existe con 2 o más.
  const waNumbers = useWhatsAppNumbers();
  const [numberFilter, setNumberFilter] = useState<string>("all");
  const catalogs = useInboxCatalogs();
  const agentsPaused = useAgentsPaused();
  const canCreateTags = viewer.can("tags.manage");
  // Un fallo de una cápsula se dice en una línea flotante: sin esto, el
  // cambio se revertiría en silencio.
  const [notice, setNotice] = useState<string | null>(null);
  const actions = useConversationActions(onRemoved);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);
  // Selección para asignar en lote.
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkTo, setBulkTo] = useState<string>("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);

  const showCampaigns = filter === "campaigns";
  const showGroups = filter === "groups";
  // Fluidez PR 3: los filtros viajan al servidor. La búsqueda, tras un
  // respiro (no una petición por tecla); mientras, lo cargado se filtra aquí.
  const [sentQuery, setSentQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSentQuery(query.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query]);
  const listQuery: ListQuery = {
    view: showGroups ? "groups" : showCampaigns ? "campaigns" : "main",
    status: showCampaigns || showGroups ? "all" : (filter as ListStatus),
    q: sentQuery,
    stage,
    tag,
    owner: seesAll ? owner : "all",
    channel: inbox,
    number: numberFilter,
  };
  const listKey = listQueryParams(listQuery).toString();
  const listQueryNow = useRef(listQuery);
  listQueryNow.current = listQuery;
  useEffect(() => onListQuery(listQueryNow.current), [listKey, onListQuery]);

  const loading = conversationsProp === null;
  /** Lo cargado aún es de otros filtros (la página nueva viene en camino). */
  const pending = loadedKey !== listKey;
  const conversations = conversationsProp ?? [];
  // La MISMA regla del servidor sobre lo cargado, con la búsqueda tal como
  // se teclea: un cambio propio (archivar, leer, mover de etapa) se ve ya.
  const visibleQuery: ListQuery = { ...listQuery, q: query };
  const visible = conversations.filter((c) =>
    matchesListQuery(c, visibleQuery, viewer.userId),
  );
  // «Número no registrado»: parece teléfono y ninguna conversación lo tiene
  // (lo cuenta el servidor, con esta misma búsqueda).
  const sinRegistrar =
    looksLikePhone(query) &&
    counts !== null &&
    counts.q === query.trim() &&
    counts.queryHits === 0;
  const inboxCount = (ch: Channel) => counts?.channels[ch] ?? 0;
  const humanos = counts?.humano ?? 0;
  const anuncios = counts?.anuncios ?? 0;
  const campaignCount = counts?.campaignPending ?? 0;
  const scrollRef = useRef<HTMLDivElement>(null);
  // Si lo cargado quedó todo fuera del filtro (p. ej. se archivó lo último
  // que había) pero el servidor tiene más, se pide sin esperar al scroll.
  const needMore = !pending && visible.length === 0 && hasMore && !loadingMore;
  useEffect(() => {
    if (needMore) onLoadMore();
  }, [needMore, onLoadMore]);

  const filtros: { id: typeof filter; label: string; count: number }[] = [
    { id: "all", label: "Todas", count: counts?.all ?? 0 },
    { id: "unread", label: "No leídas", count: counts?.unread ?? 0 },
    // 034: siempre a la vista, junto a «Todas» y «No leídas».
    { id: "archived", label: "Archivados", count: counts?.archived ?? 0 },
  ];
  // Sin ninguna conversación de anuncio el filtro no aparece: a quien no
  // anuncia no se le pinta un botón que siempre dice 0. Si está elegido, se
  // queda, para poder salir de él aunque el contador baje a cero.
  // 020: los chats que esperan a una persona (la IA hizo handoff).
  if (humanos > 0 || filter === "humano") {
    filtros.push({ id: "humano", label: "Atención humana", count: humanos });
  }
  if (anuncios > 0 || filter === "anuncios") {
    filtros.push({ id: "anuncios", label: "Anuncios", count: anuncios });
  }
  // 041: los chats que abrió una campaña y nadie ha respondido. Sin ninguno,
  // no aparece (igual que «Anuncios»). Abierta, cuenta lo que muestra.
  if (campaignCount > 0 || showCampaigns || counts?.groupsEnabled) {
    filtros.push({
      id: "campaigns",
      label: "Campañas",
      count: showCampaigns ? (counts?.campaigns ?? 0) : campaignCount,
    });
  }
  if (counts?.groupsEnabled)
    filtros.push({ id: "groups", label: "Grupos", count: counts.groups ?? 0 });
  // Lo que la cápsula de filtros diría, para el buscador abierto que la tapa.
  const extraFiltros =
    (stage !== "all" ? 1 : 0) +
    (seesAll && owner !== "all" ? 1 : 0) +
    (tag !== ALL_TAGS ? 1 : 0) +
    (numberFilter !== "all" ? 1 : 0);
  const filtroPuesto =
    filter === "all" && extraFiltros === 0
      ? null
      : `${filtros.find((f) => f.id === filter)?.label ?? "Todas"}${extraFiltros > 0 ? ` +${extraFiltros}` : ""}`;
  // Con un solo canal encendido no hay bandejas que distinguir: ni marca en
  // los renglones ni filtro. La pantalla queda exactamente como antes de 014.
  const multiChannel = channels.length > 1;

  // Etapas presentes en la bandeja (las cuenta el servidor), más la elegida.
  const stages: string[] = [...(counts?.stages ?? [])];
  if (stage !== "all" && !stages.includes(stage)) stages.push(stage);

  // 034: etiquetas que llevan los chats de la bandeja (más la elegida, para
  // poder salir de ella aunque ya ningún chat la lleve).
  const tagsPresent = new Map<string, string>(counts?.tags ?? []);
  if (tag !== ALL_TAGS && !tagsPresent.has(tag)) {
    tagsPresent.set(
      tag,
      catalogs.tags.find((t) => t.id === tag)?.name ?? "Etiqueta",
    );
  }
  const tagOptions = [...tagsPresent].sort((a, b) =>
    a[1].localeCompare(b[1], "es"),
  );

  // Personas en el selector: el equipo (si se puede leer) más quien aparezca
  // asignado en la bandeja.
  const owners = new Map<string, string>();
  for (const a of assignees) owners.set(a.userId, a.name);
  for (const [id, name] of counts?.owners ?? []) {
    if (!owners.has(id)) owners.set(id, name);
  }

  function togglePick(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function stopSelecting() {
    setSelecting(false);
    setPicked(new Set());
    setBulkError(null);
  }

  async function assignPicked() {
    const contactIds = conversations
      .filter((c) => picked.has(c.id))
      .map((c) => c.contact.id);
    if (contactIds.length === 0) return;
    setBulkBusy(true);
    setBulkError(null);
    const err = await assignContacts(contactIds, bulkTo === "" ? null : bulkTo);
    setBulkBusy(false);
    if (err) {
      setBulkError(err);
      return;
    }
    stopSelecting();
    onSeeded();
  }

  // Ronda 3: «Todos · No leídos · Míos · Campañas» como segmentado bajo el
  // buscador; lo demás (Archivados, Atención humana, Anuncios, etapa,
  // etiqueta, persona) vive en el embudo de filtros del encabezado.
  const quick: { id: string; label: string; on: boolean; pick: () => void }[] =
    [
      {
        id: "all",
        label: "Todos",
        on: filter === "all" && (!seesAll || owner === "all"),
        pick: () => {
          setFilter("all");
          if (seesAll) setOwner("all");
        },
      },
      {
        id: "unread",
        label: "No leídos",
        on: filter === "unread",
        pick: () => setFilter("unread"),
      },
    ];
  if (seesAll) {
    quick.push({
      id: "mine",
      label: "Míos",
      on: owner === "mine" && filter === "all",
      pick: () => {
        setFilter("all");
        setOwner("mine");
      },
    });
  }
  if (campaignCount > 0 || showCampaigns || counts?.groupsEnabled) {
    quick.push({
      id: "campaigns",
      label: "Campañas",
      on: showCampaigns,
      pick: () => setFilter("campaigns"),
    });
  }
  if (counts?.groupsEnabled) {
    quick.push({
      id: "groups",
      label: "Grupos",
      on: showGroups,
      pick: () => setFilter("groups"),
    });
  }
  const searchRef = useRef<HTMLInputElement>(null);
  const phone = usePhone();
  // Ronda 4: la búsqueda es una lupa en el encabezado; el cuadro aparece al
  // tocarla (o con «/») y se queda mientras haya texto.
  const [searchOpen, setSearchOpen] = useState(false);
  const showSearch = searchOpen || query !== "";
  // Teléfono: al tocar la lupa el título se vuelve la caja de búsqueda.
  const phoneSearching = phone && searchOpen;
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
      )
        return;
      setSearchOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="relative flex h-full flex-col">
      <InboxListHeader
        current="inbox"
        flush
        rowRef={rowRef}
        searchBar={
          phoneSearching ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setSearchOpen(false);
                }}
                aria-label="Cerrar búsqueda"
                data-testid="phone-search-back"
                className="btn-r3 g ic shrink-0"
              >
                <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
              </button>
              <ListSearch
                ref={searchRef}
                autoFocus
                className="min-w-0 flex-1"
                onClose={() => setSearchOpen(false)}
                query={query}
                onQuery={setQuery}
                placeholder="Buscar chats, contactos o etiquetas"
                hint={filtroPuesto}
              />
            </div>
          ) : undefined
        }
        actions={
          <>
            {canAssign && !selecting && (
              <button
                onClick={() => setSelecting(true)}
                aria-label="Seleccionar varios"
                title="Seleccionar varios"
                className="btn-r3 g ic"
              >
                <CheckSquare className="h-4 w-4" strokeWidth={1.75} />
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                searchOpen
                  ? (setQuery(""), setSearchOpen(false))
                  : setSearchOpen(true)
              }
              aria-label="Buscar conversación (tecla /)"
              aria-pressed={searchOpen}
              title="Buscar (/)"
              className={cn("btn-r3 g ic", searchOpen && "soft")}
            >
              <Search className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <FilterMenu
              variant="icon"
              filtros={filtros}
              filter={filter}
              onFilter={setFilter}
              stages={stages}
              stage={stage}
              onStage={setStage}
              tags={tagOptions}
              tag={tag}
              onTag={setTag}
              owners={seesAll ? [...owners] : null}
              owner={owner}
              onOwner={setOwner}
              numbers={waNumbers.map((n) => [n.id, numberTitle(n)] as [string, string])}
              number={numberFilter}
              onNumber={setNumberFilter}
            />
          </>
        }
      />
      <div
        className={cn(
          "inbox-list-top flex shrink-0 flex-col gap-2 px-4 pb-2.5 pt-0",
          phoneSearching && "hidden",
        )}
      >
        {/* En el teléfono el buscador vive en el encabezado (lupa → caja). */}
        {!phone && (
          <ListSearch
            ref={searchRef}
            autoFocus={searchOpen}
            className={showSearch ? undefined : "hidden"}
            onClose={() => setSearchOpen(false)}
            query={query}
            onQuery={setQuery}
            placeholder={
              phone
                ? "Buscar chats, contactos o etiquetas"
                : "Buscar nombre, teléfono o mensaje"
            }
            hint={filtroPuesto}
          />
        )}
        <div className="inbox-filter-strip flex items-center gap-1.5">
          <div
            role="group"
            aria-label="Mostrar"
            className="inbox-quick-filters flex flex-wrap items-center gap-1.5"
          >
            {quick.map((q) => (
              <button
                key={q.id}
                type="button"
                aria-pressed={q.on}
                onClick={q.pick}
                className={cn(
                  "h-[26px] rounded-full border px-2.5 text-[12.5px] font-medium transition-colors",
                  FOCO_SEPARADO,
                  q.on
                    ? "border-brand-soft bg-brand-tint text-brand-ink"
                    : "text-text-2 hover:bg-accent",
                )}
              >
                {q.label}
                {(q.id === "unread" || q.id === "groups") &&
                (q.id === "groups"
                  ? (counts?.groupUnread ?? 0)
                  : (counts?.unread ?? 0)) > 0 ? (
                  <b className="ml-1 font-semibold text-brand-text">
                    {q.id === "groups"
                      ? (counts?.groupUnread ?? 0)
                      : (counts?.unread ?? 0)}
                  </b>
                ) : null}
              </button>
            ))}
          </div>
          {multiChannel && (
            <div className="ml-auto flex items-center gap-1">
              {channels.map((ch) => {
                const on = inbox === ch;
                return (
                  <button
                    key={ch}
                    onClick={() => setInbox(on ? "all" : ch)}
                    aria-pressed={on}
                    title={
                      on
                        ? "Ver todas las bandejas"
                        : `Ver solo ${CHANNEL_LABEL[ch]}`
                    }
                    className={cn(
                      "flex items-center gap-0.5 rounded-full border py-[3px] pl-[5px] pr-1.5 text-[11.5px] font-medium transition-colors",
                      FOCO_SEPARADO,
                      on
                        ? "border-brand bg-brand-veil text-foreground"
                        : "text-text-3 hover:bg-accent",
                      inbox !== "all" && !on && "opacity-45",
                    )}
                  >
                    <ChannelBadge
                      channel={ch}
                      className="h-[13px] w-[13px] rounded-[4px]"
                    />
                    {inboxCount(ch)}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {agentsPaused && (
        <p
          data-ai-paused-notice
          title="Los agentes de IA están en pausa: los chats nuevos pasan a una persona"
          className="flex shrink-0 items-center gap-1.5 border-b bg-warning-tint px-4 py-1 text-[11.5px] font-medium text-warning-text"
        >
          <Bot className="h-3 w-3" aria-hidden />
          IA en pausa
        </p>
      )}

      {topNotice}
      <DemoStrip onRemoved={onSeeded} />

      <Collapse open={selecting}>
        <div className="space-y-2 border-b bg-subtle px-4 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold">
              {picked.size === 1
                ? "1 seleccionado"
                : `${picked.size} seleccionados`}
            </span>
            <Button size="sm" variant="ghost" onClick={stopSelecting}>
              Cancelar
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={bulkTo}
              onChange={(e) => setBulkTo(e.target.value)}
              aria-label="Asignar seleccionados a"
              className="h-8 min-w-0 flex-1 rounded-md border border-input bg-card px-2 text-[12.5px]"
            >
              <option value="">Sin asignar</option>
              {assignees.map((a) => (
                <option key={a.userId} value={a.userId}>
                  {a.name}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              disabled={picked.size === 0 || bulkBusy}
              onClick={() => void assignPicked()}
            >
              {bulkBusy ? "Asignando…" : "Asignar"}
            </Button>
          </div>
          {bulkError && (
            <p className="text-[11px] text-danger-text">{bulkError}</p>
          )}
        </div>
      </Collapse>

      <div ref={scrollRef} className="inbox-scroll flex-1 overflow-y-auto">
        {loading && loadError ? (
          <div role="alert" className="p-6 text-center text-sm">
            <p className="font-medium">No pudimos cargar tus chats.</p>
            <p className="mt-1 text-xs text-text-3">Revisa tu conexión e intenta de nuevo.</p>
            {onRetry && (
              <Button className="mt-3" size="sm" onClick={onRetry}>
                Reintentar
              </Button>
            )}
          </div>
        ) : loading || (visible.length === 0 && pending) ? (
          <p className="p-6 text-center text-xs text-text-3">Cargando…</p>
        ) : visible.length === 0 && sinRegistrar ? (
          // Un teléfono que no existe en NINGUNA conversación (sin importar los
          // filtros: si solo lo esconde un filtro, no está «sin registrar»).
          // También en una bandeja vacía: ahí es justo cuando más se necesita.
          <UnregisteredNumberCard
            query={query}
            onOpenChat={(id) => {
              onSeeded();
              onSelect(id);
            }}
          />
        ) : counts?.total === 0 &&
          campaignCount === 0 &&
          !showCampaigns &&
          !showGroups ? (
          <EmptyState onSeeded={onSeeded} />
        ) : visible.length === 0 && (hasMore || counts === null) ? (
          <p className="p-6 text-center text-xs text-text-3">Cargando…</p>
        ) : visible.length === 0 ? (
          <p className="p-6 text-center text-xs text-text-3">
            Sin resultados para este filtro.
          </p>
        ) : (
          <VirtualRows
            items={visible}
            scrollRef={scrollRef}
            selectedId={selectedId}
            onEndReached={hasMore && !loadingMore ? onLoadMore : undefined}
            renderRow={(c, v, measureRef) => (
              <ConversationRow
                key={v.key}
                index={v.index}
                start={v.start}
                measureRef={measureRef}
                agentsPaused={agentsPaused}
                c={c}
                active={selectedId === c.id}
                selecting={selecting}
                picked={picked.has(c.id)}
                multiChannel={multiChannel}
                numberLabel={numberLabelFor(waNumbers, c.waNumberId)}
                numberColor={numberColorFor(waNumbers, c.waNumberId)}
                stages={catalogs.stages}
                tagCatalog={catalogs.tags}
                canCreateTags={canCreateTags}
                onCatalogAdd={catalogs.addTag}
                onSelect={onSelect}
                onTogglePick={togglePick}
                onPatchRow={onPatchRow}
                onRefetch={onSeeded}
                onError={setNotice}
                onOpenMenu={actions.openMenu}
              />
            )}
          />
        )}
      </div>
      {actions.element}
      {notice && (
        <p
          role="status"
          className="fixed bottom-4 left-1/2 z-[70] max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-md border bg-popover px-3 py-2 text-[12.5px] shadow-pop"
        >
          {notice}
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="ml-2 font-semibold text-brand-text hover:underline"
          >
            Cerrar
          </button>
        </p>
      )}
      {/* App móvil (maqueta B): «Nuevo chat» abajo a la derecha, como WhatsApp.
          Abre el buscador: al escribir un número nuevo sale su tarjeta. */}
      {!selecting && !viewer.newChatsBlocked && (
        <button
          type="button"
          aria-label="Nuevo chat"
          data-testid="inbox-new-chat-fab"
          onClick={() => {
            setSearchOpen(true);
            searchRef.current?.focus();
          }}
          className="absolute bottom-[calc(94px+env(safe-area-inset-bottom))] right-4 z-10 grid h-14 w-14 place-items-center rounded-2xl bg-brand text-brand-fg shadow-[0_6px_16px_color-mix(in_srgb,var(--accent)_35%,transparent)] transition-transform active:scale-95 lg:hidden"
        >
          <MessageSquarePlus className="h-6 w-6" strokeWidth={1.8} />
        </button>
      )}
    </div>
  );
});

/**
 * Fluidez PR 2: la lista virtual, aparte de `ConversationList` a propósito.
 * Al bajar, el virtualizador vuelve a pintar SOLO este componente (qué filas
 * tocan y dónde van); los filtros, contadores y el encabezado de la lista no
 * se recalculan en cada cuadro de scroll.
 */
function VirtualRows({
  items: visible,
  scrollRef,
  selectedId,
  onEndReached,
  renderRow,
}: {
  items: ConversationDto[];
  /** Fluidez PR 3: se acerca el final de lo cargado (undefined = no pedir más). */
  onEndReached?: () => void;
  /** La caja con scroll (la columna de la lista). */
  scrollRef: RefObject<HTMLDivElement | null>;
  selectedId: string | null;
  renderRow: (
    c: ConversationDto,
    v: VirtualItem,
    measureRef: (el: HTMLElement | null) => void,
  ) => ReactNode;
}) {
  const virtualizer = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_ESTIMATE,
    overscan: ROW_OVERSCAN,
    initialRect: { width: 0, height: LIST_HEIGHT_ESTIMATE },
    getItemKey: (i) => visible[i]?.id ?? i,
    // React 19: sin `flushSync` en cada evento de scroll (avisa en consola y
    // no hace falta; la fila nueva llega en el siguiente cuadro).
    useFlushSync: false,
  });
  // Fluidez PR 3: a LOAD_MORE_THRESHOLD filas del final, la página siguiente.
  const pintadas = virtualizer.getVirtualItems();
  const lastIndex = pintadas[pintadas.length - 1]?.index ?? -1;
  const nearEnd = lastIndex >= visible.length - LOAD_MORE_THRESHOLD;
  useEffect(() => {
    if (nearEnd) onEndReached?.();
  }, [nearEnd, onEndReached]);

  // El chat abierto queda a la vista aunque se haya elegido desde fuera de la
  // lista (`/inbox?contact=…`) o un filtro lo haya movido: si su fila no está
  // pintada o está fuera del recuadro, se baja (o sube) hasta ella. Solo
  // cuando cambia el chat abierto, no en cada refresco de la lista. Se revisa
  // unos cuadros más: las filas que se pintan al llegar se miden y pueden
  // empujar la elegida un poco fuera.
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  useEffect(() => {
    if (!selectedId) return;
    let cuadro = 0;
    const traer = (intentos: number) => {
      const i = visibleRef.current.findIndex((c) => c.id === selectedId);
      if (i < 0) return;
      const caja = scrollRef.current;
      const fila = caja?.querySelector(`[data-index="${i}"]`);
      if (caja && fila) {
        const a = fila.getBoundingClientRect();
        const b = caja.getBoundingClientRect();
        if (a.top >= b.top && a.bottom <= b.bottom) return;
      }
      virtualizer.scrollToIndex(i, { align: "auto" });
      if (intentos > 0)
        cuadro = requestAnimationFrame(() => traer(intentos - 1));
    };
    traer(10);
    return () => cancelAnimationFrame(cuadro);
  }, [selectedId, virtualizer, scrollRef]);

  // Teclado: ↑/↓ pasan al chat de arriba/abajo aunque su fila aún no exista
  // (la lista virtual solo pinta lo que se ve): primero se lleva la fila a la
  // vista y luego se le da el foco. Con la tecla sostenida, la siguiente
  // pulsación puede llegar antes de que la fila nueva exista: se cuenta desde
  // la fila PEDIDA, no desde la que aún tiene el foco.
  const focoPendiente = useRef<number | null>(null);
  function onListKeyDown(e: KeyboardEvent<HTMLUListElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const desde = (e.target as HTMLElement).closest<HTMLElement>(
      "[data-index]",
    );
    if (!desde || !(e.target as HTMLElement).matches("[data-row-main]")) return;
    const base = focoPendiente.current ?? Number(desde.dataset.index);
    const i = Math.min(
      Math.max(base + (e.key === "ArrowDown" ? 1 : -1), 0),
      visible.length - 1,
    );
    e.preventDefault();
    focoPendiente.current = i;
    virtualizer.scrollToIndex(i, { align: "auto" });
    const enfocar = (intentos: number) => {
      if (focoPendiente.current !== i) return; // ya se pidió otra
      const btn = scrollRef.current?.querySelector<HTMLElement>(
        `[data-index="${i}"] [data-row-main]`,
      );
      if (btn || intentos === 0) {
        focoPendiente.current = null;
        btn?.focus({ preventScroll: true });
      } else requestAnimationFrame(() => enfocar(intentos - 1));
    };
    enfocar(20);
  }

  return (
    <ul
      onKeyDown={onListKeyDown}
      className="relative"
      style={{ height: virtualizer.getTotalSize() }}
    >
      {virtualizer.getVirtualItems().map((v) => {
        const c = visible[v.index];
        return c ? renderRow(c, v, virtualizer.measureElement) : null;
      })}
    </ul>
  );
}

/**
 * Una fila de la lista. Es un componente (y no un `map` en línea) porque
 * lleva su propia pulsación larga. Estructura, de afuera hacia adentro:
 *
 *   li > div.fila (fondo, clic derecho, pulsación larga)
 *          ├─ <button> avatar + nombre + preview     ← abre el chat
 *          └─ div  cápsulas (Etapa · Etiquetas · Asignado)
 *
 * Las cápsulas son botones PROPIOS y quedan fuera del botón principal: un
 * botón dentro de otro no es HTML válido y el clic de una no debe abrir el chat.
 */
const ConversationRow = memo(function ConversationRow({
  index,
  start,
  measureRef,
  c,
  active,
  selecting,
  picked,
  multiChannel,
  numberLabel,
  numberColor,
  agentsPaused,
  stages,
  tagCatalog,
  canCreateTags,
  onCatalogAdd,
  onSelect,
  onTogglePick,
  onPatchRow,
  onRefetch,
  onError,
  onOpenMenu,
}: {
  /** Fluidez PR 2: posición en la lista virtual y dónde empieza (px). */
  index: number;
  start: number;
  /** Mide el alto real de la fila al pintarla. */
  measureRef: (el: HTMLElement | null) => void;
  c: ConversationDto;
  active: boolean;
  selecting: boolean;
  picked: boolean;
  multiChannel: boolean;
  /** 0080: nombre del número oficial por el que habla el chat (null = un solo número). */
  numberLabel: string | null;
  numberColor: string | null;
  /** Pausa general de los agentes (se avisa en el encabezado, no en la fila). */
  agentsPaused: boolean;
  stages: StageDto[];
  tagCatalog: TagDto[];
  canCreateTags: boolean;
  onCatalogAdd: (tag: TagDto) => void;
  onSelect: (id: string) => void;
  onTogglePick: (id: string) => void;
  onPatchRow: PatchRow;
  onRefetch: () => void;
  onError: (message: string) => void;
  onOpenMenu: (
    target: Pick<ConversationDto, "id" | "archivedAt">,
    anchor: MenuAnchor,
  ) => void;
}) {
  const unread = c.unreadCount > 0;
  // Clic derecho (escritorio) y pulsación larga (touch) abren el MISMO menú.
  const press = useLongPress((x, y) => onOpenMenu(c, { kind: "point", x, y }));
  // 034: IA activa = punto verde; en pausa o esperando a una persona = naranja.
  // El texto completo («Requiere humano · sin asignar»…) vive solo en Detalles.
  const aiBadge = rowAiBadge({ ...c, orgPaused: agentsPaused });
  const aiOn = aiBadge === "on";
  // El texto de ayuda explica el estado; el nombre accesible sigue siendo corto.
  const aiHint = aiOn
    ? "Atendido por un agente de IA"
    : c.handoffAt
      ? "Agente de IA en pausa: esperando a una persona"
      : "Agente de IA en pausa en este chat";

  return (
    <li
      // Fluidez PR 1: sin animación de entrada (con miles de filas, montar
      // una animación por fila congelaba la Bandeja). PR 2: la lista es
      // virtual; cada fila se coloca en su `start` y se mide al pintarse.
      ref={measureRef}
      data-index={index}
      data-active={active ? "true" : undefined}
      style={{ transform: `translateY(${start}px)` }}
      className="inbox-row absolute left-0 top-0 w-full border-b"
    >
      <div
        {...press}
        data-conversation-row={c.id}
        className={cn(
          "transition-colors duration-150",
          longPressClass,
          // Ronda 3 (.lrow.on): fondo del acento y raya de 3 px a la izquierda.
          active
            ? "bg-[var(--accent-wash)] shadow-[inset_3px_0_0_var(--accent)]"
            : "hover:bg-row-hover",
        )}
      >
        <button
          data-row-main
          onClick={() => (selecting ? onTogglePick(c.id) : onSelect(c.id))}
          aria-pressed={selecting ? picked : undefined}
          className={cn(
            "flex w-full items-start gap-3 px-4 pb-0 pt-2.5 text-left",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          )}
        >
          {selecting && (
            <input
              type="checkbox"
              readOnly
              tabIndex={-1}
              checked={picked}
              aria-label={`Seleccionar a ${contactLabel(c.contact)}`}
              className="mt-2.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
            />
          )}
          <span className="row-avatar relative shrink-0">
            <ContactAvatar
              name={contactLabel(c.contact)}
              seed={c.contact.id}
              size="md"
            />
            {aiBadge !== "none" && (
              // El robot en un círculo blanco en la esquina del avatar: verde =
              // la IA atiende, naranja = en pausa o esperando a una persona.
              <span
                role="img"
                aria-label={aiOn ? "IA activa" : "IA en pausa"}
                title={aiHint}
                data-ai-badge={aiBadge}
                className={cn(
                  "absolute -bottom-[3px] -right-[3px] grid h-[18px] w-[18px] place-items-center rounded-full bg-surface",
                  aiOn ? "text-success-text" : "text-warning-text",
                )}
              >
                <Bot className="h-3 w-3" strokeWidth={1.75} aria-hidden />
                <span
                  className={cn("sr-only", aiOn ? "bg-success" : "bg-warning")}
                />
              </span>
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 self-center">
                {multiChannel && <ChannelBadge channel={c.channel} />}
                <span
                  data-row-name
                  className="truncate text-[13.5px] font-medium leading-5 text-foreground"
                >
                  {contactLabel(c.contact)}
                </span>
                {numberLabel && (
                  <span
                    data-number-chip
                    title={`Número de WhatsApp: ${numberLabel}`}
                    className={cn(
                      "max-w-[7rem] shrink-0 truncate rounded-full px-1.5 text-[10.5px] font-semibold leading-4",
                      tagColorClass(numberColor)
                    )}
                  >
                    {numberLabel}
                  </span>
                )}
                {isDemoPhone(c.contact.phone) && (
                  <span
                    data-demo-pill
                    className="shrink-0 rounded-full bg-[var(--accent-wash)] px-1.5 text-[10.5px] font-semibold leading-4 text-brand-text"
                  >
                    Ejemplo
                  </span>
                )}
              </span>
              <span
                data-row-time
                className={cn(
                  "shrink-0 text-[11.5px] leading-4 tabular-nums",
                  unread ? "font-semibold text-brand-ink" : "text-text-3",
                )}
              >
                <RowTime iso={c.lastMessageAt} />
              </span>
            </span>
            <span className="mt-0.5 flex items-center justify-between gap-2">
              <span
                data-row-preview
                className={cn(
                  "truncate text-[13px] leading-5",
                  unread ? "text-foreground" : "text-text-3",
                )}
              >
                {previewText(c.preview)}
              </span>
              {unread && (
                <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-brand px-1.5 text-[11px] font-semibold tabular-nums text-brand-fg">
                  {c.unreadCount}
                </span>
              )}
            </span>
          </span>
        </button>
        {/* Alineadas con el texto (avatar de 36 px + 12 px = 64 px). */}
        <div className="relative flex flex-col gap-1 pb-2 pl-16 pr-4 pt-0.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <StageCapsule
              conversation={c}
              stages={stages}
              onPatch={onPatchRow}
              onRefetch={onRefetch}
              onError={onError}
            />
            {c.opportunityTitle && <OpportunityBadge title={c.opportunityTitle} />}
            <TagsCapsule
              conversation={c}
              catalog={tagCatalog}
              canCreate={canCreateTags}
              onCatalogAdd={onCatalogAdd}
              onPatch={onPatchRow}
              onRefetch={onRefetch}
              onError={onError}
            />
            {c.assignee && (
              <span
                data-row-assignee
                title={`Atiende: ${c.assignee.name}`}
                className="ml-auto inline-flex h-5 max-w-[7rem] shrink-0 items-center gap-1 rounded-full border border-border-strong bg-surface py-0 pl-0.5 pr-2 text-[11px] leading-none text-text-2"
              >
                <ContactAvatar
                  name={c.assignee.name}
                  size="xs"
                  className="h-4 w-4 text-[8px]"
                />
                <span className="truncate">{shortName(c.assignee.name)}</span>
              </span>
            )}
          </div>
          {c.campaign && (
            <span
              data-campaign-chip={c.campaign.state}
              className={cn(
                CHIP,
                "self-start",
                c.campaign.state === "replied"
                  ? "bg-brand-tint text-brand-text"
                  : "bg-chip text-text-2",
              )}
            >
              <Send className="h-3 w-3 shrink-0" strokeWidth={2} />
              <span className="truncate">
                {c.campaign.state === "replied"
                  ? campaignReplyLabel(c.campaign.name)
                  : campaignPendingLabel(c.campaign.name)}
              </span>
            </span>
          )}
          {c.anuncio && (
            <span
              className={cn(CHIP, "self-start bg-info-tint text-info-text")}
              title={titularDeOrigen(c.anuncio.headline, c.anuncio.sourceType)}
            >
              <Megaphone className="h-3 w-3 shrink-0" strokeWidth={2} />
              <span className="truncate">
                {etiquetaDeOrigen(c.anuncio.sourceType)}
                {c.anuncio.headline ? ` · ${c.anuncio.headline}` : ""}
              </span>
            </span>
          )}
        </div>
      </div>
    </li>
  );
});

const sinSuscripcion = () => () => {};

/**
 * Fluidez PR 4 — La hora de la fila, con la zona horaria y el idioma del
 * NAVEGADOR. El HTML del servidor (otra zona, otro Intl) la deja vacía y se
 * pone en cuanto la página despierta en el navegador: si el servidor pusiera
 * la suya, el navegador la tendría que corregir fila por fila.
 */
function RowTime({ iso }: { iso: string | null }) {
  const enNavegador = useSyncExternalStore(
    sinSuscripcion,
    () => true,
    () => false,
  );
  return <>{enNavegador ? formatTime(iso) : ""}</>;
}
