"use client";

import { useState } from "react";
import { fetchJson, jsonInit } from "@/lib/fetch-json";
import { parseMoneyToCents } from "@/lib/money";
import type { StageDto } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * 0089 — «Crear oportunidad». Marca la ficha del contacto como una venta en
 * serio: qué se le vende, cuánto, en qué etapa y cuál es el siguiente paso.
 * NO envía ningún mensaje al cliente. La etapa que se sugiere es «Negociación»
 * (o «Interesado») si existe; se puede cambiar a cualquier etapa abierta.
 */
export function suggestedStage(stages: StageDto[], currentId: string | null): string | null {
  const open = stages.filter((s) => s.kind === "open");
  const sug = open.find((s) => /negociaci[oó]n|interesad/i.test(s.name));
  return (sug ?? open.find((s) => s.id === currentId) ?? open[0])?.id ?? null;
}

export function OpportunityDialog({
  leadId,
  leadName,
  currency,
  stages,
  currentStageId,
  onCancel,
  onCreated,
}: {
  leadId: string;
  leadName: string;
  currency: string;
  stages: StageDto[];
  currentStageId: string | null;
  onCancel: () => void;
  onCreated: () => void;
}) {
  const open = stages.filter((s) => s.kind === "open");
  const [title, setTitle] = useState("");
  const [stageId, setStageId] = useState(suggestedStage(stages, currentStageId) ?? "");
  const [amount, setAmount] = useState("");
  const [nextStep, setNextStep] = useState("");
  const [nextDate, setNextDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cents = amount.trim() ? parseMoneyToCents(amount) : null;
  const badAmount = amount.trim().length > 0 && cents === null;
  const canSave = title.trim().length > 0 && !badAmount && !saving && stageId !== "";

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    const res = await fetchJson(
      `/api/pipeline/leads/${leadId}/opportunity`,
      jsonInit("POST", {
        title: title.trim(),
        stageId,
        ...(cents !== null ? { amountCents: cents } : {}),
        ...(nextStep.trim() ? { nextStep: nextStep.trim() } : {}),
        ...(nextDate ? { nextStepAt: new Date(`${nextDate}T12:00:00`).toISOString() } : {}),
      })
    );
    setSaving(false);
    if (!res.ok) {
      setError(`No se pudo crear: ${res.error}`);
      return;
    }
    onCreated();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4" role="dialog" aria-modal="true" aria-label="Crear oportunidad">
      <div className="w-full max-w-md rounded-lg border bg-popover p-4 shadow-pop">
        <h3 className="font-semibold">Crear oportunidad</h3>
        <p className="mt-0.5 text-xs text-text-3">{leadName} · se vincula a esta conversación. Crear la oportunidad no enviará mensajes al contacto.</p>

        <label className="mt-3 block text-xs font-medium" htmlFor="op-title">Qué le vas a vender</label>
        <Input id="op-title" value={title} maxLength={120} autoFocus placeholder="Ej. Instalación de WhatsApp" onChange={(e) => setTitle(e.target.value)} />

        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium" htmlFor="op-stage">Etapa</label>
            <select
              id="op-stage"
              value={stageId}
              onChange={(e) => setStageId(e.target.value)}
              className="mt-1 h-9 w-full rounded-md border bg-surface px-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {open.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium" htmlFor="op-amount">Importe ({currency}), opcional</label>
            <Input id="op-amount" value={amount} inputMode="decimal" placeholder="Sin cotizar" aria-invalid={badAmount} onChange={(e) => setAmount(e.target.value)} />
          </div>
        </div>
        {badAmount && <p className="mt-1 text-xs text-danger-text">Escribe un número, por ejemplo 12,500.</p>}
        <p className="mt-1 text-[11px] text-text-3">Sin importe significa «sin cotizar», no $0.</p>

        <div className="mt-3 grid grid-cols-[1fr_9rem] gap-3">
          <div>
            <label className="block text-xs font-medium" htmlFor="op-next">Siguiente paso</label>
            <Input id="op-next" value={nextStep} maxLength={200} placeholder="Ej. Enviar propuesta" onChange={(e) => setNextStep(e.target.value)} />
          </div>
          <div>
            <label className="block text-xs font-medium" htmlFor="op-date">Para el día</label>
            <Input id="op-date" type="date" value={nextDate} onChange={(e) => setNextDate(e.target.value)} />
          </div>
        </div>

        {error && <p role="alert" className="mt-3 text-xs text-danger-text">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel}>Cancelar</Button>
          <Button onClick={() => void save()} disabled={!canSave}>{saving ? "Creando…" : "Crear oportunidad"}</Button>
        </div>
      </div>
    </div>
  );
}
