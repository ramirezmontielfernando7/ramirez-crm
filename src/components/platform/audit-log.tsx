"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, fecha, type AuditEntry } from "./api";

export const ACTION_LABEL: Record<string, string> = {
  "organization.created": "creó la organización",
  "organization.suspended": "suspendió la organización",
  "organization.reactivated": "reactivó la organización",
  "organization.deleted": "borró la organización (30 días de gracia)",
  "organization.restored": "restauró la organización",
  "organization.purged": "purgó la organización",
  "organization.modules_changed": "cambió los módulos de la organización",
  "billing.trial_changed": "cambió la prueba gratis",
  "billing.settings_changed": "cambió el cobro",
  "billing.payment_recorded": "registró un pago",
  "controls.kill_switch_changed": "movió un interruptor de emergencia",
  "controls.broadcast_started": "publicó un aviso para todos",
  "controls.broadcast_ended": "quitó el aviso para todos",
  "organization.limits_changed": "cambió el plan o los topes de la organización",
  "pricing.changed": "cambió los precios de IA o el tipo de cambio",
  "ai_settings.changed": "cambió los modelos de IA, sus precios o el presupuesto",
  "plans.changed": "cambió el nombre, el precio o lo que incluye un plan",
  "webhook.retry_requested": "solicitó un reintento del webhook",
  "webhook.purged": "purgó los webhooks vencidos",
  "plan.requested": "pidió cambiar de plan (cobro manual: hay que contactarle)",
  "organization.self_erased": "eliminó el negocio desde Ajustes",
  "organization.self_erase_cleanup_requested": "eliminó el negocio y solicitó la limpieza de sus archivos locales",
  "organization.self_erase_cleanup_completed": "finalizó la limpieza de archivos locales",
  "connection.requested": "pidió que le conectemos su WhatsApp (hay que contactarle)",
  "organization.ai_changed": "cambió el modelo o el tope en dólares de IA",
  "link.activation_created": "generó un enlace de activación",
  "link.reset_created": "generó un enlace de restablecimiento",
  "link.used": "se usó un enlace de contraseña",
  "reauth.failed": "contraseña de administrador incorrecta",
  "reauth.locked": "bloqueo temporal por intentos fallidos",
  "admin.added": "agregó un administrador de plataforma",
  "admin.removed": "quitó un administrador de plataforma",
  "direct_server.added": "registró un servidor de conexión directa",
  "direct_connection.server_assigned": "asignó un servidor de conexión directa",
  "direct_connection.ai_changed": "cambió «IA por conexión directa»",
  "direct_server.changed": "cambió un servidor de conexión directa",
  "direct_server.removed": "borró un servidor de conexión directa",
};

/** Fase 3, PR 2 — Bitácora de plataforma: quién hizo qué, sobre qué organización, cuándo y desde qué IP. */
type AuditPage = { entries: AuditEntry[]; next: string | null };
async function readAudit(query: string, before?: string, signal?: AbortSignal): Promise<AuditPage> {
  const params = new URLSearchParams(query);
  if (before) params.set("before", before);
  const result = await api<AuditPage>(`/api/platform/audit?${params}`, { signal }).catch(() => null);
  if (!result?.data) throw new Error(result?.error ?? "No se pudo obtener la bitácora. Revisa la conexión.");
  return result.data;
}

