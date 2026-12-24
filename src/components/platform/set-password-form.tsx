"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "@/lib/auth/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Fase 3, PR 2 — La persona pone SU contraseña con un enlace de un solo uso
 * (activación o restablecimiento). Nadie más la ve.
 */
export function SetPasswordForm({ token, kind }: { token: string; kind: "activar" | "restablecer" }) {
  const [info, setInfo] = useState<{ name: string; email: string } | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [entering, setEntering] = useState(false);
  const [enterFailed, setEnterFailed] = useState(false);
  const [loginEmail, setLoginEmail] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const res = await fetch(`/api/account-link/${encodeURIComponent(token)}`, { signal: controller.signal });
      const json = (await res.json().catch(() => null)) as { name?: string; email?: string; error?: { message?: string } } | null;
      if (controller.signal.aborted) return;
      if (!res.ok || !json) setInvalid(json?.error?.message ?? "El enlace no es válido.");
      else setInfo({ name: json?.name ?? "", email: json?.email ?? "" });
    })().catch(() => {
      if (!controller.signal.aborted) setInvalid("No se pudo comprobar el enlace. Revisa tu conexión y recarga la página.");
    });
    return () => controller.abort();
  }, [token]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("Las dos contraseñas no coinciden.");
      return;
    }
    setSaving(true);
    const res = await fetch(`/api/account-link/${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    }).catch(() => null);
    setSaving(false);
    if (!res) {
      setError("No se pudo confirmar el cambio. Comprueba tu conexión e intenta entrar con tu nueva contraseña antes de repetirlo.");
      return;
    }
    const json = (await res.json().catch(() => null)) as { email?: string | null; error?: { message?: string } } | null;
    if (!res.ok || !json) {
      setError(json?.error?.message ?? "No se pudo guardar la contraseña.");
      return;
    }
    setLoginEmail(json?.email ?? null);
    setDone(true);
  }

  // Revisión primer cliente (2026-11-29): entrar con un clic, sin volver a
  // escribir correo y contraseña. Si algo falla, queda el enlace al login.
  async function enter() {
    if (!loginEmail) return;
    setEntering(true);
    const { error: err } = await signIn.email({ email: loginEmail, password }).catch(() => ({ error: true }));
    if (err) {
      setEntering(false);
      setEnterFailed(true);
      return;
    }
    router.push("/inbox");
    router.refresh();
  }

  const title = kind === "activar" ? "Activa tu cuenta" : "Pon tu nueva contraseña";
  return (
    <Card className="shadow-md">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {invalid && (
          <p role="alert" className="text-sm text-destructive" data-testid="set-password-invalid">
            {invalid}
          </p>
        )}
        {done && (
          <div className="space-y-3" data-testid="set-password-done">
            <p className="text-sm">Listo: tu contraseña quedó guardada. Ya puedes entrar.</p>
            {loginEmail && !enterFailed ? (
              <Button type="button" className="w-full" disabled={entering} onClick={() => void enter()} data-testid="set-password-enter">
                {entering ? "Entrando…" : "Entrar"}
              </Button>
            ) : (
              <Link href="/login" className="block text-center text-sm font-semibold text-brand-text underline">
                Iniciar sesión
              </Link>
            )}
          </div>
        )}
        {info && !done && (
          <form onSubmit={submit} className="space-y-4">
            <p className="text-sm text-text-2">
              {info.name} · {info.email}
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="new-password">Contraseña (de 8 a 128 caracteres)</Label>
              <Input id="new-password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm-password">Repítela</Label>
              <Input id="confirm-password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={saving}>
              {saving ? "Guardando…" : "Guardar contraseña"}
            </Button>
            <p className="text-xs text-text-3">El enlace es de un solo uso. Al guardar se cierran las sesiones abiertas de tu cuenta.</p>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
