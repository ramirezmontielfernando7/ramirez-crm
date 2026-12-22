"use client";

import { Button } from "@/components/ui/button";

export function SessionUnavailable() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-start justify-center gap-4 p-6">
      <h1 className="text-xl font-semibold">No pudimos comprobar tu sesión</h1>
      <p role="alert">El servicio no está disponible en este momento. Espera unos segundos y vuelve a intentarlo.</p>
      <Button onClick={() => window.location.reload()}>Reintentar</Button>
    </main>
  );
}
