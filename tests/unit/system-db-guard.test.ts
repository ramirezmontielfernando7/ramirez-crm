import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * PR 3 multitenant — El pool de SISTEMA (`vocero_system`, en el PR 4 salta
 * RLS) es solo para lo que no es de una organización o sirve para
 * averiguarla. Cada archivo que lo usa está aquí, con su motivo y su número
 * exacto de usos: uno nuevo (o uno más en un archivo listado) pone esto en
 * rojo y obliga a justificarlo. Lo mismo para `getSql()` crudo, que se salta
 * el `app.org_id` por consulta.
 *
 * Si estás aquí porque esto se puso rojo: casi seguro lo que quieres es
 * `getDb()` dentro de `withAuth`, `runWithOrganization(org, …)` o
 * `withTenant(org, …)`.
 */
const PERMITIDOS: Record<string, { usos: number; motivo: string }> = {
  "src/lib/auth/index.ts": {
    usos: 1,
    motivo: "better-auth resuelve usuarios y sesiones antes de saber la organización, y escribe member/invitation",
  },
  "src/server/auth/on-signup.ts": {
    usos: 2,
    motivo: "crear la organización del primer registro y resolver la membresía que DECIDE la organización de la sesión",
  },
  "src/server/auth/registration.ts": {
    usos: 1,
    motivo: "cuenta organizaciones de toda la instancia para cerrar el registro público",
  },
  "src/server/bot/keys.ts": {
    usos: 2,
    motivo: "la llave decide la organización de /api/bot/*; y ligar BOT_API_KEY a PLATFORM_ORG_ID al arrancar",
  },
  "src/server/ai-connector/keys.ts": {
    usos: 1,
    motivo: "047: la llave del conector de IA decide la organización y la persona de /api/mcp (búsqueda por hash)",
  },
  "src/server/ai-connector/oauth.ts": {
    usos: 6,
    motivo: "047 PR 3: OAuth del conector de IA antes de saber la organización: registro dinámico y lectura de apps (tabla de plataforma ai_oauth_client), y el código / la llave de renovación por hash deciden organización y persona (canje, rotación, cierre por reúso, revocación RFC 7009)",
  },
  "src/server/credentials/resolve.ts": {
    usos: 1,
    motivo: "enrutamiento de webhooks: número / WABA / perfil / página / cuenta de Zernio → organización (sin descifrar tokens)",
  },
  "src/server/credentials/maintenance.ts": {
    usos: 1,
    motivo: "arranque: rotación de la llave de cifrado y secretos en claro → cifrados, en TODAS las organizaciones",
  },
  "src/server/mobile-push/delivery.ts": {
    usos: 1,
    motivo: "C9: consulta solo el enrutamiento de la sesión de Better Auth y su vencimiento. El rol app no lee session.",
  },
  "src/server/mobile-push/purge.ts": {
    usos: 1,
    motivo: "C9: enumera solo IDs de organizaciones para la purga; cada borrado conserva RLS.",
  },
  "src/server/platform-admin/org-status.ts": {
    usos: 1,
    motivo: "Fase 3: ¿la organización opera? (activa / suspendida / borrada) lo decide la plataforma, también antes de saber la organización de una sesión",
  },
  "src/server/modules/store.ts": {
    usos: 1,
    motivo: "Fase 3, PR 3: los módulos de una organización los decide la plataforma; se consultan también antes de abrir el contexto (webhook recién enrutado, arranque) y los escribe el administrador de plataforma",
  },
  "src/server/direct-connection/send.ts": {
    usos: 1,
    motivo: "Conexión directa (PR 3): al arrancar, qué organizaciones tienen dispositivo vinculado para retomar su fila de mensajes «En cola»; cada fila se retoma luego a nombre de la suya",
  },
  "src/server/credentials/direct.ts": {
    usos: 1,
    motivo: "Conexión directa: servidores del dispositivo vinculado (tabla de plataforma evolution_server, sin organización), cuántas empresas tiene cada uno y la conexión de cada organización (el webhook de estado y la revisión de cada 5 min la encuentran por el hash del token, antes de saber la organización)",
  },
  "src/server/platform-admin/admins.ts": {
    usos: 1,
    motivo: "Fase 3: quién es administrador de plataforma y su reautenticación (tabla de plataforma)",
  },
  "src/server/platform-admin/requests.ts": {
    usos: 1,
    motivo: "053: bandeja de solicitudes de la plataforma (tabla de plataforma, sin organización de dominio)",
  },
  "src/server/platform-admin/audit.ts": {
    usos: 1,
    motivo: "Fase 3: bitácora de plataforma (tabla de plataforma, sin organización)",
  },
  "src/server/platform-admin/links.ts": {
    usos: 1,
    motivo: "Fase 3: enlaces de un solo uso para poner contraseña (antes de tener sesión)",
  },
  "src/server/platform-admin/organizations.ts": {
    usos: 1,
    motivo: "Fase 3: el administrador de plataforma da de alta, suspende y borra organizaciones (por encima de ellas)",
  },
  "src/server/contacts-io/jobs.ts": {
    usos: 1,
    motivo: "Descubre solo los IDs de importaciones vencidas o pendientes y su organización; se procesan con RLS.",
  },
  "src/server/webhooks/inbox.ts": {
    usos: 1,
    motivo: "DF-03: bandeja durable de webhooks (tabla de plataforma webhook_inbox): se guarda ANTES de saber la organización; cada evento se procesa luego a nombre de la suya",
  },
  "src/server/inbox/interrupted.ts": {
    usos: 1,
    motivo: "DF-13: al arrancar y cada 10 min, los envíos por Meta que quedaron a medias en TODAS las organizaciones pasan a «no se sabe si llegó» (una sola sentencia, sin leer contenido)",
  },
  "src/server/webhooks/unrouted.ts": {
    usos: 1,
    motivo: "eventos de webhook sin organización (tabla de plataforma webhook_unrouted) y su limpieza de 7 días",
  },
  "src/instrumentation-node.ts": {
    usos: 1,
    motivo: "arranque: corridas del Laboratorio huérfanas de TODAS las organizaciones",
  },
  "src/server/campaigns/dispatcher.ts": {
    usos: 1,
    motivo: "Campañas v2: el programador de campañas (al arrancar y cada 15 s) lista las organizaciones con campañas por despachar en TODAS las organizaciones; cada despachador corre luego a nombre de la suya",
  },
  "src/server/meta-sync/daily.ts": {
    usos: 2,
    motivo: "Campañas v2: la sincronización diaria con Meta (salud + plantillas; y, PR 3, analíticas) lista las organizaciones activas con número conectado (cruza organizaciones); el trabajo de cada una corre luego a nombre de la suya",
  },
  "src/server/kb-docs/store.ts": {
    usos: 1,
    motivo: "035: al arrancar, los documentos del agente por (re)indexar de TODAS las organizaciones (solo ids); el indexado de cada uno corre luego a nombre de la suya",
  },
  "src/server/platform-admin/usage.ts": {
    usos: 1,
    motivo: "036 PR 4: la lista de /platform lee el consumo de IA del mes (ai_usage total) y los topes (ai_quota) de TODAS las organizaciones en dos lecturas agrupadas, más si una organización existe; solo números, nunca contenido. El detalle de una sola va con el pool de la app (runWithOrganization)",
  },
  "src/server/costs/pricing.ts": {
    usos: 1,
    motivo: "036 PR 3b: precios de IA de la plataforma (platform_ai_pricing, tabla de PLATAFORMA sin organización) con su historial; solo el administrador de plataforma",
  },
  "src/server/ai-settings/platform.ts": {
    usos: 5,
    motivo: "0070: modelos, esfuerzo y tope en USD de la instancia y de cada plan (platform_ai_defaults) y precio por modelo (platform_ai_model_price), tablas de PLATAFORMA sin organización; más el gasto estimado sumado de todas las organizaciones (solo números)",
  },
  "src/server/billing/store.ts": {
    usos: 1,
    motivo: "048: prueba gratis, «pagado hasta» e IA extra del mes (organization_billing) y pagos (organization_payment): los decide la plataforma y se leen con la organización explícita en caminos calientes (cada llamada a la IA, el despachador de campañas) que a veces no tienen contexto; solo fechas y montos, nunca contenido",
  },
  "src/server/platform-controls/store.ts": {
    usos: 1,
    motivo: "048: interruptores de emergencia (platform_kill_switch) y aviso a todos (platform_broadcast), tablas de PLATAFORMA sin organización",
  },
  "src/server/platform-admin/billing.ts": {
    usos: 1,
    motivo: "048: confirma que la organización existe y toma su nombre para la bitácora de plataforma al cambiar su prueba o registrar un pago; nunca contenido",
  },
  "src/server/platform-admin/health.ts": {
    usos: 1,
    motivo: "048: semáforo de clientes en la lista de /platform: último mensaje y envíos fallidos de 7 días de TODAS las organizaciones en lecturas agrupadas (solo conteos y fechas, nunca contenido)",
  },
  "src/server/platform-admin/self-erase.ts": {
    usos: 1,
    motivo: "«Borrar todos mis datos» del Propietario: borra su organización (en cascada), las cuentas que solo pertenecían a ella y deja una sola fila mínima en la bitácora de plataforma (organización y fecha, sin contenido); es trabajo de plataforma porque la organización y las cuentas no son tablas de dominio",
  },
  "src/server/whatsapp/connection-request.ts": {
    usos: 1,
    motivo: "Solicitud de conexión de WhatsApp (sin «Conectar con Facebook» abierto a clientes): toma el nombre de la organización y el correo de quien pide (tablas de plataforma de Better Auth) para la bitácora y el aviso de plataforma; solo metadatos, nunca contenido",
  },
  "src/server/plan-catalog/request.ts": {
    usos: 1,
    motivo: "0073: la solicitud de cambio de plan del Propietario toma el nombre de su organización y su correo (tablas de plataforma de Better Auth) para la bitácora de plataforma; solo metadatos, nunca contenido",
  },
  "src/server/plan-catalog/store.ts": {
    usos: 4,
    motivo: "0073: catálogo de planes (platform_plan_catalog) y 0077: WhatsApp de contacto (platform_setting), tablas de PLATAFORMA sin organización: lectura con caché y escritura del administrador de plataforma (048: también qué módulos trae cada plan); nunca datos de un negocio",
  },
  "src/server/ai-settings/admin.ts": {
    usos: 1,
    motivo: "0070: confirma que la organización existe y toma su nombre para la bitácora de plataforma al ver o cambiar su modelo y tope en dólares; nunca contenido",
  },
  "src/server/costs/report.ts": {
    usos: 1,
    motivo: "036 PR 3b: el panel de costos lee tokens y costo del mes (ai_usage) de TODAS las organizaciones en una lectura agrupada, más el nombre de las que tuvieron consumo; solo números, nunca contenido",
  },
  "src/server/chat-search/indexer.ts": {
    usos: 1,
    motivo: "052: la pasada de indexado de chats lista las organizaciones ACTIVAS (cruza organizaciones, solo ids); el indexado de cada una corre luego a nombre de la suya (RLS)",
  },
  "src/server/limits/daily.ts": {
    usos: 1,
    motivo: "036 PR 3a: la revisión periódica de avisos de consumo lista las organizaciones ACTIVAS con algún tope de almacenamiento, personas o módulos (cruza organizaciones); la revisión de cada una corre luego a nombre de la suya",
  },
  "src/server/learning/index.ts": {
    usos: 1,
    motivo: "050: la revisión de cada hora lista las organizaciones ACTIVAS con «Aprender de mis chats» encendido y sin pasada en 24 h (cruza organizaciones); cada pasada corre luego a nombre de la suya",
  },
  "src/server/auto-replies/forgotten.ts": {
    usos: 1,
    motivo: "049: la revisión periódica de chats olvidados lista las organizaciones ACTIVAS con el aviso encendido (cruza organizaciones); la revisión de cada una corre luego a nombre de la suya",
  },
  "src/server/usage/storage.ts": {
    usos: 1,
    motivo: "036 PR 2: el administrador de plataforma ve cuánto almacenamiento (aprox.) ocupa CADA organización: sumas agrupadas por organización, nunca contenido; la de una sola organización va con el pool de la app",
  },
  "src/server/db-role-check.ts": {
    usos: 1,
    motivo: "DF-12: al arrancar, con qué usuario conecta el pool de la app y si se salta RLS (pg_roles de current_user, sin organización ni datos)",
  },
  "src/app/api/health/route.ts": {
    usos: 2,
    motivo: "salud: `select 1` en los dos pools, sin organización",
  },
  "src/app/api/dev/wa-mock/status/route.ts": {
    usos: 1,
    motivo: "mock de desarrollo (404 en producción): como Meta, aún no sabe de qué organización es el wamid",
  },
};

