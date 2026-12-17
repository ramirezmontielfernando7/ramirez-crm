import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/organization/access";

/**
 * 020 — La matriz de permisos de Vocero. UN solo lugar.
 *
 * Se declara con el control de acceso del plugin `organization` de
 * better-auth (el mismo objeto se le pasa al plugin en `src/lib/auth`), así
 * que sus propias rutas de organización respetan los mismos roles. Los
 * recursos de better-auth (`organization`, `member`, `invitation`, `team`,
 * `ac`) solo los tiene el propietario.
 *
 * Regla dura: ninguna ruta pregunta "¿es owner?". Pregunta `can(session,
 * "<permiso>")`. Así, darle o quitarle algo a un rol es cambiar ESTE archivo,
 * y la matriz de pruebas (`tests/unit/permissions*.test.ts`) lo vigila.
 */

const statements = {
  ...defaultStatements,
  /** Crear, renombrar, reordenar y borrar etapas del pipeline. */
  pipeline: ["edit"],
  /** Subir, editar y sincronizar plantillas de Meta. */
  templates: ["manage"],
  /** Marca, WhatsApp, webhooks, canales, agenda, anuncios. */
  settings: ["manage"],
  /** Perfil del agente de IA, base de conocimiento y Laboratorio. */
  agent: ["manage"],
  /** Cuentas del equipo y sus roles. */
  users: ["manage", "read"],
  /**
   * Exportar contactos (la base entera) e importarlos (021).
   * `consent_override`: al importar, cambiar el consentimiento de quien YA
   * pidió no recibir mensajes (opt_out → opt_in o desconocido). Sin él, una
   * baja se respeta siempre.
   */
  contacts: ["export", "import", "consent_override", "bulk"],
  /** 021 — Crear, renombrar y borrar etiquetas de contacto. */
  tags: ["manage"],
  /** 021 — Crear y lanzar campañas de envío masivo por plantilla. */
  campaigns: ["manage"],
  /** Asignar y reasignar chats/leads, uno a uno o en lote. */
  assignment: ["manage"],
  /** Ver TODOS los chats, leads y citas, no solo los asignados. */
  scope: ["all"],
  /**
   * `read`: entrar a Resultados (022: el Asesor no, ni a los suyos).
   * `all`: los de todo el equipo, no solo los propios.
   */
  results: ["read", "all"],
  /** 024 — Crear, editar y borrar entradas de Conocimientos (verlas y enviarlas: todos). */
  knowledge: ["manage"],
  /**
   * 025 — Chat de equipo. Usarlo no pide permiso (se ve por membresía).
   * `create_groups`: crear grupos desde Ajustes (delegable al Coordinador).
   * `announce`: publicar en el canal de avisos.
   * `oversee`: ver directos y grupos ajenos (solo lectura) y controlar los
   * ajustes de supervisión.
   */
  team_chat: ["create_groups", "announce", "oversee"],
  /**
   * Campañas v2 — ver la salud del número de WhatsApp (calidad, límite, uso
   * del día), sus alertas, y pedir a Meta una lectura nueva ("Actualizar").
   */
  number_health: ["read"],
  /**
   * 033 — Trabajo (Tareas y Notas). Crear y atender lo propio no pide
   * permiso; `manage` ve y edita las tareas de TODO el equipo.
   */
  work: ["manage"],
  /**
   * 034 — Eliminar un chat de forma permanente (con todos sus mensajes).
   * Archivar no lo pide: quien ve el chat puede archivarlo y recuperarlo.
   */
  conversation: ["delete"],
  /**
   * 036 — Ver el consumo y los topes de la organización («Uso y plan») y sus
   * avisos al 80 % y 100 %. Solo el Propietario.
   */
  usage: ["read"],
  /**
   * 049 — «Exportar todos mis datos» (contactos, embudo, chats y mensajes en
   * un ZIP). Solo el Propietario: es TODA la base de clientes.
   */
  data: ["export", "erase"],
  /**
   * 038 — Usar el asistente interno (preguntas sobre los datos propios; solo
   * lectura). Solo el Propietario, y solo si la plataforma encendió el módulo.
   */
  assistant: ["use"],
  /**
   * Conexión directa (PR 1; solo si la plataforma encendió el módulo).
   * `mode`: cambiar el modo de un chat (Meta / Directa / Automática).
   * `link`: vincular el dispositivo por QR, reconectar y desvincular.
   * `limits`: editar los límites de envío y la configuración avanzada.
   * Los tres son del Propietario; él los delega a Coordinador y Asesor desde
   * Ajustes (DELEGABLE, abajo). De fábrica, el Coordinador cambia el modo.
   */
  direct_connection: ["mode", "link", "limits"],
  /**
   * 046 — «Mi número» (solo si la plataforma encendió el complemento):
   * autorizar a una persona, su tipo (personal/empresa), los ajustes de un
   * número de empresa y revocarlo. Propietario y Coordinador. Lo de un número
   * personal (sus interruptores, su QR) es solo de su dueño: no es permiso.
   */
  mi_numero: ["manage"],
  /**
   * 051 — Pagos con Stripe (solo si la plataforma encendió el complemento).
   * `read`: ver la sección Pagos (links, cobros, suscripciones).
   * Las operaciones, la conciliación, las credenciales y los informes son
   * independientes. Las delegaciones financieras son por membresía.
   */
  payments: ["read", "create", "reconcile", "manage", "reports"],
  /**
   * 053 — Formularios web (solo si la plataforma encendió el complemento).
   * `read`: ver los formularios y sus envíos. `manage`: crear, editar, apagar
   * y borrar formularios (Propietario y Coordinador).
   */
  forms: ["manage", "read"],
} as const;

