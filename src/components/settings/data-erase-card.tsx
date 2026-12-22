"use client";

import { useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { fetchJson } from "@/lib/fetch-json";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const PHRASE = "BORRAR TODO";

/** Borrar TODO el negocio de Dashfort, con registro de auditoría. Irreversible; solo el Propietario. */
export function DataEraseCard() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [password, setPassword] = useState("");
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function erase() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    const r = await fetchJson<{ ok: true; cleanupPending: boolean }>("/api/data-erase", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirm: text, password }),
    });
    setPassword("");
    if (r.ok && r.data?.ok === true) {
      if (r.status === 202 || r.data.cleanupPending) {
        window.alert("El negocio se eliminó. La limpieza de archivos locales sigue pendiente y se reintentará automáticamente.");
      }
      window.location.replace("/login");
      return;
    }
    submitting.current = false;
    setBusy(false);
    setError(!r.ok && r.status >= 400 && r.status < 500 ? r.error : "No pudimos confirmar el borrado. Consulta con soporte antes de volver a intentarlo.");
  }

  return (
    <Card className="border-danger-soft" data-testid="data-erase-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-danger-text">
          <Trash2 className="h-5 w-5" aria-hidden /> Eliminar este negocio
        </CardTitle>
        <CardDescription>
          Todo el equipo perderá el acceso a este negocio de inmediato.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Se eliminan los contactos, chats, mensajes, agentes, configuración y cuentas exclusivas de este negocio. Se solicita la eliminación de sus archivos locales.</li>
          <li>Tu número de WhatsApp queda desconectado de Dashfort. Si lo conectaste con Facebook, también puedes quitar la app desde tu cuenta de Meta.</li>
          <li>No se puede deshacer. Descarga antes tus datos si los quieres conservar.</li>
          <li>La bitácora puede conservar el nombre e identificador del negocio, la fecha, la dirección IP y los totales eliminados. Esta acción no borra copias de respaldo existentes ni datos en servicios externos.</li>
        </ul>
        {!open ? (
          <Button variant="outline" onClick={() => setOpen(true)} data-testid="data-erase-open">
            Quiero eliminar este negocio
          </Button>
        ) : (
          <div className="max-w-sm space-y-2">
            <Label htmlFor="erase-password">Tu contraseña actual de Dashfort</Label>
            <Input id="erase-password" type="password" required maxLength={128} autoComplete="current-password"
              disabled={busy} value={password} onChange={(e) => setPassword(e.target.value)} />
            <Label htmlFor="erase-confirm">Para confirmar escribe {PHRASE}</Label>
            <Input id="erase-confirm" disabled={busy} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button variant="destructive" disabled={busy || !password || text.trim() !== PHRASE} onClick={() => void erase()} data-testid="data-erase-confirm">
                {busy ? "Borrando…" : "Eliminar este negocio"}
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => { setOpen(false); setText(""); setPassword(""); setError(null); }}>
                Cancelar
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
