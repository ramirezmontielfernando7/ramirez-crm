import { mockGuard } from "@/lib/dev-guard";

export const dynamic = "force-dynamic";

/** Lo que «dice» cualquier nota de voz del mock (lo busca el E2E). */
const VOZ_MOCK_TEXTO = "Hola, quiero saber el precio del plan Pro";

let llamadas = 0;

/**
 * Mock de `/v1/audio/transcriptions` (OpenAI-compatible, como speaches/Whisper).
 * Solo con el gate de mocks. Un audio que dice «FALLA» responde 503 (el
 * camino infeliz: el agente pide que lo escriban).
 */
export async function POST(req: Request) {
  const guard = mockGuard();
  if (guard) return guard;
  llamadas++;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof Blob) || !form?.get("model")) {
    return Response.json({ error: { message: "falta file o model" } }, { status: 400 });
  }
  const bytes = Buffer.from(await file.arrayBuffer()).toString("utf8");
  if (bytes.startsWith("FALLA")) return Response.json({ error: { message: "mock: servicio caído" } }, { status: 503 });
  return Response.json({ text: VOZ_MOCK_TEXTO });
}

/** Cuántas transcripciones se pidieron (lo lee el E2E). */
export async function GET() {
  const guard = mockGuard();
  if (guard) return guard;
  return Response.json({ llamadas });
}