export const ac = createAccessControl(statements);

const owner = ac.newRole({
  pipeline: ["edit"],
  templates: ["manage"],
  settings: ["manage"],
  agent: ["manage"],
  users: ["manage", "read"],
  contacts: ["export", "import", "consent_override", "bulk"],
  tags: ["manage"],
  campaigns: ["manage"],
  assignment: ["manage"],
  scope: ["all"],
  results: ["read", "all"],
  knowledge: ["manage"],
  team_chat: ["create_groups", "announce", "oversee"],
  number_health: ["read"],
  work: ["manage"],
  conversation: ["delete"],
  usage: ["read"],
  data: ["export", "erase"],
  assistant: ["use"],
  direct_connection: ["mode", "link", "limits"],
  mi_numero: ["manage"],
  payments: ["read", "create", "reconcile", "manage", "reports"],
  forms: ["manage", "read"],
});

/** Operación: reparte, ve todo, edita etapas y plantillas. No configura. */
const coordinador = ac.newRole({
  pipeline: ["edit"],
  templates: ["manage"],
  users: ["read"],
  // 021: importa y exporta bases y lanza campañas: es la operación del día a
  // día de una agencia con su cliente (decisión del dueño, 2026-09-25).
  contacts: ["import", "export", "consent_override"],
  tags: ["manage"],
  campaigns: ["manage"],
  assignment: ["manage"],
  scope: ["all"],
  results: ["read", "all"],
  // 024: mantiene al día el material que el equipo manda a los clientes.
  knowledge: ["manage"],
  // 025: publica avisos. Crear grupos solo si el Propietario lo delega
  // (DELEGABLE, abajo); supervisar, nunca.
  team_chat: ["announce"],
  // Campañas v2: opera las campañas, así que ve la salud del número.
  number_health: ["read"],
  work: ["manage"],
  conversation: ["delete"],
  // 046: autoriza los «Mi número» del equipo (decisión de Fer, 2026-10-26).
  mi_numero: ["manage"],
  // 051: ve los cobros (no conecta la cuenta de Stripe).
  payments: ["read"],
  // 053: la Coordinadora crea y edita formularios (como cualquier captura de leads).
  forms: ["manage", "read"],
});

/** Solo lo suyo: sus chats y sus leads (que sí puede mover). Sin Resultados (022). */
const asesor = ac.newRole({});

export const roles = { owner, coordinador, asesor };

export type Role = keyof typeof roles;

export const ROLES: readonly Role[] = ["owner", "coordinador", "asesor"];

export const ROLE_LABEL: Record<Role, string> = {
  owner: "Propietario",
  coordinador: "Coordinador",
  asesor: "Asesor",
};

