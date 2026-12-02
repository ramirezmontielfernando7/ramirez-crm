import { z } from "zod";

/**
 * Validación central del entorno.
 *
 * Lazy + memoizada: se evalúa en el primer uso en runtime, nunca al importar.
 * Durante `next build` no hay secretos (la imagen se construye sin ellos), así
 * que en esa fase se aceptan placeholders — los valores reales llegan al boot.
 */

const envSchema = z.object({
  APP_BASE_URL: z.string().url(),
  DATABASE_URL: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(16),
  ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, {
      message:
        "ENCRYPTION_KEY debe ser 32 bytes en base64 (genera con: openssl rand -base64 32)",
    }),
  // Fase 3, PR 1: llave versionada (src/lib/crypto). ENCRYPTION_KEY es la
  // ACTUAL y ENCRYPTION_KEY_VERSION su número (default 1). Solo durante una
  // rotación: la anterior en ENCRYPTION_KEY_OLD + ENCRYPTION_KEY_OLD_VERSION;
  // el arranque re-cifra todo con la actual (docs/credenciales.md).
  ENCRYPTION_KEY_VERSION: z.coerce.number().int().min(1).max(32767).default(1),
  ENCRYPTION_KEY_OLD: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, {
      message: "ENCRYPTION_KEY_OLD debe ser 32 bytes en base64 (la ENCRYPTION_KEY anterior, tal cual)",
    })
    .optional(),
  ENCRYPTION_KEY_OLD_VERSION: z.coerce.number().int().min(1).max(32767).optional(),
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(8),
  META_APP_SECRET: z.string().optional(),
  META_GRAPH_API_VERSION: z.string().default("v25.0"),
  /**
   * Campañas v2: App ID de la app de Meta (público). Solo para subir la
   * imagen de ejemplo de una plantilla con encabezado de imagen. Un
   * placeholder `REEMPLAZA_…` o algo que no son dígitos cuenta como ausente.
   */
  META_APP_ID: z
    .string()
    .optional()
    .transform((v) => (v && /^\d+$/.test(v.trim()) ? v.trim() : undefined)),
  /**
   * Tech Provider, PR 1: ID de la configuración de «Registro insertado»
   * (Embedded Signup) de la app de Meta (Facebook Login for Business →
   * Configuraciones). Público. Con él y META_APP_ID + META_APP_SECRET, el
   * cliente conecta su WhatsApp con «Conectar con Facebook». Un placeholder
   * `REEMPLAZA_…` cuenta como ausente: queda solo la conexión manual.
   */
  META_EMBEDDED_SIGNUP_CONFIG_ID: z
    .string()
    .optional()
    .transform((v) => (v && /^\d+$/.test(v.trim()) ? v.trim() : undefined)),
  META_GRAPH_BASE_URL: z.string().url().default("https://graph.facebook.com"),
  // 051 (Pagos): API de Stripe. Solo se cambia en pruebas (apunta al mock).
  STRIPE_API_BASE_URL: z.string().url().default("https://api.stripe.com"),
  OPENROUTER_API_TOKEN: z.string().optional(),
  OPENROUTER_BASE_URL: z.string().url().default("https://openrouter.ai/api"),
  OPENROUTER_MODEL: z.string().optional(),
  OPENROUTER_JUDGE_MODEL: z.string().optional(),
  // 038 (PR 3): modelo del ANÁLISIS de conversaciones del asistente interno
  // (uno más barato que el del chat, p. ej. anthropic/claude-haiku-4.5).
  // Vacía = el de siempre (OPENROUTER_MODEL).
  OPENROUTER_ANALYSIS_MODEL: z
    .string()
    .optional()
    .transform((v) => v?.trim() || undefined),
  // Asistente interno: un modelo por modo del selector. Cada una vacía = se
  // usa la siguiente de la cadena (RÁPIDO → OPENROUTER_MODEL; NORMAL →
  // OPENROUTER_ANALYSIS_MODEL → OPENROUTER_JUDGE_MODEL → OPENROUTER_MODEL;
  // PROFUNDO → NORMAL). Se cambian sin tocar código (solo al reiniciar).
  ASSISTANT_MODEL_FAST: z.string().optional().transform((v) => v?.trim() || undefined),
  ASSISTANT_MODEL_NORMAL: z.string().optional().transform((v) => v?.trim() || undefined),
  ASSISTANT_MODEL_DEEP: z.string().optional().transform((v) => v?.trim() || undefined),
  // Modelos por FUNCIÓN (src/lib/ai/choice.ts): agentes = OPENROUTER_MODEL,
  // creador = OPENROUTER_CREATOR_MODEL, asistente = ASSISTANT_MODEL (un solo
  // modelo; Rápido/Normal/Profundo = esfuerzo bajo/medio/alto; también hace
  // el análisis de chats). Vacía = la cadena de las variables de arriba.
  ASSISTANT_MODEL: z.string().optional().transform((v) => v?.trim() || undefined),
  // Esfuerzo (none | low | medium | high) de agentes y creador. Vacías = low.
  // Caché de prompts de Claude: «5m» (por defecto) o «1h» (escribir cuesta 2×, leer sigue a 0.1×).
  AI_CACHE_TTL: z.string().optional().transform((v) => v?.trim() || undefined),
  AI_AGENT_EFFORT: z.string().optional().transform((v) => v?.trim() || undefined),
  AI_CREATOR_EFFORT: z.string().optional().transform((v) => v?.trim() || undefined),
  // Creador conversacional del agente y «Revisar este chat» (Estudio de IA):
  // modelo propio (p. ej. Sonnet 5.5). Vacía = el del juez, o el principal.
  OPENROUTER_CREATOR_MODEL: z
    .string()
    .optional()
    .transform((v) => v?.trim() || undefined),
  // Fase 3, PR 1: tope mensual (mes calendario UTC) de IA por organización
  // cuando la organización no tiene uno propio (tabla ai_quota). Vacías = sin
  // tope. Turnos = llamadas al modelo; tokens = entrada + salida.
  AI_DEFAULT_MONTHLY_TURNS: z.coerce.number().int().min(0).optional(),
  AI_DEFAULT_MONTHLY_TOKENS: z.coerce.number().int().min(0).optional(),
  // 035: tope mensual de tokens de EMBEDDINGS por organización (aparte de los
  // turnos del agente). Vacía = sin tope (lo normal con el contenedor local).
  AI_DEFAULT_MONTHLY_EMBED_TOKENS: z.coerce.number().int().min(0).optional().catch(undefined),
  // 038: tope mensual de tokens del ASISTENTE INTERNO para las organizaciones
  // que no tienen uno propio (Plataforma → topes). Vacía y sin tope propio =
  // el asistente no responde: nunca corre sin tope. Cuenta además en el total.
  AI_DEFAULT_MONTHLY_ASSISTANT_TOKENS: z.coerce.number().int().min(0).optional().catch(undefined),
  // 035: Documentos del agente (Laboratorio → Documentos). Interruptor de la
  // INSTANCIA, apagado por defecto: sin él la pestaña y sus rutas no existen
  // (404) y el agente no consulta documentos. Ej.: KB_DOCS=on. Se lee solo en
  // src/server/kb-docs/flag.ts. Por organización manda además el módulo
  // Laboratorio (que requiere Agente).
  KB_DOCS: z.string().optional(),
  // 035: servicio de embeddings OpenAI-compatible (POST {base}/v1/embeddings).
  // Opcional: sin él los documentos se buscan solo por texto. No se valida
  // como URL aquí a propósito (un valor mal escrito no debe tumbar el CRM):
  // src/lib/ai/embeddings.ts lo trata como «sin servicio» y lo registra.
  // Ej. contenedor local: http://vocero-embeddings:80 (docs/conocimiento-rag.md).
  EMBEDDINGS_BASE_URL: z.string().optional(),
  EMBEDDINGS_MODEL: z.string().default("intfloat/multilingual-e5-small"),
  // Solo con un proveedor de pago; el contenedor local no la necesita.
  EMBEDDINGS_API_TOKEN: z.string().optional(),
  // Prefijos de los modelos e5 («query: » / «passage: »). auto = si el nombre
  // del modelo es e5; e5 = siempre; none = nunca.
  EMBEDDINGS_PREFIX_MODE: z.enum(["auto", "e5", "none"]).default("auto").catch("auto"),
  // Notas de voz: servicio de transcripción OpenAI-compatible
  // (POST {base}/v1/audio/transcriptions). Opcional: sin él el agente sabe que
  // llegó un audio y pide que lo escriban. Ej. contenedor local con Whisper
  // (speaches): http://vocero-voz:8000 (docs/notas-de-voz.md). No se valida
  // como URL aquí: src/lib/ai/transcription.ts lo trata como «sin servicio».
  TRANSCRIBE_BASE_URL: z.string().optional(),
  TRANSCRIBE_MODEL: z.string().default("deepdml/faster-whisper-large-v3-turbo-ct2"),
  // Solo con un proveedor de pago (Groq, OpenAI); el contenedor local no la usa.
  TRANSCRIBE_API_TOKEN: z.string().optional(),
  // Idioma por defecto de las notas de voz (ISO-639-1). Vacío = que lo detecte.
  TRANSCRIBE_LANGUAGE: z.string().default("es"),
  // Respaldo OPCIONAL si el servicio de arriba falla: Amazon Transcribe
  // (src/lib/ai/transcription-aws.ts). Apagado sin las dos llaves. Llaves de
  // un usuario IAM con solo transcribe:StartStreamTranscription.
  TRANSCRIBE_AWS_ACCESS_KEY_ID: z.string().optional(),
  TRANSCRIBE_AWS_SECRET_ACCESS_KEY: z.string().optional(),
  TRANSCRIBE_AWS_REGION: z.string().default("us-east-1"),
  // Código de Amazon (es-US, es-ES…), no ISO-639-1.
  TRANSCRIBE_AWS_LANGUAGE: z.string().default("es-US"),
  // 035: límites por organización (valores por defecto; cada organización puede
  // tener los suyos en kb_document_limit — scripts/kb-limits.mjs).
  KB_DOCS_MAX_FILE_MB: z.coerce.number().positive().max(50).default(20).catch(20),
  KB_DOCS_MAX_DOCUMENTS: z.coerce.number().int().min(1).max(10_000).default(10_000).catch(10_000),
  KB_DOCS_MAX_CHUNKS: z.coerce.number().int().min(1).max(100_000).default(100_000).catch(100_000),
  // Similitud coseno mínima para que un fragmento cuente como relevante. Los
  // modelos e5 dan valores altos a casi todo: 0.80 es un corte prudente.
  KB_DOCS_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.8).catch(0.8),
  // 014/017: canales encendidos, separados por coma. WhatsApp siempre esta on.
  // Ej.: CHANNELS=whatsapp,instagram,messenger. Sin ella, la instancia es solo
  // WhatsApp y las superficies de los demas canales responden 404.
  CHANNELS: z.string().optional(),
  // 015: motor de agenda. Apagado por defecto — sin el, toda la superficie de
  // agenda responde 404 y la UI no la menciona. Ej.: AGENDA=on
  AGENDA: z.string().optional(),
  // 016: atribucion de anuncios y reporte a la Conversions API de Meta.
  // Apagada por defecto: sin ella no se captura de que anuncio vino una
  // conversacion, no se le reporta nada a Meta y la superficie da 404.
  // Ej.: ATRIBUCION=on
  ATRIBUCION: z.string().optional(),
  // 021: campanas de envio masivo por plantilla. Apagadas por defecto: sin
  // ellas la pantalla y las rutas de Campanas responden 404. Ej.: CAMPAIGNS=on
  CAMPAIGNS: z.string().optional(),
  // 021: mensajes por segundo del envio masivo (default 10, max 80).
  CAMPAIGN_SEND_RATE: z.string().optional(),
  // 015: bases de los conectores. Solo se sobreescriben para apuntar a los
  // mocks en el self-test; en producción se usan las reales.
  ZOOM_BASE_URL: z.string().url().default("https://api.zoom.us/v2"),
  ZOOM_OAUTH_BASE_URL: z.string().url().default("https://zoom.us"),
  GOOGLE_CAL_BASE_URL: z
    .string()
    .url()
    .default("https://www.googleapis.com/calendar/v3"),
  GOOGLE_OAUTH_BASE_URL: z.string().url().default("https://oauth2.googleapis.com"),
  ALLOW_SIGNUP: z.string().optional(),
  AGENT_COALESCE_MS: z.coerce.number().int().min(0).default(6000),
  WA_MOCK_ENABLED: z.string().optional(),
  // API key de un cerebro externo que conduzca la conversación por /api/bot/*.
  // Sin ella, toda esa superficie responde 401.
  BOT_API_KEY: z.string().optional(),
  // Fase 1 multitenant: id de la organización del PROPIETARIO de la
  // plataforma (org_…). Solo ella ve el token del webhook (H7) y recibe la
  // BOT_API_KEY de arriba (H2). Sin ella: nadie ve el token, la pantalla lo
  // avisa y la BOT_API_KEY no abre nada. Jamás se adivina con "la primera
  // organización".
  PLATFORM_ORG_ID: z.string().optional(),
  // «Quién responde a tus clientes»: el /health del cerebro externo (Nea),
  // consultado desde el servidor. Ej.: http://nea:8000/health (alias de la
  // red de Coolify). Sin ella, la tarjeta del Agente no pregunta a nadie.
  // No se valida aquí a propósito: es opcional y solo de diagnóstico, y con
  // `.url()` un valor mal escrito tumbaba el CRM entero (el entorno no
  // validaba y todo respondía 503). La tarjeta la marca como problema de
  // configuración y lo demás sigue funcionando (server/bot/status.ts).
  BRAIN_HEALTH_URL: z.string().optional(),
  // 008: volumen local de adjuntos (constitución II: sin S3/R2).
  MEDIA_DIR: z.string().default("./.dev-media"),
  NODE_ENV: z.string().default("development"),
});

