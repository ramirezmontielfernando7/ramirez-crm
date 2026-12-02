import { mockGuard } from "@/lib/dev-guard";

export const dynamic = "force-dynamic";

/**
 * Solo con los mocks: un sitio web de prueba para «Aprender de mi sitio web»
 * (050 PR B). La portada enlaza a una página del mismo sitio (se lee) y a
 * otro dominio (jamás se sigue).
 */
const PAGES: Record<string, string> = {
  "": `<h1>Pasteles Luna</h1>
<script>window.secreto = "Pregunta: esto no debe leerse?";</script>
<p>Pregunta: ¿Dónde están ubicados?</p>
<p>Respuesta: Estamos en Av. Tulum 123, Cancún, de lunes a sábado de 9 a 7.</p>
<a href="/api/dev/sitio-mock/envios">Envíos</a>
<a href="https://otro-dominio.example/precios">Otro sitio</a>`,
  envios: `<h2>Envíos</h2>
<p>Pregunta: ¿Hacen envíos a domicilio?</p>
<p>Respuesta: Sí, enviamos en todo Cancún el mismo día.</p>
<p>Pregunta: ¿Cuánto cuesta el pastel de chocolate?</p>
<p>Respuesta: El pastel de chocolate cuesta 450 pesos.</p>`,
};

export async function GET(_req: Request, ctx: { params: Promise<{ pagina?: string[] }> }) {
  const guard = mockGuard();
  if (guard) return guard;
  const key = ((await ctx.params).pagina ?? []).join("/");
  const body = PAGES[key];
  if (body === undefined) return new Response("no existe", { status: 404 });
  return new Response(`<!doctype html><html><body>${body}</body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
}