/** Roles que se pueden dar desde Ajustes → Equipo (propietario hay uno). */
export const ASSIGNABLE_ROLES: readonly Role[] = ["coordinador", "asesor"];

export const PAYMENT_PERMISSIONS = [
  "payments.read", "payments.create", "payments.reconcile", "payments.manage", "payments.reports",
] as const;
export type PaymentPermission = typeof PAYMENT_PERMISSIONS[number];

export function assignablePayments(role: string): readonly PaymentPermission[] {
  if (role === "coordinador") return PAYMENT_PERMISSIONS;
  if (role === "asesor") return ["payments.read", "payments.create"];
  return [];
}

export type Permission =
  | "pipeline.edit"
  | "templates.manage"
  | "settings.manage"
  | "agent.manage"
  | "users.manage"
  | "users.read"
  | "contacts.export"
  | "contacts.import"
  | "contacts.bulk"
  | "contacts.consent_override"
  | "tags.manage"
  | "campaigns.manage"
  | "assignment.manage"
  | "scope.all"
  | "results.read"
  | "results.all"
  | "knowledge.manage"
  | "team_chat.create_groups"
  | "team_chat.announce"
  | "team_chat.oversee"
  | "number_health.read"
  | "work.manage"
  | "conversation.delete"
  | "usage.read"
  | "data.export"
  | "data.erase"
  | "assistant.use"
  | "direct_connection.mode"
  | "direct_connection.link"
  | "direct_connection.limits"
  | "mi_numero.manage"
  | PaymentPermission
  | "forms.manage"
  | "forms.read";

/**
 * 025 — Permisos que el Propietario puede DELEGAR por organización, desde
 * Ajustes (no por código). Sigue siendo esta matriz la que decide: `can()`
 * solo acepta una delegación que esté declarada aquí para ese rol, y la
 * sesión trae las que la organización encendió (`grants`, ver
 * `delegatedGrants` en src/server/team-chat/settings.ts).
 */
export const DELEGABLE: Partial<Record<Permission, readonly Role[]>> = {
  "team_chat.create_groups": ["coordinador"],
  // Conexión directa: qué roles reciben cada uno lo guarda
  // `direct_connection_settings` (`*_roles`); solo con el módulo encendido.
  "direct_connection.mode": ["coordinador", "asesor"],
  "direct_connection.link": ["coordinador", "asesor"],
  "direct_connection.limits": ["coordinador", "asesor"],
};

/** ¿Algún permiso de este rol depende de la organización? (evita la consulta si no). */
export function hasDelegableFor(role: string): boolean {
  return Object.values(DELEGABLE).some((roles) => (roles as readonly string[]).includes(role));
}

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function roleLabel(role: string): string {
  return isRole(role) ? ROLE_LABEL[role] : "Sin rol";
}

/**
 * ¿Puede este rol hacer esto? Falla CERRADO: un rol desconocido (un `member`
 * que la migración no alcanzó, un typo en BD) no puede nada.
 *
 * `grants` (025): las delegaciones que la organización encendió. Solo cuentan
 * si `DELEGABLE` las declara para ESTE rol: un grant de más en la sesión no
 * le da nada a quien la matriz no lo permite.
 */
export function can(
  subject: { role: string; grants?: readonly Permission[]; paymentGrants?: readonly PaymentPermission[] },
  permission: Permission
): boolean {
  if (!isRole(subject.role)) return false;
  // Una revocación explícita ([]) también retira la lectura por defecto.
  // Ninguna delegación financiera se hereda del rol de otra membresía.
  if (permission.startsWith("payments.") && subject.role !== "owner" && subject.paymentGrants !== undefined) {
    return subject.paymentGrants.includes("payments.read") &&
      subject.paymentGrants.includes(permission as PaymentPermission) &&
      assignablePayments(subject.role).includes(permission as PaymentPermission);
  }
  const [resource, action] = permission.split(".") as [string, string];
  if (roles[subject.role].authorize({ [resource]: [action] }).success) return true;
  return (
    !!subject.grants?.includes(permission) &&
    (DELEGABLE[permission] ?? []).includes(subject.role)
  );
}
