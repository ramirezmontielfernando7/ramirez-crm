"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { fetchJson } from "@/lib/fetch-json";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const PHRASE = "BORRAR TODO";

/** Borrar TODO el negocio de Dashfort, sin dejar registros. Irreversible; solo el Propietario. */
export function DataEraseCard() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function erase() {
    setBusy(true);
    setError(null);
    const r = await fetchJson<{ ok: true }>("/api/data-erase", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirm: text }),
    });
    if (r.ok) {
      window.location.href = "/login";
      return;
    }
    setBusy(false);
    setError("No se pudo borrar. Revisa que escribiste la frase exacta e inténtalo de nuevo.");
  }

  return (
    <Card className="border-danger-soft" data-testid="data-erase-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-danger-text">
          <Trash2 className="h-5 w-5" aria-hidden /> Borrar todos mis datos
        </CardTitle>
        <CardDescription>
          Si ya no quieres usar Dashfort, puedes borrar todo ahora mismo, sin esperar a nadie.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Se borran tus contactos, chats, mensajes, archivos, agentes, configuración y las cuentas de tu equipo.</li>
          <li>Tu número de WhatsApp queda desconectado de Dashfort. Si lo conectaste con Facebook, también puedes quitar la app desde tu cuenta de Meta.</li>
          <li>No se puede deshacer. Descarga antes tus datos si los quieres conservar.</li>
          <li>Solo queda un registro mínimo para soporte: el nombre del negocio y la fecha del borrado, sin ningún contenido. Las copias de respaldo se renuevan solas y dejan de incluirte con el tiempo.</li>
        </ul>
        {!open ? (
          <Button variant="outline" onClick={() => setOpen(true)} data-testid="data-erase-open">
            Quiero borrar todo
          </Button>
        ) : (
          <div className="max-w-sm space-y-2">
            <Label htmlFor="erase-confirm">Para confirmar escribe {PHRASE}</Label>
            <Input id="erase-confirm" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button variant="destructive" disabled={busy || text.trim() !== PHRASE} onClick={() => void erase()} data-testid="data-erase-confirm">
                {busy ? "Borrando…" : "Borrar todo para siempre"}
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => { setOpen(false); setText(""); setError(null); }}>
                Cancelar
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
