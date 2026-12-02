"use client";

import { useCallback, useEffect, useState } from "react";
import { BookOpenCheck, Check, Globe, MessagesSquare, Pencil, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { EmptyState } from "@/components/ui/empty-state";
import { ConfirmDialog } from "@/components/lab/confirm-dialog";
import { call, formatDate } from "@/components/lab/agents-api";

type Learning = {
  enabled: boolean;
  status: "idle" | "running" | "failed";
  progress: { done: number; total: number };
  learnedTotal: number;
  lastRunAt: string | null;
  lastError: string | null;
};
type Entry = {
  id: string;
  kind: "qa" | "block";
  question: string | null;
  answer: string | null;
  content: string | null;
  status: "active" | "pending";
  count: number;
  learnedAt: string | null;
};
type Data = { learning: Learning; entries: Entry[] };

/**
 * 050 — «Aprender de mis chats», como el agente nativo de Meta: el dueño lo
 * enciende, la IA lee los chats del negocio y escribe lo que aprendió como
 * conocimiento del agente. Lo de precios y promociones espera su
 * confirmación; editar o confirmar algo lo vuelve suyo (sale de esta lista).
 */
export function LearningClient({ embedded = false }: { embedded?: boolean } = {}) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; question: string; answer: string; content: string } | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [site, setSite] = useState("");
  const [siteBusy, setSiteBusy] = useState(false);
  const [siteMsg, setSiteMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await call<Data>("/api/lab/learning");
    if (r.ok) setData(r.data);
    else setError(r.message);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Mientras aprende, se actualiza solo.
  useEffect(() => {
    if (data?.learning.status !== "running") return;
    const t = setInterval(() => void load(), 2500);
    return () => clearInterval(t);
  }, [data?.learning.status, load]);

  async function toggle(next: boolean) {
    setBusy(true);
    setError(null);
    const r = await call("/api/lab/learning", { method: "PUT", json: { enabled: next } });
    setBusy(false);
    if (!r.ok) setError(r.message);
    void load();
  }

  async function learnNow() {
    setBusy(true);
    setError(null);
    const r = await call("/api/lab/learning/run", { method: "POST" });
    setBusy(false);
    if (!r.ok) setError(r.message);
    void load();
  }

  async function confirm(e: Entry) {
    const r = await call(`/api/kb/${encodeURIComponent(e.id)}`, { method: "PATCH", json: {} });
    if (!r.ok) setError(r.message);
    void load();
  }

  async function remove(e: Entry) {
    const r = await call(`/api/kb/${encodeURIComponent(e.id)}`, { method: "DELETE" });
    if (!r.ok) setError(r.message);
    void load();
  }

  async function saveEdit() {
    if (!editing) return;
    const json = editing.content ? { content: editing.content } : { question: editing.question, answer: editing.answer };
    const r = await call(`/api/kb/${encodeURIComponent(editing.id)}`, { method: "PATCH", json });
    if (!r.ok) return setError(r.message);
    setEditing(null);
    void load();
  }

  async function learnSite() {
    if (!site.trim() || siteBusy) return;
    setSiteBusy(true);
    setSiteMsg(null);
    const r = await call<{ pages: number; created: number }>("/api/lab/learning/website", { method: "POST", json: { url: site } });
    setSiteBusy(false);
    if (!r.ok) return setSiteMsg({ ok: false, text: r.message });
    const { pages, created } = r.data;
    setSiteMsg({
      ok: true,
      text:
        created > 0
          ? `Leí ${pages} ${pages === 1 ? "página" : "páginas"} y aprendí ${created} ${created === 1 ? "cosa nueva" : "cosas nuevas"}. Revísalas abajo.`
          : `Leí ${pages} ${pages === 1 ? "página" : "páginas"}; no encontré nada nuevo que no supiera ya.`,
    });
    void load();
  }

  async function wipe() {
    setBusy(true);
    const r = await call("/api/lab/learning", { method: "DELETE" });
    setBusy(false);
    setConfirmWipe(false);
    if (!r.ok) setError(r.message);
    void load();
  }

  if (!data) {
    return error ? (
      <p className="p-6 text-sm text-destructive">{error}</p>
    ) : (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Cargando…</div>
    );
  }

  const { learning, entries } = data;
  const pending = entries.filter((e) => e.status === "pending");
  const active = entries.filter((e) => e.status === "active");
  const running = learning.status === "running";

  return (
    <div className="h-full overflow-y-auto">
      <div className={embedded ? "space-y-4 p-4 sm:p-6" : "mx-auto max-w-3xl space-y-4 p-4 sm:p-6"}>
        <section className="rounded-lg border bg-card p-4" aria-label="Aprender de mis chats">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand-text">
              <Sparkles className="h-[18px] w-[18px]" strokeWidth={1.7} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-semibold">Aprender de mis chats</h2>
                <Switch checked={learning.enabled} onCheckedChange={(v) => void toggle(v)} label="Aprender de mis chats" disabled={busy} />
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                La IA lee las conversaciones donde tu equipo atendió a clientes y aprende sola: las preguntas que más te hacen
                con la respuesta que das, cómo resuelves las objeciones y tu forma de escribir. Lo usa tu agente general desde
                ese momento. Nunca lee chats de prueba ni los de «Mi número», y no le escribe a nadie.
              </p>
              {learning.enabled && (
                <p className="mt-2 text-xs text-muted-foreground" data-testid="learning-status">
                  {running
                    ? `Leyendo chats… ${learning.progress.done} de ${learning.progress.total}`
                    : learning.lastRunAt
                      ? `Última vez: ${formatDate(learning.lastRunAt)} · Vuelve a aprender cada día, y al rato cuando tu equipo toma un chat.`
                      : "Empieza en un momento."}
                </p>
              )}
              {learning.enabled && (
                <Button variant="outline" size="sm" className="mt-3" onClick={() => void learnNow()} disabled={busy || running}>
                  <RefreshCw className={running ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} strokeWidth={1.7} />
                  {running ? "Aprendiendo…" : "Aprender ahora"}
                </Button>
              )}
              {learning.lastError && !running && (
                <p className="mt-1 text-xs text-warning-text">{learning.lastError}. Lo demás sí se aprendió; se reintenta mañana.</p>
              )}
            </div>
          </div>
        </section>

        <section className="rounded-lg border bg-card p-4" aria-label="Aprender de mi sitio web">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand-text">
              <Globe className="h-[18px] w-[18px]" strokeWidth={1.7} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold">Aprender de mi sitio web</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Escribe la dirección de tu página. La IA lee esa página y otras de tu mismo sitio, y aprende lo que ofreces.
              </p>
              <form
                className="mt-3 flex flex-col gap-2 sm:flex-row"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  void learnSite();
                }}
              >
                <input
                  aria-label="Dirección de tu sitio web"
                  inputMode="url"
                  placeholder="misitio.com"
                  className="h-9 w-full min-w-0 rounded-md border border-border-strong bg-background px-2.5 text-sm sm:flex-1"
                  value={site}
                  onChange={(ev) => setSite(ev.target.value)}
                />
                <Button type="submit" variant="outline" size="sm" className="h-9" disabled={siteBusy || !site.trim()}>
                  {siteBusy ? "Leyendo…" : "Aprender del sitio"}
                </Button>
              </form>
              {siteMsg && (
                <p role="status" data-testid="site-result" className={siteMsg.ok ? "mt-2 text-xs text-muted-foreground" : "mt-2 text-xs text-destructive"}>
                  {siteMsg.text}
                </p>
              )}
            </div>
          </div>
        </section>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        {pending.length > 0 && (
          <section aria-label="Por confirmar" className="space-y-2">
            <h3 className="text-sm font-semibold">Por confirmar ({pending.length})</h3>
            <p className="text-xs text-muted-foreground">
              Hablan de precios o promociones. La IA no los usa hasta que confirmes que siguen vigentes.
            </p>
            <ul className="divide-y rounded-lg border border-warning-soft bg-card">
              {pending.map((e) => (
                <EntryRow key={e.id} entry={e} onConfirm={() => void confirm(e)} onEdit={() => setEditing(editState(e))} onDelete={() => void remove(e)} />
              ))}
            </ul>
          </section>
        )}

        <section aria-label="Lo que aprendí" className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Lo que aprendí ({active.length})</h3>
            {entries.length > 0 && (
              <button type="button" className="text-xs text-muted-foreground underline underline-offset-2" onClick={() => setConfirmWipe(true)}>
                Borrar todo lo aprendido
              </button>
            )}
          </div>
          {active.length === 0 ? (
            <div className="rounded-lg border bg-card">
              <EmptyState
                compact
                icon={learning.enabled ? MessagesSquare : BookOpenCheck}
                title={learning.enabled ? "Todavía nada" : "Enciéndelo para empezar"}
                description={
                  learning.enabled
                    ? "Cuando tu equipo conteste chats, aquí aparecerá lo que la IA aprendió."
                    : "Al encenderlo, la IA lee tus chats recientes y en unos minutos verás aquí lo que aprendió."
                }
              />
            </div>
          ) : (
            <ul className="divide-y rounded-lg border bg-card">
              {active.map((e) => (
                <EntryRow key={e.id} entry={e} onEdit={() => setEditing(editState(e))} onDelete={() => void remove(e)} />
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            Si editas algo, pasa a tu conocimiento y la IA ya no lo cambia. Si borras algo, puede volver a aprenderlo si se repite
            en los chats.
          </p>
        </section>
      </div>

      {editing && (
        <ConfirmDialog title="Editar lo aprendido" confirmLabel="Guardar" onConfirm={() => void saveEdit()} onCancel={() => setEditing(null)}>
          {editing.content ? (
            <textarea
              aria-label="Texto"
              className="h-40 w-full rounded-md border border-border-strong bg-background p-2 text-sm"
              value={editing.content}
              onChange={(ev) => setEditing({ ...editing, content: ev.target.value })}
            />
          ) : (
            <div className="space-y-2">
              <input
                aria-label="Pregunta"
                className="h-9 w-full rounded-md border border-border-strong bg-background px-2.5 text-sm"
                value={editing.question}
                onChange={(ev) => setEditing({ ...editing, question: ev.target.value })}
              />
              <textarea
                aria-label="Respuesta"
                className="h-32 w-full rounded-md border border-border-strong bg-background p-2 text-sm"
                value={editing.answer}
                onChange={(ev) => setEditing({ ...editing, answer: ev.target.value })}
              />
            </div>
          )}
        </ConfirmDialog>
      )}

      {confirmWipe && (
        <ConfirmDialog
          title="¿Borrar todo lo aprendido?"
          confirmLabel="Sí, borrar"
          destructive
          busy={busy}
          onConfirm={() => void wipe()}
          onCancel={() => setConfirmWipe(false)}
        >
          <p className="text-sm text-muted-foreground">
            Se borra lo que la IA aprendió de tus chats. Lo que tú confirmaste o editaste se queda.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function editState(e: Entry) {
  return { id: e.id, question: e.question ?? "", answer: e.answer ?? "", content: e.content ?? "" };
}

function EntryRow({ entry, onConfirm, onEdit, onDelete }: { entry: Entry; onConfirm?: () => void; onEdit: () => void; onDelete: () => void }) {
  return (
    <li className="flex items-start gap-3 px-4 py-3" data-learned={entry.status}>
      <div className="min-w-0 flex-1">
        {entry.kind === "qa" ? (
          <>
            <p className="text-sm font-medium">{entry.question}</p>
            <p className="mt-0.5 whitespace-pre-wrap text-sm text-muted-foreground">{entry.answer}</p>
          </>
        ) : (
          <p className="whitespace-pre-wrap text-sm">{entry.content}</p>
        )}
        {entry.count > 1 && (
          <Badge variant="secondary" className="mt-1.5">
            Salió en {entry.count} chats
          </Badge>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {onConfirm && (
          <Button size="sm" onClick={onConfirm} aria-label="Confirmar">
            <Check className="h-3.5 w-3.5" strokeWidth={1.7} />
            Confirmar
          </Button>
        )}
        <Button size="icon" variant="ghost" onClick={onEdit} aria-label="Editar">
          <Pencil className="h-4 w-4" strokeWidth={1.7} />
        </Button>
        <Button size="icon" variant="ghost" onClick={onDelete} aria-label="Borrar">
          <Trash2 className="h-4 w-4" strokeWidth={1.7} />
        </Button>
      </div>
    </li>
  );
}