export function AuditLog() {
  const [page, setPage] = useState<AuditPage | null>(null);
  const [modified, setModified] = useState(false);
  const [query, setQuery] = useState("");
  const [previous, setPrevious] = useState<string[]>([]);
  const [issue, setIssue] = useState("");
  const [retry, setRetry] = useState(0);
  const [exporting, setExporting] = useState(false);
  const before = previous.at(-1);

  useEffect(() => {
    const controller = new AbortController();
    setPage(null);
    setIssue("");
    void readAudit(query, before, controller.signal).then((result) => {
      if (!controller.signal.aborted) setPage(result);
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setIssue(error.message);
    });
    return () => controller.abort();
  }, [query, before, retry]);

  async function download() {
    setExporting(true);
    setIssue("");
    try {
      const rows: string[] = [];
      let cursor: string | undefined;
      do {
        const batch = await readAudit(query, cursor);
        for (const { id, at, actorEmail, action, targetOrgId, targetOrgName, targetUserEmail } of batch.entries) {
          rows.push(JSON.stringify({ id, at, actorEmail, action, targetOrgId, targetOrgName, targetUserEmail }));
        }
        cursor = batch.next ?? undefined;
      } while (cursor);
      const url = URL.createObjectURL(new Blob(["[", rows.join(",\n"), "]"], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "bitacora-filtrada.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {
      setIssue("No se pudo completar la exportación. Vuelve a intentarlo.");
    } finally { setExporting(false); }
  }

  const audit = page?.entries ?? null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Bitácora de plataforma</CardTitle>
        <CardDescription>Quién hizo qué, sobre qué organización, cuándo y desde qué IP.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onChange={() => setModified(true)} onSubmit={(event) => {
          event.preventDefault();
          const params = new URLSearchParams();
          for (const [key, value] of new FormData(event.currentTarget)) {
            if (typeof value === "string" && value.trim()) params.set(key, value.trim());
          }
          setModified(false);
          setQuery(params.toString());
          setPrevious([]);
          setRetry((n) => n + 1);
        }}>
          <fieldset disabled={exporting} className="mb-3 flex flex-wrap items-end gap-2 text-sm">
            {[
              ["org", "ID de organización", "text"], ["actor", "Correo del actor", "email"],
              ["from", "Desde (UTC)", "date"], ["through", "Hasta (UTC)", "date"],
            ].map(([name, label, type]) => (
              <label key={name}>{label}<input name={name} type={type} maxLength={320} className="block rounded-md border bg-card p-2"/></label>
            ))}
            <label>Acción<select name="action" className="block w-full max-w-64 rounded-md border bg-card p-2">
              <option value="">Todas</option>
              {Object.entries(ACTION_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select></label>
            <Button type="submit">Aplicar filtros</Button>
          </fieldset>
        </form>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button variant="outline" disabled={!previous.length || exporting} onClick={() => setPrevious(previous.slice(0, -1))}>Anterior</Button>
          <span>Página {previous.length + 1}</span>
          <Button variant="outline" disabled={!page?.next || exporting} onClick={() => page?.next && setPrevious([...previous, page.next])}>Siguiente</Button>
          <Button variant="outline" disabled={!audit?.length || exporting || modified} onClick={() => void download()}>
            {exporting ? "Exportando…" : "Exportar filtros aplicados (JSON, sin IP)"}
          </Button>
        </div>
        {modified && <p role="status">Aplica los filtros para actualizar la lista y exportar.</p>}
        {issue && <p role="alert">{issue} <Button variant="ghost" onClick={() => setRetry((n) => n + 1)}>Reintentar</Button></p>}
        <ul className="space-y-1.5 text-sm" data-testid="platform-audit">
          {!issue && audit === null && <li className="text-text-2">Cargando…</li>}
          {audit?.length === 0 && <li className="text-text-2">Sin registros todavía.</li>}
          {audit?.map((e) => (
            <li key={e.id} className="flex flex-wrap gap-x-2 break-words">
              <span className="text-text-2">{fecha(e.at)}</span>
              <span className="font-medium">{e.actorEmail ?? "—"}</span>
              <span>{ACTION_LABEL[e.action] ?? e.action}</span>
              {e.targetOrgName && <span>· {e.targetOrgName}</span>}
              {e.targetOrgId && <span>· {e.targetOrgId}</span>}
              {e.targetUserEmail && <span className="text-text-2">· {e.targetUserEmail}</span>}
              {e.ip && <span className="text-text-3">· {e.ip}</span>}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
