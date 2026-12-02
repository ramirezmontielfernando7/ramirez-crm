"use client";

import { useTypewriter } from "@/lib/use-typewriter";
import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, FlaskConical, PencilLine, RotateCcw, Send, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MessageBubble } from "@/components/inbox/message-bubble";
import { AgentReview, type ReviewSuggestionDto } from "@/components/lab/agent-review";
import { call, type AgentConfig } from "@/components/lab/agents-api";
import type { CreatorField } from "@/lib/agent-creator";
import type { MessageDto } from "@/lib/types";

type Chip = { kind: string; label: string };
type Debug = {
  action: string;
  model: string | null;
  tokens: { prompt: number; completion: number } | null;
  ms: number;
  kbEntryIds: string[];
  /** 037 — Documentos consultados y de dónde vienen. */
  docs?: { title: string; from: string }[];
};
type PreviewOk = { ok: true; reply: string | null; chips: Chip[]; escalated: boolean; debug: Debug };

type Turn =
  | { id: string; role: "user"; text: string }
  | { id: string; role: "assistant"; text: string | null; chips: Chip[]; debug: Debug };

const MAX_HISTORY = 20;

/** Un mensaje de la vista previa, vestido como los de la Bandeja (misma burbuja). */
function asDto(id: string, direction: "in" | "out", text: string): MessageDto {
  return {
    id,
    conversationId: "preview",
    direction,
    type: "text",
    text,
    status: "read",
    error: null,
    aiGenerated: false,
    origin: direction === "out" ? "ai" : "operator",
    media: null,
    createdAt: new Date().toISOString(),
  };
}

/**
 * 031 (A2) — Vista previa tipo chat. SIN estado en el servidor: el historial
 * vive aquí y se manda completo (≤ 20) en cada mensaje, junto con lo que hay
 * HOY en el formulario aunque no esté guardado. No ejecuta nada: lo que el
 * agente haría sale como chips. Solo gasta cuota de IA.
 */
/** Burbuja de prueba: la última respuesta del agente aparece «escribiéndose» (solo presentación). */
function TypedBubble({ id, out, text, fresh, grouped }: { id: string; out: boolean; text: string; fresh: boolean; grouped: boolean }) {
  const { shown } = useTypewriter(text, fresh);
  return <MessageBubble m={asDto(id, out ? "out" : "in", shown)} grouped={grouped} wide />;
}

