"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { failedWebhookSummary } from "@/server/webhooks/inbox";
import { api, fecha } from "./api";

/**
 * 040 — Plataforma → Webhooks sin ruta: lo que llegó firmado por Meta para
 * un número, WABA o página que ninguna organización tiene conectada (o cuya
 * organización no opera), agrupado por llave. Sirve para diagnosticar «mi
 * número no recibe»: la llave que aparece aquí es la que falta asociar. Solo
 * metadatos: el contenido (cifrado) nunca sale del servidor.
 */

type Group = {
  source: string;
  routeKind: string;
  routeKey: string;
  reason: string;
  fields: string[];
  events: number;
  firstAt: string;
  lastAt: string;
};

const SOURCE_LABEL: Record<string, string> = { whatsapp: "WhatsApp", instagram: "Instagram", messenger: "Messenger" };
const KIND_LABEL: Record<string, string> = {
  phone_number_id: "Número (phone_number_id)",
  waba_id: "Cuenta WABA",
  ig_user_id: "Cuenta de Instagram",
  page_id: "Página de Facebook",
  account_ref: "Cuenta de Zernio",
};
const REASON_LABEL: Record<string, string> = {
  unknown_route: "Ninguna organización lo tiene conectado",
  org_suspended: "Su organización está suspendida",
  org_deleted: "Su organización está borrada",
};

type Snapshot = {
  groups: Group[];
  total: number;
  retentionDays: number;
  maxRows: number;
  failed: Awaited<ReturnType<typeof failedWebhookSummary>>;
};

export function WebhooksClient() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let canceled = false;
    void api<Snapshot>(`/api/platform/webhooks?offset=${offset}`).then((r) => {
      if (canceled) return;
      if (r.data) setData(r.data);
      else setError(r.error);
    }).catch(() => {
      if (!canceled) setError("No se pudo consultar la bandeja. Revisa tu conexión.");
    });
    return () => { canceled = true; };
  }, [offset, revision]);

  function load(next: number) {
    setError(null);
    setSelected(null);
    setData(null);
    setOffset(next);
    setRevision((v) => v + 1);
  }

  async function retry(id: string, form: HTMLFormElement) {
    if (busy) return;
    const password = new FormData(form).get("password");
    form.reset();
    setBusy(true);
    setNotice("");
    setError(null);
    try {
      const r = await api("/api/platform/webhooks", {
        method: "POST", body: JSON.stringify({ id, password, confirmed: true }),
      });
      if (!r.ok) return setError(r.error);
      setNotice("Reintento en cola. Actualiza la lista para comprobar el resultado.");
      load(0);
    } catch {
      setError("No se confirmó el reintento. Actualiza la lista antes de continuar.");
    } finally {
      setBusy(false);
    }
  }

  if (!data) return error
    ? <div><p role="alert">{error}</p><Button onClick={() => load(offset)}>Reintentar</Button></div>
    : <p className="text-sm text-text-2">Cargando…</p>;
  const failed = data.failed;
  return (
    <div className="space-y-3" data-testid="platform-webhooks">
      <section className="space-y-2 rounded-md border bg-card p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Procesamiento de eventos</h2>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => { setNotice(""); load(offset); }}>Actualizar</Button>
        </div>
        <p>En cola o en curso: {failed.pending}{failed.oldestPendingMs !== null && ` · Antigüedad máxima: ${Math.floor(failed.oldestPendingMs / 60_000)} min`}</p>
        {failed.events.length > 0 && <p role="alert" className="text-warning-text">Hay eventos con intentos agotados. Se eliminan a los {failed.retentionDays} días de su recepción.</p>}
        {notice && <p role="status">{notice}</p>}
        {failed.events.map((e) => (
          <div key={e.id} className="space-y-1 border-t pt-2">
            <p className="break-all">{SOURCE_LABEL[e.source] ?? e.source} · {fecha(e.receivedAt)} · {e.id}</p>
            <p>{e.reason} · Intentos: {e.attempts}</p>
            {!e.canRetry ? <p className="text-text-2">Revisión manual necesaria. Reintento no disponible.</p>
              : selected !== e.id ? <Button size="sm" disabled={busy} onClick={() => { setSelected(e.id); setError(null); }}>Revisar reintento</Button>
              : <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void retry(e.id, event.currentTarget); }}>
                <label className="block"><input type="checkbox" required /> Corregí la causa y verifiqué que la operación no se aplicó.</label>
                <label className="block">Contraseña de administrador<Input name="password" type="password" autoComplete="current-password" required maxLength={200} /></label>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" type="submit" disabled={busy}>Reintentar una vez</Button>
                  <Button size="sm" type="button" variant="secondary" disabled={busy} onClick={() => { setSelected(null); setError(null); }}>Cancelar</Button>
                </div>
                {error && <p role="alert" className="text-danger-text">{error}</p>}
              </form>}
          </div>
        ))}
        <div className="flex gap-2">
          {offset > 0 && <Button disabled={busy} onClick={() => load(offset - 50)}>Anteriores</Button>}
          {failed.hasMore && <Button disabled={busy} onClick={() => load(offset + 50)}>Siguientes</Button>}
        </div>
      </section>
      <h2 className="font-semibold">Eventos sin organización</h2>
      <p className="text-xs text-text-3">
        {data.total.toLocaleString("es-MX")} evento(s) guardados · se borran a los {data.retentionDays} días · tope{" "}
        {data.maxRows.toLocaleString("es-MX")}. Solo la llave y cuándo llegó: el contenido no se muestra.
      </p>
      {data.groups.length === 0 ? (
        <div className="rounded-md border border-dashed p-6 text-center text-sm text-text-2" data-testid="platform-webhooks-empty">
          No hay eventos sin organización en el registro disponible.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-[11px] font-medium text-text-3">
              <tr>
                <th className="px-3 py-2 font-medium">Fuente</th>
                <th className="px-3 py-2 font-medium">Llave</th>
                <th className="px-3 py-2 font-medium">Motivo</th>
                <th className="px-3 py-2 font-medium">Campos</th>
                <th className="px-3 py-2 text-right font-medium">Eventos</th>
                <th className="px-3 py-2 font-medium">Último</th>
              </tr>
            </thead>
            <tbody className="divide-y" data-testid="platform-webhooks-list">
              {data.groups.map((g) => (
                <tr key={`${g.source}:${g.routeKind}:${g.routeKey}:${g.reason}`}>
                  <td className="px-3 py-2">{SOURCE_LABEL[g.source] ?? g.source}</td>
                  <td className="px-3 py-2">
                    <span className="block text-xs text-text-3">{KIND_LABEL[g.routeKind] ?? g.routeKind}</span>
                    <code className="break-all text-xs">{g.routeKey}</code>
                  </td>
                  <td className="px-3 py-2 text-xs text-text-2">{REASON_LABEL[g.reason] ?? g.reason}</td>
                  <td className="px-3 py-2 text-xs text-text-2">{g.fields.join(", ") || "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{g.events}</td>
                  <td className="px-3 py-2 text-xs text-text-2">{fecha(g.lastAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
