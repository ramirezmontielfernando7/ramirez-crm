"use client";

import { cloneElement, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { PublicFormDto } from "@/lib/forms";

/** 053 — El formulario público: nombre y WhatsApp siempre, más las preguntas del negocio. */
export function PublicForm({ token, form }: { token: string; form: PublicFormDto }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!busy) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors, busy]);

  const set = (k: string, v: string) => setValues((s) => ({ ...s, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setGeneral(null);
    try {
      const res = await fetch(`/api/f/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...values, consent, website: values.website ?? "" }),
      });
      const json = (await res.json().catch(() => null)) as { message?: string; error?: { message?: string; fields?: Record<string, string> } } | null;
      if (res.ok) setDone(json?.message ?? "¡Gracias!");
      else if (res.status === 422 && json?.error?.fields) setErrors(json.error.fields);
      else setGeneral(json?.error?.message ?? "No se pudo enviar. Intenta de nuevo.");
    } catch {
      setGeneral("No se pudo enviar. Revisa tu conexión e intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="py-4 text-center" data-testid="public-form-done" role="status">
        <CheckCircle2 className="mx-auto h-8 w-8 text-success-text" strokeWidth={1.75} aria-hidden />
        <p className="mt-3 text-base font-semibold">{done}</p>
      </div>
    );
  }

  const field = (id: string, label: string, required: boolean, control: React.ReactElement<React.AriaAttributes & { required?: boolean }>) => (
    <div className="space-y-1.5">
      <Label htmlFor={`ff-${id}`}>
        {label}
        {required && <span aria-hidden> *</span>}
      </Label>
      {cloneElement(control, {
        required,
        "aria-invalid": errors[id] ? true : undefined,
        "aria-describedby": errors[id] ? `ff-error-${id}` : undefined,
      })}
      {errors[id] && (
        <p id={`ff-error-${id}`} className="text-sm text-danger-text" role="alert" data-testid={`public-form-error-${id}`}>
          {errors[id]}
        </p>
      )}
    </div>
  );

  return (
    <form ref={formRef} onSubmit={submit} className="space-y-4" noValidate data-testid="public-form">
      <div>
        {form.businessName && <p className="text-xs font-medium uppercase tracking-[0.04em] text-text-3">{form.businessName}</p>}
        <h1 className="mt-1 text-lg font-semibold" data-testid="public-form-title">{form.title}</h1>
        {form.description && <p className="mt-1 whitespace-pre-wrap text-sm text-text-2">{form.description}</p>}
      </div>
      {field("name", "Nombre", true, <Input id="ff-name" autoComplete="name" value={values.name ?? ""} onChange={(e) => set("name", e.target.value)} data-testid="public-form-name" />)}
      {field("phone", "WhatsApp", true, <Input id="ff-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="10 dígitos" value={values.phone ?? ""} onChange={(e) => set("phone", e.target.value)} data-testid="public-form-phone" />)}
      {form.fields.map((f) =>
        field(
          f.key,
          f.label,
          f.required,
          f.type === "textarea" ? (
            <Textarea id={`ff-${f.key}`} rows={3} value={values[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} data-testid={`public-form-${f.key}`} />
          ) : f.type === "select" ? (
            <select
              id={`ff-${f.key}`}
              value={values[f.key] ?? ""}
              onChange={(e) => set(f.key, e.target.value)}
              className="h-10 w-full rounded-md border bg-surface px-3 text-sm"
              data-testid={`public-form-${f.key}`}
            >
              <option value="">Elige una opción</option>
              {(f.options ?? []).map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          ) : (
            <Input id={`ff-${f.key}`} type={f.type === "email" ? "email" : "text"} value={values[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} data-testid={`public-form-${f.key}`} />
          )
        )
      )}
      {/* Casilla trampa: invisible para personas; los robots la llenan. */}
      <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          No llenar
          <input tabIndex={-1} autoComplete="off" value={values.website ?? ""} onChange={(e) => set("website", e.target.value)} />
        </label>
      </div>
      {form.consentText && (
        <label className="flex items-start gap-2 text-sm text-text-2">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1" data-testid="public-form-consent" />
          <span>{form.consentText}</span>
        </label>
      )}
      {general && (
        <p role="alert" className="text-sm text-danger-text">
          {general}
        </p>
      )}
      <Button type="submit" className="w-full" size="lg" disabled={busy} data-testid="public-form-submit">
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        {form.buttonText}
      </Button>
    </form>
  );
}
