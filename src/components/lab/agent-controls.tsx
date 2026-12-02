"use client";

import { useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AUDIENCES,
  AUDIENCE_LABEL,
  HOURS_LABEL,
  HOURS_MODES,
  MAX_AVOID_TOPICS,
  MAX_AVOID_TOPIC_LENGTH,
  normalizeTopics,
  type AgentAudience,
  type AgentControls as Controls,
  type AgentHoursMode,
} from "@/lib/agent-controls";

const SELECT = "h-9 w-full max-w-sm rounded-md border border-input bg-card px-2 text-sm";

/**
 * PR C — Controles del agente: temas que no toca, horario en que contesta y a
 * quién atiende. Parte del borrador: se aplica al publicar, como el resto.
 */
export function AgentControlsPanel({ value, onChange }: { value: Controls; onChange: (next: Controls) => void }) {
  const [draft, setDraft] = useState("");
  const full = value.avoidTopics.length >= MAX_AVOID_TOPICS;

  const add = () => {
    const next = normalizeTopics([...value.avoidTopics, draft]);
    if (next.length !== value.avoidTopics.length) onChange({ ...value, avoidTopics: next });
    setDraft("");
  };

  return (
    <div className="space-y-5" data-testid="agent-controls">
      <div className="space-y-2">
        <Label htmlFor="ctl-topic">Temas que el agente no toca</Label>
        <p className="text-xs text-muted-foreground">
          Escríbelos con tus palabras (por ejemplo «reembolsos» o «precios de mayoreo»). Si el cliente habla de uno, el
          agente avisa que lo ve una persona y le pasa el chat.
        </p>
        <div className="flex max-w-sm gap-2">
          <Input
            id="ctl-topic"
            maxLength={MAX_AVOID_TOPIC_LENGTH}
            placeholder={full ? "Ya llegaste al máximo" : "Un tema…"}
            disabled={full}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
          />
          <Button type="button" variant="outline" size="sm" disabled={full || !draft.trim()} onClick={add}>
            Agregar
          </Button>
        </div>
        {value.avoidTopics.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Temas que no toca">
            {value.avoidTopics.map((t) => (
              <li key={t} className="flex items-center gap-1 rounded-full border bg-brand-tint px-2.5 py-1 text-sm">
                {t}
                <button
                  type="button"
                  aria-label={`Quitar el tema ${t}`}
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => onChange({ ...value, avoidTopics: value.avoidTopics.filter((x) => x !== t) })}
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ctl-hours">Horario en que contesta</Label>
        <select
          id="ctl-hours"
          className={SELECT}
          value={value.hours}
          onChange={(e) => onChange({ ...value, hours: e.target.value as AgentHoursMode })}
        >
          {HOURS_MODES.map((m) => (
            <option key={m} value={m}>
              {HOURS_LABEL[m]}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          Usa el horario de tu negocio, que ajustas en{" "}
          <Link href="/settings/auto-mensajes" className="underline">
            Mensajes automáticos
          </Link>
          . Fuera de ese horario el chat queda para tu equipo.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ctl-audience">A quién atiende</Label>
        <select
          id="ctl-audience"
          className={SELECT}
          value={value.audience}
          onChange={(e) => onChange({ ...value, audience: e.target.value as AgentAudience })}
        >
          {AUDIENCES.map((a) => (
            <option key={a} value={a}>
              {AUDIENCE_LABEL[a]}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          «Nuevo» es quien nunca ha recibido un mensaje escrito por tu equipo. Los demás chats quedan para tu equipo.
        </p>
      </div>
    </div>
  );
}