export type Env = z.infer<typeof envSchema>;

const BUILD_PLACEHOLDERS: Record<string, string> = {
  APP_BASE_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://build:build@localhost:5432/build",
  BETTER_AUTH_SECRET: "placeholder-build-secret",
  ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
  META_WEBHOOK_VERIFY_TOKEN: "placeholder-verify-token",
};

let cached: Env | null = null;

export function getEnv(): Env {
  if (cached) return cached;
  const isBuild = process.env.NEXT_PHASE === "phase-production-build";
  // Los strings vacíos cuentan como ausentes: los compose/paneles suelen
  // inyectar VAR="" para opcionales y eso debe activar los defaults.
  const source = isBuild
    ? { ...BUILD_PLACEHOLDERS, ...stripEmpty(process.env) }
    : stripEmpty(process.env);
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const missing = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("\n  ");
    throw new Error(
      `Variables de entorno inválidas o faltantes:\n  ${missing}\n` +
        "Revisa .env.example para la guía de cada variable."
    );
  }
  cached = parsed.data;
  return cached;
}

/**
 * Solo pruebas: olvida el entorno memorizado para que el siguiente
 * `getEnv()` vuelva a leer `process.env` (p. ej. al cambiar de llave).
 */
export function resetEnvCacheForTests(): void {
  if (process.env.NODE_ENV === "production" && !isMockEnabled()) return;
  cached = null;
}