export function AgentPreview({ agentId, config, onApplyField }: { agentId: string; config: AgentConfig; onApplyField?: (field: CreatorField, value: string) => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [review, setReview] = useState<{ summary: string; suggestions: ReviewSuggestionDto[] } | null>(null);
  const [reviewing, setReviewing] = useState(false);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [turns.length, sending]);

  /** «Revisar este chat»: la IA analiza la conversación de prueba y sugiere ajustes. */
  async function reviewChat() {
    if (reviewing) return;
    const transcript = turns.filter((t) => t.text).map((t) => ({ role: t.role, text: t.text as string })).slice(-MAX_HISTORY);
    setReviewing(true);
    setError(null);
    const r = await call<{ summary: string; suggestions: ReviewSuggestionDto[] }>("/api/lab/review", { method: "POST", json: { config, transcript } });
    setReviewing(false);
    if (!r.ok) {
      setError(r.code === "quota_exceeded" ? "Se agotó la cuota mensual de IA de tu negocio." : r.message);
      return;
    }
    setReview(r.data);
  }

  async function send() {
    const message = text.trim();
    if (!message || sending) return;
    const history = turns
      .filter((t) => t.text)
      .map((t) => ({ role: t.role, text: t.text as string }))
      .slice(-MAX_HISTORY);
    setTurns((t) => [...t, { id: `u${Date.now()}`, role: "user", text: message }]);
    setText("");
    setError(null);
    setSending(true);
    const r = await call<PreviewOk>("/api/lab/preview", { method: "POST", json: { agentId, config, history, message } });
    setSending(false);
    if (!r.ok) {
      setError(
        r.code === "quota_exceeded"
          ? "Se agotó la cuota mensual de IA de tu negocio."
          : r.code === "ai_not_configured"
            ? "Falta configurar tu proveedor de IA para probar al agente."
            : r.code === "preview_rate_limited"
              ? r.message
              : r.status === 413
                ? "La conversación de prueba ya es muy larga. Pulsa «Reiniciar»."
                : r.message
      );
      return;
    }
    const res = r.data;
    setTurns((t) => [...t, { id: `a${Date.now()}`, role: "assistant", text: res.reply, chips: res.chips, debug: res.debug }]);
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2.5">
        <Badge variant="secondary" className="gap-1">
          <FlaskConical className="h-3 w-3" /> Modo prueba · no se envía a WhatsApp
        </Badge>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setTurns([]);
            setError(null);
            setReview(null);
          }}
          disabled={turns.length === 0 && !error}
        >
          <RotateCcw className="h-3.5 w-3.5" /> Reiniciar
        </Button>
      </div>

      <div className="thread-bg flex min-h-0 flex-1 flex-col gap-[3px] overflow-y-auto px-3 py-4" role="log" aria-live="polite" aria-label="Conversación de prueba">
        {turns.length === 0 && !sending && (
          <p className="m-auto max-w-xs text-center text-sm text-muted-foreground">
            Escribe como si fueras un cliente. Aquí ves cómo responde con lo que tienes en el formulario, aunque no lo hayas guardado.
          </p>
        )}
        {turns.map((t, i) => {
          const prev = turns[i - 1];
          const grouped = prev !== undefined && prev.role === t.role;
          const out = t.role === "assistant";
          return (
            <div key={t.id} className={grouped ? "mt-[3px]" : "mt-2.5"}>
              {t.text && (
                <div className={out ? "flex justify-end" : "flex justify-start"}>
                  <TypedBubble id={t.id} out={out} text={t.text} fresh={out && i === turns.length - 1} grouped={grouped} />
                </div>
              )}
              {t.role === "assistant" && (
                <div className="mt-1.5 flex flex-col items-end gap-1.5">
                  {t.chips.length > 0 && (
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {t.chips.map((c, j) => (
                        <Badge key={j} variant={c.kind === "degraded" ? "warning" : "secondary"} className="font-normal">
                          {c.label}
                        </Badge>
                      ))}
                    </div>
                  )}
                  <Why debug={t.debug} />
                  <Improve agentId={agentId} question={lastClientText(turns, i)} />
                </div>
              )}
            </div>
          );
        })}
        {sending && <p className="mt-2.5 text-xs italic text-muted-foreground">escribiendo…</p>}
        {onApplyField && turns.some((t) => t.role === "assistant") && !sending && !review && (
          <div className="mt-3 flex justify-center">
            <Button size="sm" variant="outline" disabled={reviewing} onClick={() => void reviewChat()}>
              <Sparkles className="h-3.5 w-3.5" /> {reviewing ? "Revisando…" : "Revisar este chat"}
            </Button>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {review && onApplyField && (
        <AgentReview summary={review.summary} suggestions={review.suggestions} onApply={(s) => onApplyField(s.field, s.value)} onClose={() => setReview(null)} />
      )}

      {error && (
        <p role="alert" className="border-t px-4 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <form
        className="flex items-end gap-2 border-t p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <label htmlFor="preview-input" className="sr-only">
          Mensaje de prueba
        </label>
        <textarea
          id="preview-input"
          rows={1}
          maxLength={2000}
          value={text}
          placeholder="Escribe un mensaje de prueba…"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          className="max-h-32 min-h-9 flex-1 resize-none rounded-2xl border border-border-strong bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <Button type="submit" size="icon" aria-label="Enviar mensaje de prueba" disabled={sending || !text.trim()}>
          <Send className="h-4 w-4" />
        </Button>
      </form>
    </div>
  );
}

/** «Por qué respondió así»: plegado; es para quien quiere afinar. */
function Why({ debug }: { debug: Debug }) {
  return (
    <details className="group text-xs text-muted-foreground">
      <summary className="flex cursor-pointer list-none items-center gap-1 hover:text-foreground">
        Por qué respondió así
        <ChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" />
      </summary>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded-md border bg-card px-3 py-2">
        <dt>Decisión</dt>
        <dd className="text-foreground">{debug.action}</dd>
        <dt>Modelo</dt>
        <dd className="text-foreground">{debug.model ?? "—"}</dd>
        <dt>Tokens</dt>
        <dd className="text-foreground">{debug.tokens ? `${debug.tokens.prompt} + ${debug.tokens.completion}` : "—"}</dd>
        <dt>Tiempo</dt>
        <dd className="text-foreground">{debug.ms} ms</dd>
        <dt>Conocimiento usado</dt>
        <dd className="text-foreground">{debug.kbEntryIds.length} entradas</dd>
        {debug.docs && debug.docs.length > 0 && (
          <>
            <dt>Documentos</dt>
            <dd className="text-foreground" data-testid="preview-docs">
              <ul className="space-y-0.5">
                {debug.docs.map((d, i) => (
                  <li key={i} className="break-words">
                    {d.title} <span className="text-muted-foreground">· {d.from}</span>
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
      </dl>
    </details>
  );
}

/** El último mensaje del cliente antes de la respuesta `i` (la pregunta a la que contestó). */
function lastClientText(turns: Turn[], i: number): string | null {
  for (let k = i - 1; k >= 0; k--) {
    const t = turns[k]!;
    if (t.role === "user") return t.text;
  }
  return null;
}

/**
 * 050 PR B — «Mejorar esta respuesta» (como el agente de Meta): el dueño
 * escribe cómo debió contestar y queda al instante como conocimiento de ESTE
 * agente (pregunta del cliente → su respuesta). Es suyo: la IA no lo cambia.
 */
function Improve({ agentId, question }: { agentId: string; question: string | null }) {
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fieldId = useId();
  if (!question) return null;
  if (saved) {
    return (
      <p className="flex items-center gap-1 text-xs text-success-text" role="status">
        <Check className="h-3 w-3" /> Guardado. Tu agente ya contesta así.
      </p>
    );
  }
  if (!open) {
    return (
      <button type="button" className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => setOpen(true)}>
        <PencilLine className="h-3 w-3" /> Mejorar esta respuesta
      </button>
    );
  }
  async function save() {
    const a = answer.trim();
    if (!a || saving) return;
    setSaving(true);
    setErr(null);
    const r = await call("/api/kb", { method: "POST", json: { kind: "qa", question: (question ?? "").slice(0, 500), answer: a.slice(0, 4000), agentId } });
    setSaving(false);
    if (!r.ok) return setErr(r.message);
    setSaved(true);
  }
  return (
    <div className="w-full max-w-sm space-y-1.5 rounded-md border bg-card p-2.5">
      <label htmlFor={fieldId} className="text-xs font-medium">
        ¿Cómo debió contestar?
      </label>
      <textarea
        id={fieldId}
        rows={3}
        maxLength={4000}
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
        className="w-full resize-none rounded-md border border-border-strong bg-background p-2 text-sm"
        placeholder="Escribe la respuesta que tú darías"
      />
      {err && <p className="text-xs text-destructive">{err}</p>}
      <div className="flex justify-end gap-1.5">
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancelar
        </Button>
        <Button size="sm" disabled={saving || !answer.trim()} onClick={() => void save()}>
          {saving ? "Guardando…" : "Guardar"}
        </Button>
      </div>
    </div>
  );
}