const PATRON = /\b(getSystemDb|getSystemSql|getSql)\(\)/g;
const RAIZ = path.resolve(import.meta.dirname, "../..");

function archivos(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return archivos(p);
    return /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

function sinComentarios(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("pool de sistema y SQL crudo: solo donde está justificado", () => {
  const usos = new Map<string, number>();
  for (const abs of archivos(path.join(RAIZ, "src"))) {
    const rel = path.relative(RAIZ, abs).split(path.sep).join("/");
    if (rel === "src/lib/db/index.ts") continue;
    const n = sinComentarios(readFileSync(abs, "utf8")).match(PATRON)?.length ?? 0;
    if (n > 0) usos.set(rel, n);
  }

  it("ningún archivo fuera de la lista lo usa, y los listados no suman usos", () => {
    const mal: string[] = [];
    for (const [rel, n] of usos) {
      const p = PERMITIDOS[rel];
      if (!p) mal.push(`${rel}: ${n} uso(s) sin justificar`);
      else if (n !== p.usos) mal.push(`${rel}: ${n} uso(s), la lista dice ${p.usos}`);
    }
    expect(mal, mal.join("\n")).toEqual([]);
  });

  it("la lista no tiene archivos que ya no lo usan", () => {
    const sobran = Object.keys(PERMITIDOS).filter((rel) => !usos.has(rel));
    expect(sobran).toEqual([]);
  });

  it("cada excepción dice por qué", () => {
    for (const p of Object.values(PERMITIDOS)) expect(p.motivo.length).toBeGreaterThan(20);
  });
});