function stripEmpty(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined && v !== "") out[k] = v;
  }
  return out;
}

/** ¿`raw` es una URL cuyo host es estrictamente `localhost` o `127.0.0.1`? */
export function isLoopbackUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const { hostname } = new URL(raw);
    return hostname === "localhost" || hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

/**
 * true si el entorno de pruebas interno (mocks) está habilitado.
 *
 * Siempre exige `WA_MOCK_ENABLED=true`. Fuera de producción basta con eso.
 * Con `NODE_ENV=production` (el servidor compilado de `next start`) los mocks
 * solo existen si ADEMÁS hay `ALLOW_CI_MOCKS=true` y `APP_BASE_URL` apunta a
 * `localhost`/`127.0.0.1`: es el runner de CI corriendo la app compilada.
 * Un despliegue real tiene su dominio en `APP_BASE_URL`, así que ahí los
 * mocks siguen en 404 aunque alguien deje las dos banderas puestas.
 *
 * Se lee con corchetes A PROPÓSITO: así `next build` no sustituye el valor
 * en tiempo de compilación y la decisión se toma en runtime.
 */
export function isMockEnabled(): boolean {
  const env = process.env;
  if (env["WA_MOCK_ENABLED"] !== "true") return false;
  if (env["NODE_ENV"] !== "production") return true;
  return env["ALLOW_CI_MOCKS"] === "true" && isLoopbackUrl(env["APP_BASE_URL"]);
}

/** true si hay proveedor de IA configurado (token presente y no vacío). */
export function isAiConfigured(): boolean {
  const token = process.env.OPENROUTER_API_TOKEN;
  return typeof token === "string" && token.trim().length > 0;
}
