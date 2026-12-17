"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { fetchJson, jsonInit } from "@/lib/fetch-json";
import { assignablePayments, type PaymentPermission } from "@/lib/auth/permissions";
import { paymentProfiles, type PaymentMember } from "@/lib/auth/payment-access";

const labels: Record<PaymentPermission, string> = {
  "payments.read": "Consultar",
  "payments.create": "Crear cobros",
  "payments.reconcile": "Conciliar",
  "payments.manage": "Gestionar Stripe y enlaces",
  "payments.reports": "Ver informes",
};

export function PaymentPermissions() {
  const [members, setMembers] = useState<PaymentMember[]>([]);
  const [draft, setDraft] = useState<PaymentMember>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const url = "/api/payments/permissions";
  async function load() {
    setDraft(undefined);
    setMembers([]);
    setBusy(true);
    setMessage("");
    const res = await fetchJson<{ members: PaymentMember[] }>(url);
    if (res.ok) {
      setMembers(res.data.members);
      if (!res.data.members.length) setMessage("No hay miembros a quienes delegar permisos.");
    } else setMessage(res.error);
    setBusy(false);
  }
  async function save() {
    if (!draft || busy) return;
    const { memberId, role, revision, permissions } = draft;
    setBusy(true);
    const res = await fetchJson<{ revision: number }>(url, jsonInit("PUT", { memberId, role, revision, permissions }));
    if (res.ok) {
      const updated = { ...draft, revision: res.data.revision };
      setDraft(updated);
      setMembers(members.map(m => m.memberId === memberId ? updated : m));
      setMessage("Permisos guardados para " + draft.name + ".");
    } else setMessage(res.error);
    setBusy(false);
  }
  const allowed = assignablePayments(draft?.role ?? "");
  return (
    <details className="rounded-xl border bg-card p-4 text-sm" onToggle={e => {
      if (e.currentTarget.open && !busy) void load();
    }}>
      <summary className="cursor-pointer font-medium">Permisos de pagos del equipo</summary>
      <fieldset disabled={busy} className="mt-3 space-y-3">
        <select aria-label="Miembro del equipo" className="w-full rounded-lg border bg-card p-2"
          value={draft?.memberId ?? ""} onChange={e => {
            setDraft(members.find(m => m.memberId === e.target.value));
            setMessage("");
          }}>
          <option value="">Selecciona un miembro</option>
          {members.map(m => <option key={m.memberId} value={m.memberId}>{m.name} · {m.role}</option>)}
        </select>
        {draft && <>
          <div className="flex flex-wrap gap-2">
            {Object.entries(paymentProfiles).filter(([, ps]) => ps.every(p => allowed.includes(p))).map(([name, ps]) =>
              <Button key={name} size="sm" variant="outline" onClick={() => {
                setDraft({ ...draft, permissions: [...ps] });
                setMessage("");
              }}>{name}</Button>)}
          </div>
          {allowed.map(p => <label key={p} className="flex items-center gap-2">
            <input type="checkbox" checked={draft.permissions.includes(p)}
              disabled={p !== "payments.read" && !draft.permissions.includes("payments.read")}
              onChange={e => {
                const permissions = e.target.checked ? [...draft.permissions, p]
                  : p === "payments.read" ? [] : draft.permissions.filter(item => item !== p);
                setDraft({ ...draft, permissions });
                setMessage("");
              }} />
            {labels[p]}
          </label>)}
          <Button onClick={() => void save()}>Guardar permisos</Button>
        </>}
        <Button variant="ghost" onClick={() => void load()}>Recargar</Button>
      </fieldset>
      <p role="status">{busy ? "Procesando…" : message}</p>
    </details>
  );
}
