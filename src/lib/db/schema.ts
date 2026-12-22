import type { ImportCounts, ImportStatus } from "@/lib/contact-import";
import {
  bigint,
  boolean,
  customType,
  date,
  foreignKey,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Tiempo: todas las columnas son `timestamp without time zone` y el marco es
 * UTC. Drizzle lo respeta en ambas direcciones; `now()` de los `defaultNow()`
 * solo lo respeta porque la conexión fija `TimeZone: "UTC"`
 * (ver src/lib/db/index.ts). No cambies una columna a `timestamptz` de forma
 * aislada: al leerla Drizzle seguiría añadiéndole "+0000" salvo que también
 * lleve `{ withTimezone: true }`.
 */

/* ============================================================
 * Auth (Better Auth + plugin organization)
 * ============================================================ */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  activeOrganizationId: text("active_organization_id"),
});

export const mobilePushDevices = pgTable("mobile_push_devices", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  sessionId: text("session_id").notNull().references(() => session.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  tokenCipher: text("token_cipher").notNull(),
  tokenIv: text("token_iv").notNull(),
  tokenTag: text("token_tag").notNull(),
  keyVersion: integer("key_version").notNull().default(1),
  platform: text("platform", { enum: ["android"] }).notNull().default("android"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at").notNull().defaultNow(),
  revokedAt: timestamp("revoked_at"),
}, (t) => [
  uniqueIndex("mobile_push_devices_org_user_token_uq").on(t.organizationId, t.userId, t.tokenHash),
  uniqueIndex("mobile_push_devices_active_token_uq").on(t.tokenHash).where(sql`${t.revokedAt} IS NULL`),
  index("mobile_push_devices_session_idx").on(t.sessionId),
  index("mobile_push_devices_seen_idx").on(t.lastSeenAt),
  check("mobile_push_devices_platform_ck", sql`${t.platform} = 'android'`),
]);

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const organization = pgTable(
  "organization",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").unique(),
    logo: text("logo"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    metadata: text("metadata"),
    /**
     * Fase 3, PR 2 — Estado de la organización, lo cambia SOLO el
     * administrador de plataforma (`src/server/platform/`):
     * `active` · `suspended` (sus usuarios no entran, sus webhooks van a
     * `webhook_unrouted`, no se envía nada) · `deleted` (borrado suave: igual
     * que suspendida, y `purge_after` dice desde cuándo se puede borrar de
     * verdad con `scripts/purge-organization.mjs`).
     */
    status: text("status", { enum: ["active", "suspended", "deleted"] })
      .notNull()
      .default("active"),
    statusReason: text("status_reason"),
    statusChangedAt: timestamp("status_changed_at"),
    deletedAt: timestamp("deleted_at"),
    purgeAfter: timestamp("purge_after"),
    /**
     * Fase 3, PR 3 — Organización "madre", opcional. Queda lista para la
     * reventa por agencias (una agencia con sus clientes); hoy NADA la lee ni
     * la escribe. `restrict`: no se borra una madre con hijas colgando.
     */
    parentId: text("parent_id").references((): AnyPgColumn => organization.id, {
      onDelete: "restrict",
    }),
  },
  (t) => [
    check("organization_status_chk", sql`${t.status} in ('active', 'suspended', 'deleted')`),
    index("organization_parent_idx").on(t.parentId),
    check("organization_parent_not_self_chk", sql`${t.parentId} is null or ${t.parentId} <> ${t.id}`),
  ]
);

export const member = pgTable("member", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  /**
   * 020: `owner` (Propietario) · `coordinador` · `asesor`. Texto libre en BD
   * a propósito (lo exige better-auth); lo que vale cada rol lo decide
   * `src/lib/auth/permissions.ts`, y un rol desconocido no puede nada.
   */
  role: text("role").notNull().default("asesor"),
  /**
   * 020: equipo de ventas del miembro. Esquema listo, sin interfaz todavía:
   * NULL = sin equipo, que es lo que tienen todas las instancias hoy.
   */
  salesTeamId: text("sales_team_id").references(() => salesTeam.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  // Fase 1 (H20): el equipo de una organización (Ajustes → Equipo, reparto)
  // y la membresía de un usuario dentro de ella.
  uniqueIndex("member_org_id_uq").on(t.organizationId, t.id),
  index("member_org_user_idx").on(t.organizationId, t.userId),
  // resolveMembership (H4): la sesión busca la membresía del usuario, la
  // más antigua primero, antes de saber su organización.
  index("member_user_created_idx").on(t.userId, t.createdAt),
]);

/** Bitácora de delegaciones financieras. La última revisión manda, incluso si es una revocación. */
export const paymentPermissionEvent = pgTable("payment_permission_event", {
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  memberId: text("member_id").notNull(),
  revision: integer("revision").notNull(),
  memberRole: text("member_role", { enum: ["coordinador", "asesor"] }).notNull(),
  permissions: text("permissions").array().notNull(),
  actor: text("actor").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.organizationId, t.memberId, t.revision] }),
  foreignKey({
    name: "payment_permission_member_fk",
    columns: [t.organizationId, t.memberId],
    foreignColumns: [member.organizationId, member.id],
  }).onDelete("cascade"),
  check("payment_permission_event_revision_check", sql`${t.revision} > 0`),
  check("payment_permission_event_member_role_check", sql`${t.memberRole} in ('coordinador','asesor')`),
  check("payment_permission_scope_ck", sql`
    (cardinality(${t.permissions}) = 0 OR 'payments.read' = ANY(${t.permissions}))
    AND ${t.permissions} <@ ARRAY['payments.read','payments.create','payments.reconcile','payments.manage','payments.reports']
    AND (${t.memberRole} <> 'asesor' OR ${t.permissions} <@ ARRAY['payments.read','payments.create'])`),
]);

/**
 * 020 — Equipo de ventas: un coordinador por equipo. Solo esquema; la interfaz
 * llega después. Vive aparte del `team` de better-auth a propósito: aquel
 * cambia la sesión (`activeTeamId`) y no sabe nada de coordinadores.
 */
export const salesTeam = pgTable(
  "sales_team",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    coordinatorUserId: text("coordinator_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("sales_team_org_idx").on(t.organizationId)]
);

export const invitation = pgTable("invitation", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: text("role"),
  status: text("status").notNull().default("pending"),
  expiresAt: timestamp("expires_at").notNull(),
  inviterId: text("inviter_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  // 0075: better-auth 1.7 la exige al arrancar (revisa el esquema).
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  // Fase 1 (H20): la app no usa invitaciones todavía (Fase 3), pero el
  // filtro por organización es el que aplicará RLS en el PR 4.
  index("invitation_org_idx").on(t.organizationId),
]);

/* ============================================================
 * Dominio (toda tabla lleva organization_id NOT NULL + índice org-first)
 * ============================================================ */

// Registro de la operación, no de su contenido: sin IDs de personas en JSON,
// teléfonos ni archivos. La referencia vigente en contact permite deshacer
// exactamente ese cambio sin adivinar quién sigue teniendo la etiqueta.
export const contactBulkAction = pgTable("contact_bulk_action", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  scopeLabel: text("scope_label").notNull(),
  affected: integer("affected").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  unique("contact_bulk_action_org_id_uq").on(t.organizationId, t.id),
  index("contact_bulk_action_org_date_idx").on(t.organizationId, t.createdAt),
]);

export const contact = pgTable(
  "contact",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /**
     * Llave de resolución WhatsApp (003): teléfono normalizado (521→52) o
     * `bsuid:<id>` cuando Meta no manda wa_id. Estable de por vida.
     */
    /**
     * 014: canal por el que vive este contacto. Aditivo y con default: toda
     * fila existente sigue significando exactamente lo mismo.
     */
    channel: text("channel", { enum: ["whatsapp", "instagram", "messenger"] })
      .notNull()
      .default("whatsapp"),
    /**
     * Llave de resolucion. WhatsApp: telefono normalizado (521 a 52) o
     * `bsuid:<id>`. Instagram (014): `ig:<IGSID>`. Estable de por vida.
     * El nombre `wa_identity` se conserva porque es contrato publicado:
     * `/api/bot/context?waIdentity=...` lo recibe y lo devuelve, y hay
     * cerebros externos que dependen de el.
     */
    waIdentity: text("wa_identity").notNull(),
    /** Teléfono como ATRIBUTO opcional (003): falta en contactos BSUID. */
    phone: text("phone"),
    /** Business-Scoped User ID si se conoce (003). */
    waUserId: text("wa_user_id"),
    /** Primer evento confirmado de Coexistencia: no implica alta nueva, fuente ni consentimiento. */
    waAgendaSyncedAt: timestamp("wa_agenda_synced_at"),
    waHistorySyncedAt: timestamp("wa_history_synced_at"),
    name: text("name").notNull(),
    /**
     * Quién puso este nombre.
     *
     * `perfil` = lo trajo WhatsApp y puede seguir actualizandose solo;
     * `manual` = lo escribio una persona en el CRM y NADIE lo pisa.
     *
     * Existe porque las dos cosas se necesitan a la vez: un contacto que
     * cambia su nombre de WhatsApp tiene que reflejarse (#51), y el operador
     * que renombro a alguien como "Juan - obra Polanco" no puede perder ese
     * trabajo con el siguiente mensaje.
     */
    nameSource: text("name_source", { enum: ["perfil", "manual"] })
      .notNull()
      .default("perfil"),
    notes: text("notes"),
    /**
     * Ficha de calificación que levanta un cerebro externo por
     * `PUT /api/bot/ficha`. Es un objeto libre a propósito: los datos que
     * importan de un lead los define cada negocio (una clínica querrá
     * "tratamiento", una constructora "metros"), y cablearlos como columnas
     * obligaría a migrar el CRM cada vez que alguien cambia su cuestionario.
     * Merge campo a campo; `null` explícito borra la clave.
     */
    ficha: jsonb("ficha").$type<Record<string, unknown>>(),
    /**
     * De dónde salió el prospecto. NULL = nadie la capturó, y entonces la API
     * la deduce. Así no hace falta backfill ni marcar en falso los contactos
     * que ya existían.
     */
    source: text("source", {
      enum: ["anuncio", "organico", "referido", "conocido", "otro"],
    }),
    archivedAt: timestamp("archived_at"),
    // 0091. Tres estados independientes: recuperar un contacto no reactiva
    // al prospecto si estaba pausado, ni le devuelve el consentimiento.
    trashedByAction: text("trashed_by_action"),
    prospectTrashedByAction: text("prospect_trashed_by_action"),
    prospectPausedByAction: text("prospect_paused_by_action"),
    /**
     * 021: ¿aceptó este contacto recibir mensajes masivos por WhatsApp?
     *
     * `desconocido` es el default de TODO contacto (existente, del webhook o
     * importado) porque nadie ha verificado nada. Las campañas solo pueden
     * apuntar a `opt_in` — regla dura en el servidor, no un aviso visual
     * (ver `src/server/campaigns/audience.ts`). Un `opt_out` es pegajoso:
     * ninguna importación lo revierte, solo una persona a mano.
     */
    waConsent: text("wa_consent", {
      enum: ["opt_in", "opt_out", "desconocido"],
    })
      .notNull()
      .default("desconocido"),
    /** 021: de dónde salió ese consentimiento ("formulario web", "importado…"). */
    waConsentSource: text("wa_consent_source"),
    /** 021: cuándo cambió por última vez (auditoría). NULL = nunca se tocó. */
    waConsentAt: timestamp("wa_consent_at"),
    /**
     * 038 (PR 6): Meta respondió 131050 a un envío: la persona dejó de
     * recibir MARKETING de este negocio desde WhatsApp. No toca `wa_consent`
     * (utilidad y autenticación le siguen llegando); las campañas de
     * marketing la omiten. NULL = sin aviso de Meta. Solo una persona lo
     * quita a mano (`PATCH /api/contacts/[id]`).
     */
    waMarketingOptOutAt: timestamp("wa_marketing_opt_out_at"),
    /**
     * 020: quién del equipo atiende a este contacto (su lead, su conversación
     * y sus citas). NULL = sin asignar, que es como nace todo lead.
     *
     * Regla dura: la ÚNICA puerta que escribe esta columna es
     * `src/server/assignment/assign.ts`, que a la vez anota el movimiento en
     * `contact_assignment_event`. Un test de vigilancia lo exige.
     */
    assignedUserId: text("assigned_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    assignedAt: timestamp("assigned_at"),
    /**
     * Campañas v2 (PR 2): correo OPCIONAL, solo como atributo (Vocero no
     * envía correos). No es único: dos contactos pueden compartirlo. Lo
     * llena la importación de audiencias sin pisar un valor existente.
     */
    email: text("email"),
    /**
     * Conexión directa (0055) — el ID privado de WhatsApp (`…@lid`) que a
     * veces entrega el dispositivo vinculado en lugar del teléfono. Se guarda
     * para unirlo con el contacto y no crear duplicados. Único por
     * organización cuando existe.
     */
    waLid: text("wa_lid"),
    /** Grupo de WhatsApp; nunca un destinatario de Meta. Protegido por RLS del contacto. */
    waGroupJid: text("wa_group_jid"),
    /**
     * Mi número (046, 0057) — el contacto nació en el chat PRIVADO de un
     * «Mi número» (p. ej. un familiar del asesor) y no es del CRM: solo lo ve
     * el dueño de ese número. Pasa a NULL (contacto normal) al marcarlo «Es
     * cliente» o en cuanto tiene un chat con el número de la empresa.
     */
    privateToNumberId: text("private_to_number_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: "contact_trashed_by_action_fk", columns: [t.organizationId, t.trashedByAction],
      foreignColumns: [contactBulkAction.organizationId, contactBulkAction.id] }),
    foreignKey({ name: "contact_prospect_trashed_by_action_fk", columns: [t.organizationId, t.prospectTrashedByAction],
      foreignColumns: [contactBulkAction.organizationId, contactBulkAction.id] }),
    foreignKey({ name: "contact_prospect_paused_by_action_fk", columns: [t.organizationId, t.prospectPausedByAction],
      foreignColumns: [contactBulkAction.organizationId, contactBulkAction.id] }),
    index("contact_org_assigned_idx").on(t.organizationId, t.assignedUserId),
    // 046: un número no se borra con contactos privados suyos (NO ACTION).
    foreignKey({
      name: "contact_org_private_number_fk",
      columns: [t.organizationId, t.privateToNumberId],
      foreignColumns: [directNumber.organizationId, directNumber.id],
    }).onDelete("no action"),
    // 0055: un `@lid` es de un solo contacto en la organización.
    uniqueIndex("contact_org_wa_lid_uq")
      .on(t.organizationId, t.waLid)
      .where(sql`${t.waLid} is not null`),
    uniqueIndex("contact_org_group_jid_uq").on(t.organizationId, t.waGroupJid).where(sql`${t.waGroupJid} is not null`),
    index("contact_org_email_idx").on(t.organizationId, sql`lower(${t.email})`),
    // 014: el canal entra en la llave. Sin el, un IGSID que coincidiera con
    // un telefono normalizado mezclaria dos personas en silencio.
    uniqueIndex("contact_org_channel_identity_uq").on(
      t.organizationId,
      t.channel,
      t.waIdentity
    ),
    index("contact_org_wa_user_id_idx").on(t.organizationId, t.waUserId),
    index("contact_active_page_idx").on(t.organizationId, t.updatedAt.desc(), t.id.desc())
      .where(sql`${t.archivedAt} is null and ${t.trashedByAction} is null`),
    index("contact_org_name_idx").on(t.organizationId, t.name),
    index("contact_org_consent_idx").on(t.organizationId, t.waConsent),
    unique("contact_org_id_uq").on(t.organizationId, t.id),
  ]
);

/* ============================================================
 * 021 — Etiquetas de contacto
 * ============================================================ */

/** Lotes inmutables. Dos subidas con igual nombre NO son la misma base. */
export const contactImportBatch = pgTable("contact_import_batch", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  memberCount: integer("member_count").notNull(),
  createdCount: integer("created_count").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  unique("contact_import_batch_org_id_uq").on(t.organizationId, t.id),
  index("contact_import_batch_org_date_idx").on(t.organizationId, t.createdAt),
]);

export const contactImportMember = pgTable("contact_import_member", {
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  batchId: text("batch_id").notNull(),
  contactId: text("contact_id").notNull(),
  wasCreated: boolean("was_created").notNull(),
}, (t) => [
  primaryKey({ name: "contact_import_member_pk", columns: [t.organizationId, t.batchId, t.contactId] }),
  index("contact_import_member_org_contact_idx").on(t.organizationId, t.contactId),
  foreignKey({ name: "contact_import_member_batch_fk", columns: [t.organizationId, t.batchId],
    foreignColumns: [contactImportBatch.organizationId, contactImportBatch.id] }).onDelete("cascade"),
  foreignKey({ name: "contact_import_member_contact_fk", columns: [t.organizationId, t.contactId],
    foreignColumns: [contact.organizationId, contact.id] }).onDelete("cascade"),
]);

/**
 * Etiqueta del negocio ("VIP", "Import: clientes-marzo.csv"…). El nombre es
 * único por organización: importar dos veces el mismo archivo reusa la misma
 * etiqueta en vez de duplicarla.
 */
export const contactTag = pgTable(
  "contact_tag",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Color de la paleta de la UI (`TAG_COLORS` de lib/tags.ts). NULL = neutro. */
    color: text("color"),
    /**
     * De dónde viene una etiqueta de SISTEMA: `import` = la automática
     * «Import: archivo» que crea la importación. NULL = etiqueta normal, de
     * una persona. Las de sistema no salen en la cápsula, el menú, el filtro
     * ni los selectores (solo en Audiencias); no se detecta por el nombre
     * porque una persona puede crear una que empiece con «Import:».
     */
    systemOrigin: text("system_origin"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("contact_tag_system_origin_chk", sql`${t.systemOrigin} is null or ${t.systemOrigin} in ('import')`),
    uniqueIndex("contact_tag_org_name_uq").on(t.organizationId, t.name),
    unique("contact_tag_org_id_uq").on(t.organizationId, t.id),
  ]
);

/**
 * Qué contacto lleva qué etiqueta. Cascada en los DOS lados: borrar una
 * etiqueta borra sus asignaciones (nunca los contactos) y borrar un contacto
 * se lleva sus etiquetas.
 */
export const contactTagAssignment = pgTable(
  "contact_tag_assignment",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull(),
    tagId: text("tag_id")
      .notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.contactId, t.tagId] }),
    index("contact_tag_assignment_org_tag_idx").on(t.organizationId, t.tagId),
    // Fase 1 (H6): el contacto es de la MISMA organización
    foreignKey({
      name: "contact_tag_assignment_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("cascade"),
    // Fase 1 (H6): la etiqueta es de la MISMA organización
    foreignKey({
      name: "contact_tag_assignment_org_tag_fk",
      columns: [t.organizationId, t.tagId],
      foreignColumns: [contactTag.organizationId, contactTag.id],
    }).onDelete("cascade"),
  ]
);

export const pipelineStage = pgTable(
  "pipeline_stage",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    /** open = etapa normal · won / lost = anclas no borrables */
    kind: text("kind", { enum: ["open", "won", "lost"] })
      .notNull()
      .default("open"),
    /** Color de la paleta de la UI (`TAG_COLORS` de lib/tags.ts). NULL = el respaldo por nombre. */
    color: text("color"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("pipeline_stage_color_chk", sql`${t.color} is null or ${t.color} in ('gris', 'azul', 'verde', 'ambar', 'rojo', 'morado')`),
    index("stage_org_pos_idx").on(t.organizationId, t.position),
    unique("pipeline_stage_org_id_uq").on(t.organizationId, t.id),
  ]
);

export const lead = pgTable(
  "lead",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull(),
    stageId: text("stage_id")
      .notNull(),
    position: integer("position").notNull().default(0),
    /**
     * Monto de la negociación en CENTAVOS ENTEROS. NULL = nadie lo capturó, que
     * no es lo mismo que cero: un trato sin monto no vale $0, simplemente no se
     * sabe, y el tablero lo dice con palabras en vez de sumar un cero.
     */
    amountCents: integer("amount_cents"),
    /**
     * 0088 — El chat donde nació esta ficha (NULL = ficha anterior, o nació sin
     * chat: alta manual, importación, formulario). Es el chat al que vuelve
     * «Abrir conversación»; si falta, se usa el chat de la empresa del contacto.
     * Nunca se rellena por coincidencia con fichas viejas.
     */
    conversationId: text("conversation_id"),
    /**
     * 0089 — Oportunidad: esta ficha marcada como venta en serio. «Abierta» =
     * `opportunityOpenedAt` lleno y la etapa sigue abierta (al ganar o perder
     * deja de serlo sin borrar nada). El importe, la etapa y el responsable ya
     * viven en la ficha y el contacto.
     */
    opportunityTitle: text("opportunity_title"),
    opportunityOpenedAt: timestamp("opportunity_opened_at"),
    opportunityOpenedBy: text("opportunity_opened_by"),
    nextStep: text("next_step"),
    nextStepAt: timestamp("next_step_at"),
    /** Moneda del monto; la del negocio al capturarlo (Ajustes → Marca). */
    currency: text("currency"),
    /**
     * Prioridad de cierre. NULL = nadie la ha decidido, que NO es lo mismo que
     * "media": nada la escribe automáticamente, así que el dueño puede confiar
     * en que lo que ve es lo que él puso.
     */
    priority: text("priority", { enum: ["alta", "media", "baja"] }),
    priorityUpdatedAt: timestamp("priority_updated_at"),
    lastActivityAt: timestamp("last_activity_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("lead_contact_uq").on(t.contactId),
    index("lead_org_stage_idx").on(t.organizationId, t.stageId, t.position),
    unique("lead_org_id_uq").on(t.organizationId, t.id),
    // Fase 1 (H6): el contacto es de la MISMA organización
    foreignKey({
      name: "lead_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("cascade"),
    // 0088: el chat de origen es de la MISMA organización; si se borra, queda NULL
    foreignKey({
      name: "lead_org_conversation_fk",
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [conversation.organizationId, conversation.id],
    }).onDelete("set null"),
    // Fase 1 (H6): la etapa es de la MISMA organización
    foreignKey({
      name: "lead_org_stage_fk",
      columns: [t.organizationId, t.stageId],
      foreignColumns: [pipelineStage.organizationId, pipelineStage.id],
    }).onDelete("no action"),
  ]
);

/**
 * Bitácora de movimientos de etapa: append-only. Nada se actualiza ni se borra;
 * corregir un dato es agregar un movimiento nuevo.
 *
 * Es el cimiento de todo lo histórico: sin ella el CRM solo sabe dónde está
 * cada lead HOY, y "¿cuánto cerré en julio?" no tiene respuesta.
 *
 * Regla dura: la ÚNICA puerta que escribe aquí —y que escribe `lead.stage_id`—
 * es `src/server/leads/stage-history.ts`. Un unit test de vigilancia falla si
 * aparece otra escritura, porque un camino que mueva el lead sin registrar el
 * evento no truena: solo hace que las gráficas mientan meses después.
 */
export const leadStageEvent = pgTable(
  "lead_stage_event",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    leadId: text("lead_id")
      .notNull(),
    /** Denormalizado a propósito: casi toda agregación cruza con el contacto,
     *  y el join extra se pagaría en cada consulta. */
    contactId: text("contact_id")
      .notNull(),
    /** NULL = el lead nació en `toStage` (evento de creación). */
    fromStageId: text("from_stage_id"),
    fromStageName: text("from_stage_name"),
    toStageId: text("to_stage_id"),
    /** Snapshots: sobreviven al renombre y al borrado de la etapa, para que
     *  reorganizar el tablero de hoy no reescriba el embudo del pasado. */
    toStageName: text("to_stage_name").notNull(),
    toStageKind: text("to_stage_kind", { enum: ["open", "won", "lost"] })
      .notNull()
      .default("open"),
    /** Cuándo PASÓ (no cuándo se registró). */
    occurredAt: timestamp("occurred_at").notNull().defaultNow(),
    /** NULL = no lo movió una persona (bot, sistema, migración). */
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    source: text("source", {
      enum: ["dueno", "bot", "sistema", "migracion"],
    })
      .notNull()
      .default("dueno"),
    /** true = fecha SEMBRADA en la migración, no observada. Cuenta para los
     *  totales pero jamás para promedios de tiempo. */
    approximate: boolean("approximate").notNull().default(false),
    /** Clave de un `loss_reason` de la organización (editables). */
    lossReason: text("loss_reason"),
    lossNote: text("loss_note"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("lse_org_occurred_idx").on(t.organizationId, t.occurredAt),
    index("lse_lead_occurred_idx").on(t.leadId, t.occurredAt),
    index("lse_org_kind_occurred_idx").on(
      t.organizationId,
      t.toStageKind,
      t.occurredAt
    ),
    // Perder un trato sin motivo es imposible a nivel de BASE, no por
    // disciplina de cada ruta. La excepción es la siembra de la migración: no
    // puede inventar un motivo que nadie capturó.
    check(
      "lse_loss_reason_ck",
      sql`${t.toStageKind} <> 'lost' OR ${t.approximate} = true OR ${t.lossReason} IS NOT NULL`
    ),
    // Fase 1 (H6): de la MISMA organización
    foreignKey({
      name: "lead_stage_event_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("cascade"),
    // Fase 1 (H6): de la MISMA organización
    foreignKey({
      name: "lead_stage_event_org_lead_fk",
      columns: [t.organizationId, t.leadId],
      foreignColumns: [lead.organizationId, lead.id],
    }).onDelete("cascade"),
    // Fase 1 (H6). En la BD es ON DELETE SET NULL (from_stage_id) (0025)
    foreignKey({
      name: "lead_stage_event_org_from_stage_fk",
      columns: [t.organizationId, t.fromStageId],
      foreignColumns: [pipelineStage.organizationId, pipelineStage.id],
    }).onDelete("set null"),
    // Fase 1 (H6). En la BD es ON DELETE SET NULL (to_stage_id) (0025)
    foreignKey({
      name: "lead_stage_event_org_to_stage_fk",
      columns: [t.organizationId, t.toStageId],
      foreignColumns: [pipelineStage.organizationId, pipelineStage.id],
    }).onDelete("set null"),
  ]
);

/**
 * 020 — Bitácora de asignaciones: append-only, mismo contrato que
 * `lead_stage_event`. Responde "¿quién tenía este lead, desde cuándo y quién
 * lo reasignó?". La única puerta que escribe aquí es
 * `src/server/assignment/assign.ts`.
 */
export const contactAssignmentEvent = pgTable(
  "contact_assignment_event",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull(),
    /** Denormalizado para cruzar con el embudo sin otro join. */
    leadId: text("lead_id"),
    /** NULL = estaba sin asignar. */
    fromUserId: text("from_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    /** NULL = quedó sin asignar. */
    toUserId: text("to_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    /** Quién lo reasignó; NULL = no fue una persona. */
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    /** `auto` queda reservado para el reparto automático (round-robin). */
    source: text("source", {
      enum: ["manual", "lote", "auto", "sistema", "migracion"],
    })
      .notNull()
      .default("manual"),
    reason: text("reason"),
    /** Agrupa los movimientos de una misma reasignación en lote. */
    batchId: text("batch_id"),
    occurredAt: timestamp("occurred_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("cae_org_occurred_idx").on(t.organizationId, t.occurredAt),
    index("cae_contact_occurred_idx").on(t.contactId, t.occurredAt),
    // Fase 1 (H6): de la MISMA organización
    foreignKey({
      name: "contact_assignment_event_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("cascade"),
    // Fase 1 (H6). En la BD es ON DELETE SET NULL (lead_id) (0025)
    foreignKey({
      name: "contact_assignment_event_org_lead_fk",
      columns: [t.organizationId, t.leadId],
      foreignColumns: [lead.organizationId, lead.id],
    }).onDelete("set null"),
  ]
);

/**
 * 026 — Participantes de un chat de cliente: asesores que TAMBIÉN lo ven y lo
 * atienden, además del asignado. La asignación principal
 * (`contact.assigned_user_id`) sigue siendo la única fuente de verdad de
 * "de quién es"; esto es un concepto aparte. La única puerta que escribe aquí
 * es `src/server/assignment/participants.ts`. `scopedContacts()` los incluye.
 */
export const contactParticipant = pgTable(
  "contact_participant",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    addedByUserId: text("added_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.contactId, t.userId] }),
    // `scopedContacts` hace un EXISTS por (contacto, usuario) en cada consulta
    // de la Bandeja; la PK lo cubre. Este cubre "¿dónde participo?".
    index("contact_participant_org_user_idx").on(t.organizationId, t.userId),
    // Fase 1 (H6): el contacto es de la MISMA organización
    foreignKey({
      name: "contact_participant_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("cascade"),
  ]
);

/** 026 — Bitácora de participantes (append-only): quién entró/salió, quién lo hizo. */
export const contactParticipantEvent = pgTable(
  "contact_participant_event",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action", { enum: ["added", "removed"] }).notNull(),
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    occurredAt: timestamp("occurred_at").notNull().defaultNow(),
  },
  (t) => [
    index("cpe_contact_occurred_idx").on(t.contactId, t.occurredAt),
    index("cpe_org_occurred_idx").on(t.organizationId, t.occurredAt),
    // Fase 1 (H6): de la MISMA organización
    foreignKey({
      name: "contact_participant_event_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("cascade"),
  ]
);

/**
 * 020 — Cómo se reparten los leads nuevos. Reservado: hoy solo existe
 * `manual` (llegan sin asignar). El round-robin leerá `mode` y avanzará
 * `cursor_user_id`; ver `src/server/assignment/strategy.ts`.
 */
export const assignmentSettings = pgTable("assignment_settings", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  mode: text("mode", { enum: ["manual", "round_robin"] })
    .notNull()
    .default("manual"),
  cursorUserId: text("cursor_user_id").references(() => user.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const conversation = pgTable(
  "conversation",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull(),
    /** Conversación del Laboratorio: jamás toca la API de WhatsApp. */
    isTest: boolean("is_test").notNull().default(false),
    /**
     * 014: canal de la conversacion. Denormalizado del contacto a proposito:
     * el ruteo de salida y el filtro de la bandeja lo leen en cada mensaje.
     */
    channel: text("channel", { enum: ["whatsapp", "instagram", "messenger"] })
      .notNull()
      .default("whatsapp"),
    /**
     * 0080 — Por qué número OFICIAL de la empresa habla este chat (el último
     * por el que escribió el contacto). NULL = el principal. Las respuestas
     * salen por este número.
     */
    waPhoneNumberId: text("wa_phone_number_id"),
    /**
     * 014: identificador del hilo en la plataforma de origen. Zernio entrega
     * un conversationId opaco ("no asumas su formato") que hace falta para
     * responder; WhatsApp no lo necesita y queda null.
     */
    channelThreadRef: text("channel_thread_ref"),
    aiEnabled: boolean("ai_enabled").notNull().default(true),
    handoffAt: timestamp("handoff_at"),
    handoffReason: text("handoff_reason", {
      // 008: manual_reply = el dueño respondió desde la app del teléfono.
      // hostilidad = el lead se puso agresivo y el agente se retiró.
      enum: [
        "cliente",
        "modelo",
        "error",
        "ventana",
        "hostilidad",
        "manual_reply",
        // Fase 3: la organización agotó su cuota mensual de IA.
        "cuota",
        // 042: el agente (o todos) está apagado por el equipo.
        "pausa",
      ],
    }),
    lastInboundAt: timestamp("last_inbound_at"),
    lastMessageAt: timestamp("last_message_at"),
    unreadCount: integer("unread_count").notNull().default(0),
    /**
     * 031 (PR B): el agente que respondió el último turno real. NULL = aún
     * ninguno. Solo lo escribe el turno (`src/server/agents/handover.ts`);
     * cuando cambia se anota `agent_changed` en la línea de tiempo.
     */
    lastAgentId: text("last_agent_id"),
    /**
     * 034: archivada = fuera de la Bandeja principal, pero conservada. NULL =
     * a la vista. Un mensaje entrante la desarchiva. (No confundir con
     * `contact.archived_at`, que archiva al contacto.)
     */
    archivedAt: timestamp("archived_at"),
    /**
     * 041: la campaña masiva que inició este chat y que el contacto AÚN no
     * responde. No NULL = vive en la pestaña «Campañas», fuera de la Bandeja
     * principal (ni no leídos ni avisos en vivo). Solo se marca si el
     * contacto nunca había escrito (`last_inbound_at` NULL); el primer
     * entrante la pasa a `campaign_replied_id` en la misma sentencia
     * (`ingest.ts`). Sin FK: borrar la campaña no toca el chat.
     */
    campaignPendingId: text("campaign_pending_id"),
    /** 041: la campaña a la que respondió («Respondió a campaña X»). */
    campaignRepliedId: text("campaign_replied_id"),
    /**
     * Conexión directa (0055) — por dónde sale lo que se escribe en este
     * chat: `meta` (Oficial), `directa` (sale y entra por el dispositivo
     * vinculado) o `mixta` (sale por el dispositivo, entra por Meta; en
     * pantalla «Automática»). Es UN solo dato: de él sale también por dónde
     * entra (`inboundSourceOf` en src/lib/direct-connection.ts), así no hay
     * dos ajustes que se contradigan. NULL = el modo por defecto de la
     * organización. Sin el módulo se ignora.
     */
    connectionMode: text("connection_mode", { enum: ["meta", "directa", "mixta"] }),
    /** 0055 — cuándo se cambió el modo por última vez (para el regreso automático). */
    connectionModeChangedAt: timestamp("connection_mode_changed_at"),
    /**
     * Mi número (046, 0057) — el número de una persona por el que va este
     * chat. NULL = un chat del número de la EMPRESA (todo lo de antes). Con
     * valor, el chat es de ese número y es PRIVADO de su dueño: nadie más lo
     * ve sin permiso (`conversation_access`). Un mismo cliente tiene un chat
     * por número, pero una sola ficha (`contact`).
     */
    directNumberId: text("direct_number_id"),
    /**
     * 046 — «Es cliente»: el dueño de un número personal pasó este chat al
     * CRM. NULL = privado. En los chats de la empresa no se usa.
     */
    clientMarkedAt: timestamp("client_marked_at"),
    clientMarkedBy: text("client_marked_by").references(() => user.id, { onDelete: "set null" }),
    /** 0061: la persona ya contestó «¿Es cliente?» con «No» en este chat: la barra no vuelve a salir. */
    clientPromptDismissedAt: timestamp("client_prompt_dismissed_at"),
    /** 049 — cuándo salió la bienvenida automática de este chat (una sola vez). */
    autoWelcomeAt: timestamp("auto_welcome_at"),
    /** 049 — el último «fuera de horario» automático (como mucho uno cada 12 h). */
    autoAwayAt: timestamp("auto_away_at"),
    /** 049 — el último aviso de «chat olvidado» (uno por mensaje del cliente). */
    forgottenAlertedAt: timestamp("forgotten_alerted_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "conversation_connection_mode_chk",
      sql`${t.connectionMode} is null or ${t.connectionMode} in ('meta', 'directa', 'mixta')`
    ),
    // 041: la pestaña «Campañas» y el filtro de la principal.
    index("conversation_org_campaign_pending_idx")
      .on(t.organizationId, t.campaignPendingId)
      .where(sql`${t.campaignPendingId} is not null`),
    // Una conversación real por contacto en el número de la empresa; las de
    // prueba no compiten (046: antes `conversation_org_contact_real_uq`).
    uniqueIndex("conversation_org_contact_company_uq")
      .on(t.organizationId, t.contactId)
      .where(sql`${t.isTest} = false and ${t.directNumberId} is null`),
    // 046: y una por contacto en cada «Mi número».
    uniqueIndex("conversation_org_number_contact_uq")
      .on(t.organizationId, t.directNumberId, t.contactId)
      .where(sql`${t.directNumberId} is not null`),
    index("conversation_org_last_idx").on(t.organizationId, t.lastMessageAt),
    index("conversation_org_archived_idx").on(t.organizationId, t.archivedAt),
    // Fluidez PR 3 (0053): la Bandeja paginada ordena por ESTA llave y el id.
    index("conversation_org_recent_idx").on(
      t.organizationId,
      sql`(coalesce(${t.lastMessageAt}, ${t.createdAt})) desc`,
      sql`${t.id} desc`
    ),
    unique("conversation_org_id_uq").on(t.organizationId, t.id),
    // Fase 1 (H6): el contacto es de la MISMA organización
    foreignKey({
      name: "conversation_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("cascade"),
    // 031 (PR B). En la BD es ON DELETE SET NULL (last_agent_id) (0036).
    foreignKey({
      name: "conversation_org_last_agent_fk",
      columns: [t.organizationId, t.lastAgentId],
      foreignColumns: [agent.organizationId, agent.id],
    }).onDelete("set null"),
    // 046: el número es de la MISMA organización. NO ACTION: un número con
    // chats no se borra suelto (al irse la persona, sus chats de cliente se
    // quedan con la empresa); borrar la organización borra todo junto.
    foreignKey({
      name: "conversation_org_direct_number_fk",
      columns: [t.organizationId, t.directNumberId],
      foreignColumns: [directNumber.organizationId, directNumber.id],
    }).onDelete("no action"),
  ]
);

export const message = pgTable(
  "message",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull(),
    /** ID de WhatsApp — UNIQUE (idempotencia). Nullable en salientes de prueba. */
    waMessageId: text("wa_message_id").unique(),
    replyToWaMessageId: text("reply_to_wa_message_id"),
    groupSender: text("group_sender"),
    groupSenderId: text("group_sender_id"),
    direction: text("direction", { enum: ["in", "out"] }).notNull(),
    type: text("type").notNull().default("text"),
    text: text("text"),
    status: text("status", {
      enum: ["pending", "sent", "delivered", "read", "failed"],
    })
      .notNull()
      .default("pending"),
    error: text("error"),
    aiGenerated: boolean("ai_generated").notNull().default(false),
    /**
     * 008 — Origen del saliente: IA (bot), operador del CRM, manual desde la
     * app de WhatsApp Business del teléfono (echo), o plantilla. En entrantes
     * queda el default y la UI lo ignora.
     */
    origin: text("origin", {
      enum: ["ai", "operator", "manual", "template"],
    })
      .notNull()
      .default("operator"),
    /** 008 — Adjunto del mensaje (imagen, doc, ubicación…), si lo hay. */
    mediaAssetId: text("media_asset_id"),
    waTimestamp: timestamp("wa_timestamp"),
    /**
     * Campañas v2 (PR 1) — hora de cada estado, según el `timestamp` que
     * manda Meta. Se guarda una sola vez cada una (la primera gana) y aunque
     * lleguen fuera de orden: un `delivered` que llega después del `read`
     * no cambia el estado, pero sí deja su hora. Ver `src/server/inbox/status.ts`.
     */
    sentAt: timestamp("sent_at"),
    deliveredAt: timestamp("delivered_at"),
    readAt: timestamp("read_at"),
    failedAt: timestamp("failed_at"),
    /** Código numérico del error de Meta (131049, 131026…); `error` lleva su traducción. */
    errorCode: integer("error_code"),
    /**
     * Objeto `pricing` del webhook de estados, tal como lo manda Meta (no se
     * deduce: las reglas de cobro cambian). NULL = Meta no lo reportó.
     */
    pricingBillable: boolean("pricing_billable"),
    pricingCategory: text("pricing_category"),
    pricingModel: text("pricing_model"),
    pricingType: text("pricing_type"),
    /**
     * Conexión directa (0055) — por dónde salió (o entró) este mensaje.
     * NULL = Meta, como todo lo anterior a la 0055. `directa` = por el
     * dispositivo vinculado.
     */
    transport: text("transport", { enum: ["meta", "directa"] }),
    /**
     * 0055 — el ID del OTRO lado: al salir por la conexión directa se guarda
     * el ID del dispositivo aquí, para unir el mensaje con su eco de Meta
     * (que trae su propio `wa_message_id`) sin mostrarlo dos veces.
     */
    altMessageId: text("alt_message_id"),
    /**
     * 049 — Mensaje AUTOMÁTICO sin IA (`welcome` | `away`). No cuenta como
     * respuesta de una persona (ni para el aviso de chats olvidados ni para
     * el tiempo de primera respuesta). NULL = lo escribió alguien o la IA.
     */
    autoKind: text("auto_kind"),
    /** 0055 — saliente detenido por los límites de envío: sale a esta hora («En cola»). */
    queuedUntil: timestamp("queued_until"),
    /**
     * 047 (0060) — saliente que mandó la IA de una persona por el conector
     * («enviado por IA», solo lo ve el equipo). NULL = no vino del conector.
     * Sin FK: la conexión nunca se borra (se revoca) y la tabla es grande.
     */
    aiConnectionId: text("ai_connection_id"),
    /**
     * 047 PR 4 — El nombre que tenía esa IA al enviar («Joe»), copiado: la
     * burbuja dice «Joe» sin consultar la conexión. NULL con conexión =
     * «Asistente».
     */
    aiSenderName: text("ai_sender_name"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("message_transport_chk", sql`${t.transport} is null or ${t.transport} in ('meta', 'directa')`),
    // 0055: unir el eco de Meta con lo enviado por la conexión directa.
    index("message_org_alt_id_idx")
      .on(t.organizationId, t.altMessageId)
      .where(sql`${t.altMessageId} is not null`),
    // Campañas v2: destino de la FK compuesta de campaign_recipient.
    unique("message_org_id_uq").on(t.organizationId, t.id),
    index("message_org_conv_idx").on(
      t.organizationId,
      t.conversationId,
      t.createdAt
    ),
    // Fase 1 (H6): la conversación es de la MISMA organización
    foreignKey({
      name: "message_org_conversation_fk",
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [conversation.organizationId, conversation.id],
    }).onDelete("cascade"),
    // Fase 1 (H6). En la BD es ON DELETE SET NULL (media_asset_id): drizzle no sabe escribir la lista de columnas (0024)
    foreignKey({
      name: "message_org_media_asset_fk",
      columns: [t.organizationId, t.mediaAssetId],
      foreignColumns: [mediaAsset.organizationId, mediaAsset.id],
    }).onDelete("set null"),
  ]
);


export const messageReaction = pgTable("message_reaction", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  messageId: text("message_id").notNull(),
  conversationId: text("conversation_id").notNull(),
  direction: text("direction", { enum: ["in", "out"] }).notNull(),
  emoji: text("emoji").notNull(),
  waReactionMessageId: text("wa_reaction_message_id").unique(),
  seenWaIds: text("seen_wa_ids").array().notNull().default(sql`'{}'`),
  eventAt: timestamp("event_at"),
  pendingEmoji: text("pending_emoji"),
  pendingAt: timestamp("pending_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  check("message_reaction_direction_check", sql`${t.direction} in ('in', 'out')`),
  unique("message_reaction_message_direction_uq").on(t.messageId, t.direction),
  index("message_reaction_org_conv_idx").on(t.organizationId, t.conversationId, t.messageId),
  foreignKey({
    name: "message_reaction_org_message_fk",
    columns: [t.organizationId, t.messageId],
    foreignColumns: [message.organizationId, message.id],
  }).onDelete("cascade"),
  foreignKey({
    name: "message_reaction_org_conv_fk",
    columns: [t.organizationId, t.conversationId],
    foreignColumns: [conversation.organizationId, conversation.id],
  }).onDelete("cascade"),
]);

/**
 * PR 1 Fase 3 (H8) — De qué organización es cada WABA. `waba_id` es ÚNICO en
 * la instancia: los eventos a nivel WABA (plantillas, `account_update`) se
 * enrutan por aquí sin "la primera organización que lo tenga". Una WABA puede
 * tener varios números; el esquema lo admite (cada número es una fila de
 * `meta_credentials` que cuelga de su WABA), aunque hoy sea uno por
 * organización.
 */
export const whatsappBusinessAccount = pgTable(
  "whatsapp_business_account",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    wabaId: text("waba_id").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("whatsapp_business_account_waba_uq").on(t.wabaId),
    // Destino de la FK compuesta de meta_credentials; empieza por la organización.
    unique("whatsapp_business_account_org_waba_uq").on(t.organizationId, t.wabaId),
  ]
);

/**
 * 008 — Adjuntos: archivo (imagen/video/audio/documento/sticker) copiado al
 * volumen local (`MEDIA_DIR`) o contenido estructurado (location/contacts) en
 * `payload`. Meta expira sus archivos (~30 días): el disco propio es la
 * fuente durable (constitución II: sin S3/R2).
 */
export const mediaAsset = pgTable(
  "media_asset",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: text("kind", {
      enum: [
        "image",
        "video",
        "audio",
        "document",
        "sticker",
        "location",
        "contacts",
      ],
    }).notNull(),
    /** media id de Graph (entrantes/salientes subidos); NULL en location/contacts. */
    waMediaId: text("wa_media_id"),
    mimeType: text("mime_type"),
    fileName: text("file_name"),
    fileSize: integer("file_size"),
    caption: text("caption"),
    /** location {latitude, longitude, name?, address?} o contacts (subset). */
    payload: jsonb("payload"),
    /** Ruta relativa dentro de MEDIA_DIR; NULL si aún no descargado o no aplica. */
    storagePath: text("storage_path"),
    fetchStatus: text("fetch_status", {
      enum: ["available", "pending", "failed"],
    })
      .notNull()
      .default("pending"),
    fetchError: text("fetch_error"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("media_asset_org_idx").on(t.organizationId, t.createdAt),
    index("media_asset_wa_media_idx").on(t.waMediaId),
    unique("media_asset_org_id_uq").on(t.organizationId, t.id),
  ]
);

export const metaCredentials = pgTable(
  "meta_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    wabaId: text("waba_id").notNull(),
    phoneNumberId: text("phone_number_id").notNull(),
    displayPhoneNumber: text("display_phone_number"),
    verifiedName: text("verified_name"),
    /**
     * 0080 — Nombre que la empresa le pone al número («Ventas», «Sucursal
     * Centro»). Es lo que se ve en la Bandeja; NULL = se muestra el teléfono.
     */
    label: text("label"),
    /** 0080 — Color de la etiqueta del número (clave de `TAG_COLORS`); NULL = automático por orden. */
    color: text("color"),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    /**
     * PR 1 Fase 3 — con qué versión de ENCRYPTION_KEY está cifrado lo de esta
     * fila (`src/server/credentials/`). La rotación la sube al arrancar.
     */
    keyVersion: integer("key_version").notNull().default(1),
    status: text("status", { enum: ["connected", "reconnect_required"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 0080: VARIOS números oficiales por organización (antes uno:
    // `meta_credentials_org_uq`). El «principal» es el más antiguo.
    index("meta_credentials_org_idx").on(t.organizationId, t.createdAt),
    // El webhook enruta por phone_number_id: debe ser único en la instancia.
    uniqueIndex("meta_credentials_phone_uq").on(t.phoneNumberId),
    // H8: la WABA declarada es de ESTA organización (y de ninguna otra).
    foreignKey({
      name: "meta_credentials_org_waba_fk",
      columns: [t.organizationId, t.wabaId],
      foreignColumns: [whatsappBusinessAccount.organizationId, whatsappBusinessAccount.wabaId],
    }),
  ]
);

/**
 * 014 - Credenciales del canal de Instagram. Tabla explicita (no un jsonb
 * generico) porque unas credenciales tienen forma fija y conocida: asi
 * conservan tipado e indices. El token se cifra con los mismos helpers que el
 * de WhatsApp; un segundo mecanismo de cifrado seria un segundo mecanismo que
 * auditar.
 */
export const instagramCredentials = pgTable(
  "instagram_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** De donde vienen los mensajes: API unificada o app propia de Meta. */
    source: text("source", { enum: ["zernio", "meta"] }).notNull(),
    /** IG_ID del perfil profesional: por el enruta el webhook. */
    igUserId: text("ig_user_id").notNull(),
    /** Zernio: accountId de la cuenta conectada. Meta directo: null. */
    accountRef: text("account_ref"),
    username: text("username"),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    /**
     * Secreto HMAC de las entregas (Zernio) EN CLARO: obsoleto desde la 0028.
     * El arranque lo pasa a `webhook_secret_cipher` y lo deja en NULL
     * (`src/server/credentials/maintenance.ts`). Nadie lo escribe ya.
     */
    webhookSecret: text("webhook_secret"),
    /** Secreto HMAC de las entregas (Zernio), cifrado; null en modo Meta. */
    webhookSecretCipher: text("webhook_secret_cipher"),
    webhookSecretIv: text("webhook_secret_iv"),
    webhookSecretTag: text("webhook_secret_tag"),
    /**
     * PR 1 Fase 3 — con qué versión de ENCRYPTION_KEY está cifrado lo de esta
     * fila (`src/server/credentials/`). La rotación la sube al arrancar.
     */
    keyVersion: integer("key_version").notNull().default(1),
    status: text("status", { enum: ["connected", "reconnect_required"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("instagram_credentials_org_uq").on(t.organizationId),
    uniqueIndex("instagram_credentials_ig_user_uq").on(t.igUserId),
    index("instagram_credentials_account_ref_idx").on(t.accountRef),
  ]
);

/**
 * 017 — Credenciales del canal de Messenger: la página de Facebook y su token
 * de acceso, cifrado con el mismo AES-256-GCM que los demás. Tabla propia y
 * explícita, como la de Instagram: unas credenciales tienen forma fija y
 * conocida, y esconderlas en un jsonb perdería el tipado y los índices.
 */
export const messengerCredentials = pgTable(
  "messenger_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** De donde vienen los mensajes: API unificada o app propia de Meta. */
    source: text("source", { enum: ["zernio", "meta"] })
      .notNull()
      .default("meta"),
    /**
     * ID de la página de Facebook: por él enruta el webhook de Meta
     * (`entry[].id`). En modo Zernio puede no conocerse — ahí enruta
     * `account_ref` — así que es opcional.
     */
    pageId: text("page_id"),
    pageName: text("page_name"),
    /** Zernio: accountId de la cuenta conectada. Meta directo: null. */
    accountRef: text("account_ref"),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    /**
     * Secreto HMAC de las entregas (Zernio) EN CLARO: obsoleto desde la 0028.
     * El arranque lo pasa a `webhook_secret_cipher` y lo deja en NULL
     * (`src/server/credentials/maintenance.ts`). Nadie lo escribe ya.
     */
    webhookSecret: text("webhook_secret"),
    /** Secreto HMAC de las entregas (Zernio), cifrado; null en modo Meta. */
    webhookSecretCipher: text("webhook_secret_cipher"),
    webhookSecretIv: text("webhook_secret_iv"),
    webhookSecretTag: text("webhook_secret_tag"),
    /**
     * PR 1 Fase 3 — con qué versión de ENCRYPTION_KEY está cifrado lo de esta
     * fila (`src/server/credentials/`). La rotación la sube al arrancar.
     */
    keyVersion: integer("key_version").notNull().default(1),
    status: text("status", { enum: ["connected", "reconnect_required"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("messenger_credentials_org_uq").on(t.organizationId),
    uniqueIndex("messenger_credentials_page_uq").on(t.pageId),
    index("messenger_credentials_account_ref_idx").on(t.accountRef),
  ]
);

export const agentProfile = pgTable(
  "agent_profile",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    /**
     * 042 — Pausa GENERAL de emergencia (freno durante campañas masivas). NO
     * es `enabled`: ese es «el negocio ya encendió su agente»; esto es «alto
     * a todos los agentes, sin tocar su configuración». No NULL = en pausa:
     * los chats que el agente atendería pasan a atención humana.
     */
    pausedAt: timestamp("paused_at"),
    pausedBy: text("paused_by"),
    name: text("name").notNull().default("Asistente"),
    tone: text("tone"),
    instructions: text("instructions"),
    escalationRules: text("escalation_rules"),
    greeting: text("greeting"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("agent_profile_org_uq").on(t.organizationId)]
);

/**
 * 031 — Agentes de IA de una organización (Laboratorio como Centro de
 * Agentes). Una fila por identidad, incluido el agente GENERAL (máx. uno no
 * archivado por organización: `agent_general_uq`). La configuración vive en
 * dos JSON con la forma de `agentConfigSchema` (src/server/agents/config.ts):
 * `draft` (lo que se edita) y `published` (lo que atiende en producción).
 * Única puerta: src/server/agents/. `agent_profile` se conserva como dueño
 * del interruptor global y espejo del general publicado (`mirror.ts`).
 */
export const agent = pgTable(
  "agent",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    internalName: text("internal_name").notNull(),
    isGeneral: boolean("is_general").notNull().default(false),
    draft: jsonb("draft").notNull(),
    /** NULL = nunca publicado. El general siempre tiene uno. */
    published: jsonb("published"),
    publishedAt: timestamp("published_at"),
    publishedBy: text("published_by").references(() => user.id, { onDelete: "set null" }),
    archivedAt: timestamp("archived_at"),
    /** 042 — Interruptor de ESTE agente: no NULL = apagado (sus chats pasan a una persona). */
    pausedAt: timestamp("paused_at"),
    pausedBy: text("paused_by"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("agent_org_id_uq").on(t.organizationId, t.id),
    uniqueIndex("agent_general_uq")
      .on(t.organizationId)
      .where(sql`${t.isGeneral} and ${t.archivedAt} is null`),
    index("agent_org_idx").on(t.organizationId, t.createdAt),
    check("agent_internal_name_chk", sql`char_length(${t.internalName}) between 1 and 60`),
    check("agent_draft_chk", sql`jsonb_typeof(${t.draft}) = 'object'`),
    check("agent_published_chk", sql`${t.published} is null or jsonb_typeof(${t.published}) = 'object'`),
  ]
);

/**
 * 031 — Versiones publicadas de cada agente (append-only, últimas 30 por
 * agente). `snapshot` es la config tal como quedó; restaurar la carga al
 * BORRADOR, nunca a producción.
 */
export const agentPublishLog = pgTable(
  "agent_publish_log",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    agentId: text("agent_id").notNull(),
    action: text("action", { enum: ["publish", "restore", "legacy_put", "make_general"] }).notNull(),
    snapshot: jsonb("snapshot").notNull(),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    at: timestamp("at").notNull().defaultNow(),
  },
  (t) => [
    index("agent_publish_log_agent_at_idx").on(t.organizationId, t.agentId, t.at),
    check("agent_publish_log_action_chk", sql`${t.action} in ('publish', 'restore', 'legacy_put', 'make_general')`),
    check("agent_publish_log_snapshot_chk", sql`jsonb_typeof(${t.snapshot}) = 'object'`),
    foreignKey({
      name: "agent_publish_log_org_agent_fk",
      columns: [t.organizationId, t.agentId],
      foreignColumns: [agent.organizationId, agent.id],
    }).onDelete("cascade"),
  ]
);

/**
 * 031 (PR B) — Qué agente atiende cada etapa del pipeline. La llave primaria
 * `(organization_id, stage_id)` es la regla «un agente por etapa» (D6); un
 * agente puede tener varias. Solo opera con el módulo Laboratorio (D7) y solo
 * si el agente está publicado y no archivado (si no, atiende el general).
 * Única puerta: src/server/agents/assignments.ts.
 */
export const agentStageAssignment = pgTable(
  "agent_stage_assignment",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    stageId: text("stage_id").notNull(),
    agentId: text("agent_id").notNull(),
    assignedBy: text("assigned_by").references(() => user.id, { onDelete: "set null" }),
    assignedAt: timestamp("assigned_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "agent_stage_assignment_pk", columns: [t.organizationId, t.stageId] }),
    index("agent_stage_assignment_agent_idx").on(t.organizationId, t.agentId),
    foreignKey({
      name: "agent_stage_assignment_org_stage_fk",
      columns: [t.organizationId, t.stageId],
      foreignColumns: [pipelineStage.organizationId, pipelineStage.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "agent_stage_assignment_org_agent_fk",
      columns: [t.organizationId, t.agentId],
      foreignColumns: [agent.organizationId, agent.id],
    }).onDelete("cascade"),
  ]
);

export const kbEntry = pgTable(
  "kb_entry",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["qa", "block"] }).notNull(),
    question: text("question"),
    answer: text("answer"),
    content: text("content"),
    /** 031 — NULL = conocimiento compartido; si no, solo de ese agente. */
    agentId: text("agent_id"),
    /** 050 — `learned` = lo escribió «Aprender de mis chats»; editarlo lo vuelve `manual`. */
    origin: text("origin", { enum: ["manual", "learned"] }).notNull().default("manual"),
    /** 050 — `pending` = aprendido sobre precios o promociones: el agente no lo usa hasta que el dueño lo confirma. */
    status: text("status", { enum: ["active", "pending"] }).notNull().default("active"),
    /** 050 — En cuántos chats apareció (lo aprendido). */
    learnedCount: integer("learned_count").notNull().default(0),
    learnedAt: timestamp("learned_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("kb_org_idx").on(t.organizationId),
    index("kb_org_agent_idx").on(t.organizationId, t.agentId),
    foreignKey({
      name: "kb_entry_org_agent_fk",
      columns: [t.organizationId, t.agentId],
      foreignColumns: [agent.organizationId, agent.id],
    }).onDelete("cascade"),
  ]
);

/** 050 — Estado de «Aprender de mis chats» de una organización (una fila). */
export const aiLearning = pgTable("ai_learning", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  status: text("status", { enum: ["idle", "running", "failed"] }).notNull().default("idle"),
  progressDone: integer("progress_done").notNull().default(0),
  progressTotal: integer("progress_total").notNull().default(0),
  learnedTotal: integer("learned_total").notNull().default(0),
  lastError: text("last_error"),
  /** Hasta qué mensaje se leyó: las pasadas diarias solo leen lo nuevo. */
  watermarkAt: timestamp("watermark_at"),
  lastRunAt: timestamp("last_run_at"),
  startedAt: timestamp("started_at"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * 024 — Conocimientos: material que el EQUIPO consulta y envía a los clientes
 * (fichas, catálogos, políticas, respuestas tipo). Distinto de `kb_entry`,
 * que es lo que lee el agente de IA en su prompt: el agente NO lee esta tabla.
 *
 * Una entrada lleva texto, un archivo o ambos. El archivo vive en el volumen
 * local `MEDIA_DIR` (constitución II: sin S3/R2) con la ruta `<org>/<id>`.
 */
export const knowledgeEntry = pgTable(
  "knowledge_entry",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    /** Contenido de texto (lo que se manda como mensaje). Vacío si solo es archivo. */
    body: text("body").notNull().default(""),
    /** Etiquetas libres para filtrar (no son las etiquetas de contacto de 021). */
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    /** Ruta relativa en MEDIA_DIR; NULL = entrada solo de texto. */
    filePath: text("file_path"),
    fileName: text("file_name"),
    fileMime: text("file_mime"),
    fileSize: integer("file_size"),
    createdByUserId: text("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    /**
     * 040 — ¿Aparece en la Bandeja (`KnowledgePicker`) para envío rápido?
     * `false` = solo se guarda el original para el agente (Biblioteca
     * unificada: el mismo archivo alimenta `kb_document`). Las filas de antes
     * quedan en `true`.
     */
    showInChat: boolean("show_in_chat").notNull().default(true),
  },
  (t) => [
    index("knowledge_entry_org_updated_idx").on(t.organizationId, t.updatedAt),
    // 040 — Para la FK compuesta desde `kb_document.knowledge_entry_id`.
    unique("knowledge_entry_org_id_uq").on(t.organizationId, t.id),
  ]
);

/**
 * Campañas v2 (PR 1) — Un componente de plantilla como lo devuelve Meta.
 * Subconjunto tipado de lo que el CRM lee; el resto se conserva tal cual.
 */
export type TemplateComponent = {
  type: string;
  format?: string;
  text?: string;
  buttons?: { type: string; text?: string; url?: string; phone_number?: string; example?: unknown }[];
  example?: unknown;
  [key: string]: unknown;
};

export const template = pgTable(
  "template",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    language: text("language").notNull(),
    category: text("category").notNull(),
    body: text("body").notNull(),
    status: text("status", {
      enum: ["draft", "pending", "approved", "rejected"],
    })
      .notNull()
      .default("draft"),
    rejectionReason: text("rejection_reason"),
    waTemplateId: text("wa_template_id"),
    /**
     * Campañas v2 (PR 1) — los componentes completos tal como los guarda
     * Meta (HEADER, BODY, FOOTER, BUTTONS). NULL en plantillas anteriores a
     * la 0031 hasta la siguiente sincronización; `body` sigue siendo el
     * texto del cuerpo para quien ya lo lee.
     */
    components: jsonb("components").$type<TemplateComponent[]>(),
    /**
     * Estado crudo de Meta (APPROVED, PAUSED, DISABLED, IN_APPEAL…). `status`
     * conserva sus cuatro valores; solo se envía con `status = approved` Y
     * `meta_status` APPROVED (o NULL, filas anteriores a la 0031).
     */
    metaStatus: text("meta_status"),
    /** Motivo de pausa o desactivación que manda Meta. */
    pausedReason: text("paused_reason"),
    /** Calificación de calidad de la plantilla (GREEN, YELLOW, RED, UNKNOWN o NA). */
    qualityScore: text("quality_score"),
    /** Meta cambió la categoría: la anterior, cuándo, y cuándo lo vio el equipo. */
    previousCategory: text("previous_category"),
    categoryChangedAt: timestamp("category_changed_at"),
    categoryChangeSeenAt: timestamp("category_change_seen_at"),
    /**
     * Meta AVISÓ que la categoría va a cambiar (webhook
     * `template_category_update` con `correct_category`): la que tendrá y
     * desde cuándo (`category_update_timestamp`). `category` sigue siendo la
     * actual hasta que llegue el cambio hecho.
     */
    upcomingCategory: text("upcoming_category"),
    upcomingCategoryAt: timestamp("upcoming_category_at"),
    /** Última vez que se leyó de Meta (sincronización o webhook). */
    syncedAt: timestamp("synced_at"),
    /**
     * La imagen del encabezado, guardada en el disco propio (MEDIA_DIR) al
     * crear la plantilla desde el CRM: al ENVIAR, Meta pide la imagen en
     * cada mensaje y esta es la que se manda.
     */
    headerMediaAssetId: text("header_media_asset_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("template_org_wa_template_idx").on(t.organizationId, t.waTemplateId),
    // Campañas v2 (PR 1). En la BD es ON DELETE SET NULL (header_media_asset_id) (0031)
    foreignKey({
      name: "template_org_header_media_fk",
      columns: [t.organizationId, t.headerMediaAssetId],
      foreignColumns: [mediaAsset.organizationId, mediaAsset.id],
    }).onDelete("set null"),
    uniqueIndex("template_org_name_lang_uq").on(
      t.organizationId,
      t.name,
      t.language
    ),
    unique("template_org_id_uq").on(t.organizationId, t.id),
  ]
);

export const agentTestRun = pgTable(
  "agent_test_run",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["running", "done", "failed"] })
      .notNull()
      .default("running"),
    score: integer("score"),
    error: text("error"),
    /** 031 — Agente evaluado (NULL en corridas anteriores o si se borró). */
    agentId: text("agent_id"),
    /**
     * 031 — Lo que se evaluó, tal cual: `{ source, config, kbText }`. El
     * runner y el juez usan esto (no releen la BD a media corrida) y el
     * historial sigue siendo reproducible aunque el agente cambie.
     */
    agentSnapshot: jsonb("agent_snapshot"),
    startedAt: timestamp("started_at").notNull().defaultNow(),
    finishedAt: timestamp("finished_at"),
  },
  (t) => [
    // Lock de concurrencia en BD: máximo 1 corrida activa por organización.
    uniqueIndex("test_run_org_running_uq")
      .on(t.organizationId)
      .where(sql`${t.status} = 'running'`),
    index("test_run_org_idx").on(t.organizationId, t.startedAt),
    unique("agent_test_run_org_id_uq").on(t.organizationId, t.id),
    // 031. En la BD es ON DELETE SET NULL (agent_id) (0035).
    foreignKey({
      name: "agent_test_run_org_agent_fk",
      columns: [t.organizationId, t.agentId],
      foreignColumns: [agent.organizationId, agent.id],
    }).onDelete("set null"),
  ]
);

/* ============================================================
 * 015 — Motor de agenda (detrás de la bandera AGENDA)
 *
 * Las tablas se crean SIEMPRE, encendida o apagada la bandera: una tabla
 * vacía es inerte, y a cambio todas las instancias del mundo comparten la
 * misma estructura y la misma cadena de migraciones (ADR-001).
 * ============================================================ */

/** Configuración de la agenda del negocio: una fila por organización. */
export const calendarSettings = pgTable(
  "calendar_settings",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** `{"mon":[{"start":"09:00","end":"18:00"}]}` — hora de PARED, no UTC. */
    weeklyHours: jsonb("weekly_hours").notNull(),
    slotMinutes: integer("slot_minutes").notNull().default(30),
    bufferMinutes: integer("buffer_minutes").notNull().default(0),
    minNoticeHours: integer("min_notice_hours").notNull().default(2),
    maxDaysAhead: integer("max_days_ahead").notNull().default(7),
    timezone: text("timezone").notNull().default("America/Mexico_City"),
    /**
     * Cómo se entrega la reunión. `enlace-fijo` no habla con nadie: es el
     * default y la razón de que encender la agenda no exija terceros.
     * Un fork agrega el suyo al catálogo del código sin tocar esta columna.
     */
    connector: text("connector").notNull().default("enlace-fijo"),
    /** Sala fija del conector `enlace-fijo`; null ⇒ citas sin link. */
    meetingLink: text("meeting_link"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("calendar_settings_org_uq").on(t.organizationId)]
);

/**
 * La cita. Una sola tabla para sesiones y bloqueos manuales: un bloqueo es
 * una cita sin contacto que ocupa agenda igual.
 */
export const booking = pgTable(
  "booking",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["session", "block"] })
      .notNull()
      .default("session"),
    status: text("status", {
      enum: ["agendada", "realizada", "no_show", "cancelada"],
    })
      .notNull()
      .default("agendada"),
    source: text("source", { enum: ["manual", "ai"] })
      .notNull()
      .default("manual"),
    contactId: text("contact_id"),
    conversationId: text("conversation_id"),
    leadId: text("lead_id"),
    /** Instante UTC. El horario semanal es de pared; esto ya está resuelto. */
    scheduledAt: timestamp("scheduled_at").notNull(),
    /** Capturada al crear: cambiar la configuración no reescribe el pasado. */
    durationMinutes: integer("duration_minutes").notNull(),
    /**
     * Con qué conector nació la ENTREGA. Reprogramar y cancelar hablan con
     * ESTE, no con el activo: si el negocio cambia de proveedor, las citas ya
     * confirmadas siguen viviendo donde se crearon.
     */
    connector: text("connector"),
    /** Id de la reunión/evento en el proveedor; null en `enlace-fijo`. */
    externalRef: text("external_ref"),
    /**
     * El link que se le dio al cliente. Se COPIA, no se lee de la
     * configuración: la cita es un hecho histórico, no una vista del presente.
     */
    meetingLink: text("meeting_link"),
    /**
     * El proveedor falló al crear la reunión. La cita existe igual —un tercero
     * caído no cuesta la conversión— y el operador reintenta desde "Citas".
     */
    linkPending: boolean("link_pending").notNull().default(false),
    /** Conversación del Laboratorio: jamás llama a un conector real. */
    isTest: boolean("is_test").notNull().default(false),
    notes: text("notes"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("booking_org_when_idx").on(t.organizationId, t.scheduledAt),
    index("booking_org_status_idx").on(t.organizationId, t.status),
    /**
     * Anti doble-booking ATÓMICO. La re-validación al confirmar deja una
     * ventana entre leer y escribir; esto la cierra en la BASE: dos
     * confirmaciones simultáneas del mismo instante no pueden ganar las dos, y
     * la perdedora recibe un 23505 que el servicio traduce a `slot_taken` con
     * alternativas frescas. Las citas de prueba quedan fuera: no consumen la
     * agenda real.
     */
    uniqueIndex("booking_org_active_slot_uq")
      .on(t.organizationId, t.scheduledAt)
      .where(
        sql`${t.status} in ('agendada','realizada') and ${t.isTest} = false`
      ),
    // Fase 1 (H6): el contacto es de la MISMA organización
    foreignKey({
      name: "booking_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("cascade"),
    // Fase 1 (H6). En la BD es ON DELETE SET NULL (conversation_id) (0024)
    foreignKey({
      name: "booking_org_conversation_fk",
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [conversation.organizationId, conversation.id],
    }).onDelete("set null"),
    // Fase 1 (H6). En la BD es ON DELETE SET NULL (lead_id) (0024)
    foreignKey({
      name: "booking_org_lead_fk",
      columns: [t.organizationId, t.leadId],
      foreignColumns: [lead.organizationId, lead.id],
    }).onDelete("set null"),
  ]
);

/**
 * La memoria de lo ofrecido. Es lo que hace verificable el requisito
 * innegociable: sin fila aquí, no hay reserva.
 *
 * Vive en el CRM y no en quien conduce la conversación porque Vocero promete
 * "conecta TU propio cerebro": con la garantía del lado del cliente, cualquier
 * cerebro podría reservar un instante que jamás se ofreció y el CRM lo
 * aceptaría.
 */
export const offeredSlot = pgTable(
  "offered_slot",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull(),
    startUtc: timestamp("start_utc").notNull(),
    /** La etiqueta EXACTA que se le mostró al cliente. */
    label: text("label").notNull(),
    offeredAt: timestamp("offered_at").notNull().defaultNow(),
  },
  (t) => [
    index("offered_slot_conv_idx").on(t.conversationId, t.startUtc),
    // Fase 1 (H20): los huecos ofrecidos de un chat, en orden
    // (agenda/offers.ts: scoped(org, conversation_id) order by start_utc).
    index("offered_slot_org_conv_idx").on(t.organizationId, t.conversationId, t.startUtc),
    // Fase 1 (H6): de la MISMA organización
    foreignKey({
      name: "offered_slot_org_conversation_fk",
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [conversation.organizationId, conversation.id],
    }).onDelete("cascade"),
  ]
);

/**
 * Credenciales del conector Zoom (app Server-to-Server del propio negocio).
 * Tabla explícita como las de WhatsApp e Instagram: unas credenciales tienen
 * forma fija y conocida, y así conservan tipado e índices. El secreto se cifra
 * con los mismos helpers; un segundo mecanismo sería otro que auditar.
 */
export const zoomCredentials = pgTable(
  "zoom_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    clientId: text("client_id").notNull(),
    secretCipher: text("secret_cipher").notNull(),
    secretIv: text("secret_iv").notNull(),
    secretTag: text("secret_tag").notNull(),
    /**
     * PR 1 Fase 3 — con qué versión de ENCRYPTION_KEY está cifrado lo de esta
     * fila (`src/server/credentials/`). La rotación la sube al arrancar.
     */
    keyVersion: integer("key_version").notNull().default(1),
    /** `error` SE ESCRIBE cuando el proveedor rechaza la autenticación. */
    status: text("status", { enum: ["connected", "error"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("zoom_credentials_org_uq").on(t.organizationId)]
);

/**
 * Credenciales del conector Google (Calendar + Meet), de la app de Google
 * Cloud del propio negocio. DOS secretos cifrados: el client secret y el
 * refresh token pegado una sola vez.
 */
export const googleCredentials = pgTable(
  "google_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    clientSecretCipher: text("client_secret_cipher").notNull(),
    clientSecretIv: text("client_secret_iv").notNull(),
    clientSecretTag: text("client_secret_tag").notNull(),
    refreshTokenCipher: text("refresh_token_cipher").notNull(),
    refreshTokenIv: text("refresh_token_iv").notNull(),
    refreshTokenTag: text("refresh_token_tag").notNull(),
    /**
     * PR 1 Fase 3 — con qué versión de ENCRYPTION_KEY está cifrado lo de esta
     * fila (`src/server/credentials/`). La rotación la sube al arrancar.
     */
    keyVersion: integer("key_version").notNull().default(1),
    calendarId: text("calendar_id").notNull().default("primary"),
    status: text("status", { enum: ["connected", "error"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("google_credentials_org_uq").on(t.organizationId)]
);

export const agentTestCase = pgTable(
  "agent_test_case",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    runId: text("run_id")
      .notNull(),
    persona: text("persona").notNull(),
    conversationId: text("conversation_id"),
    transcript: jsonb("transcript"),
    veredicto: text("veredicto", { enum: ["verde", "amarillo", "rojo"] }),
    hallazgos: jsonb("hallazgos"),
    status: text("status", {
      enum: ["pending", "running", "done", "judge_failed"],
    })
      .notNull()
      .default("pending"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("test_case_run_idx").on(t.runId),
    // Fase 1 (H20): los casos de una corrida del Laboratorio
    // (lab/runs/[id]: scoped(org, run_id) order by created_at).
    index("test_case_org_run_idx").on(t.organizationId, t.runId),
    // Fase 1 (H6): de la MISMA organización
    foreignKey({
      name: "agent_test_case_org_run_fk",
      columns: [t.organizationId, t.runId],
      foreignColumns: [agentTestRun.organizationId, agentTestRun.id],
    }).onDelete("cascade"),
    // Fase 1 (H6). En la BD es ON DELETE SET NULL (conversation_id) (0025)
    foreignKey({
      name: "agent_test_case_org_conversation_fk",
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [conversation.organizationId, conversation.id],
    }).onDelete("set null"),
  ]
);

/* ============================================================
 * 016 — Atribución de anuncios y Conversions API
 * (detrás de la bandera ATRIBUCION)
 * ============================================================ */

/**
 * De qué anuncio vino una conversación. El primer referral gana: el UNIQUE de
 * abajo es lo que vuelve idempotente la captura ante los reintentos de Meta,
 * en vez de un "consulta y luego inserta" que dos webhooks simultáneos
 * ganarían los dos.
 */
export const adAttribution = pgTable(
  "ad_attribution",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull(),
    conversationId: text("conversation_id")
      .notNull(),
    /**
     * El identificador del clic en el anuncio. Es la llave de TODO: sin él no
     * hay nada que reportarle a Meta. Nullable porque hay referrals sin clid,
     * y porque sin la bandera ATRIBUCION no se guarda (018): el origen del
     * anuncio se ve siempre, el identificador de clic solo si se atribuye.
     */
    ctwaClid: text("ctwa_clid"),
    sourceId: text("source_id"),
    sourceType: text("source_type"),
    sourceUrl: text("source_url"),
    headline: text("headline"),
    body: text("body"),
    mediaType: text("media_type"),
    /**
     * 018 — La imagen del creativo, copiada del CDN de Meta (su URL caduca en
     * días). Compartida por todas las conversaciones del mismo `source_id`: se
     * descarga una vez por anuncio. Borrar el adjunto deja la fila sin imagen,
     * no apuntando a nada.
     */
    imageAssetId: text("image_asset_id"),
    /**
     * El referral recortado a sus claves conocidas (018: con cotas de tamaño,
     * y sin `ctwa_clid` si la bandera estaba apagada). Es la póliza contra
     * "Meta agregó un campo", y de aquí se vuelve a leer la URL de la imagen
     * cuando hay que reparar la copia.
     */
    raw: jsonb("raw").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("ad_attribution_org_conversation_uq").on(
      t.organizationId,
      t.conversationId
    ),
    index("ad_attribution_org_contact_idx").on(t.organizationId, t.contactId),
    // 018 — la imagen ya guardada de un anuncio, y a qué filas asignarla.
    index("ad_attribution_org_source_idx").on(t.organizationId, t.sourceId),
    // Fase 1 (H6): el contacto es de la MISMA organización
    foreignKey({
      name: "ad_attribution_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("cascade"),
    // Fase 1 (H6): la conversación es de la MISMA organización
    foreignKey({
      name: "ad_attribution_org_conversation_fk",
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [conversation.organizationId, conversation.id],
    }).onDelete("cascade"),
    // Fase 1 (H6). En la BD es ON DELETE SET NULL (image_asset_id) (0024)
    foreignKey({
      name: "ad_attribution_org_image_asset_fk",
      columns: [t.organizationId, t.imageAssetId],
      foreignColumns: [mediaAsset.organizationId, mediaAsset.id],
    }).onDelete("set null"),
    unique("ad_attribution_org_id_uq").on(t.organizationId, t.id),
  ]
);

/**
 * Cada intento de reportarle un desenlace a Meta. Las filas `skipped` no son
 * basura: son la respuesta a "¿por qué este lead no aparece en Meta?", que sin
 * ellas se contesta adivinando.
 */
export const conversionEvent = pgTable(
  "conversion_event",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull(),
    attributionId: text("attribution_id"),
    /** Nombre del catálogo de Meta tal cual (`QualifiedLead`, `Purchase`). */
    eventName: text("event_name").notNull(),
    status: text("status", { enum: ["pending", "sent", "failed", "skipped"] })
      .notNull()
      .default("pending"),
    /** Motivo legible: por qué se omitió, o qué contestó Meta. */
    error: text("error"),
    /**
     * Acuse del envío. Es la única referencia que Meta pide para rastrear un
     * evento de su lado; sin persistirla, un `sent` no se puede reclamar.
     */
    fbTraceId: text("fb_trace_id"),
    sentAt: timestamp("sent_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // El dedup ES este índice: la fila se inserta ANTES de hablar con Meta y
    // con ON CONFLICT DO NOTHING. Dos movimientos simultáneos del mismo lead
    // no pueden mandar dos compras.
    uniqueIndex("conversion_event_org_conv_name_uq").on(
      t.organizationId,
      t.conversationId,
      t.eventName
    ),
    index("conversion_event_org_created_idx").on(
      t.organizationId,
      t.createdAt
    ),
    // Fase 1 (H6): de la MISMA organización
    foreignKey({
      name: "conversion_event_org_conversation_fk",
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [conversation.organizationId, conversation.id],
    }).onDelete("cascade"),
    // Fase 1 (H6). En la BD es ON DELETE SET NULL (attribution_id) (0025)
    foreignKey({
      name: "conversion_event_org_attribution_fk",
      columns: [t.organizationId, t.attributionId],
      foreignColumns: [adAttribution.organizationId, adAttribution.id],
    }).onDelete("set null"),
  ]
);

/** Conexión del negocio con su dataset de Meta (token cifrado en reposo). */
export const capiSettings = pgTable(
  "capi_settings",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    datasetId: text("dataset_id").notNull(),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    /**
     * PR 1 Fase 3 — con qué versión de ENCRYPTION_KEY está cifrado lo de esta
     * fila (`src/server/credentials/`). La rotación la sube al arrancar.
     */
    keyVersion: integer("key_version").notNull().default(1),
    /**
     * Qué etapa significa "lead calificado" PARA ESTE NEGOCIO. Las etapas
     * sembradas de Vocero no incluyen ninguna con ese nombre y cada quien
     * renombra las suyas, así que se elige en vez de adivinarse. NULL = ese
     * evento no se emite. `set null` a propósito: borrar la etapa apaga el
     * evento, no rompe la configuración.
     */
    qualifiedStageId: text("qualified_stage_id"),
    status: text("status", { enum: ["connected", "error"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("capi_settings_org_uq").on(t.organizationId),
    // Fase 1 (H6). En la BD es ON DELETE SET NULL (qualified_stage_id) (0025)
    foreignKey({
      name: "capi_settings_org_qualified_stage_fk",
      columns: [t.organizationId, t.qualifiedStageId],
      foreignColumns: [pipelineStage.organizationId, pipelineStage.id],
    }).onDelete("set null"),
  ]
);

/* ============================================================
 * 021 — Campañas: envío masivo de una plantilla aprobada
 * ============================================================ */

/**
 * Una campaña = UNA plantilla aprobada enviada a un público (siempre
 * `opt_in`). `audience` y `variables` guardan lo que se eligió, para poder
 * reconstruir exactamente qué se mandó aunque después cambien las etiquetas.
 */
export const campaign = pgTable(
  "campaign",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    // restrict: una plantilla con campañas no se borra en silencio y deja un
    // registro de auditoría que ya no dice qué se mandó.
    templateId: text("template_id")
      .notNull(),
    name: text("name").notNull(),
    /**
     * Valor de {{1}}, {{2}}…: un texto fijo para todos, o el nombre de cada
     * destinatario (ver `CampaignVariable` en lib/campaigns.ts).
     */
    variables: jsonb("variables")
      .$type<({ kind: "fixed"; value: string } | { kind: "contact_name" } | { kind: "column"; column: string })[]>()
      .notNull()
      .default([]),
    /** El filtro de público tal como se eligió (etiquetas, fuente). */
    audience: jsonb("audience").$type<Record<string, unknown>>().notNull().default({}),
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    /**
     * Campañas v2 (PR 2): `scheduled` (espera su hora), `paused` (a mano o
     * por la pausa de seguridad) y `cancelled`. Texto sin CHECK en la BD: el
     * código anterior solo reanuda `sending`, así que revertir deja quietas
     * las pausadas y programadas (sin envíos fantasma).
     */
    status: text("status", {
      enum: ["draft", "scheduled", "sending", "paused", "completed", "cancelled", "failed"],
    })
      .notNull()
      .default("draft"),
    total: integer("total").notNull().default(0),
    /** Por qué se detuvo, si `failed` (p. ej. token vencido). */
    error: text("error"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    startedAt: timestamp("started_at"),
    finishedAt: timestamp("finished_at"),
    /** Campañas v2: hora de envío programada (UTC; se elige en la zona de la organización). */
    scheduledAt: timestamp("scheduled_at"),
    /** El número que envía (la cola es POR NÚMERO). Se fija al lanzar. */
    phoneNumberId: text("phone_number_id"),
    /** Por qué está en pausa (a mano o automática), en español. */
    pauseReason: text("pause_reason"),
    /** true = la pausó la pausa de seguridad, no una persona. */
    autoPaused: boolean("auto_paused").notNull().default(false),
    /** Pausa automática por uso del límite: cuándo se vuelve a intentar sola. */
    resumeAt: timestamp("resume_at"),
    /** Costo ESTIMADO al lanzar (destinatarios × tarifa de la categoría). NULL = sin tarifa capturada. */
    estimatedCost: numeric("estimated_cost", { precision: 14, scale: 4, mode: "number" }),
    costCurrency: text("cost_currency"),
    /** Excluidos al lanzar, por motivo: { noConsent, optOut, invalid, duplicate, archived }. */
    excluded: jsonb("excluded").$type<Record<string, number>>(),
    /** Última prueba enviada a un número propio (no cuenta en la campaña). */
    testSentAt: timestamp("test_sent_at"),
  },
  (t) => [
    index("campaign_org_created_idx").on(t.organizationId, t.createdAt),
    index("campaign_status_idx").on(t.status),
    unique("campaign_org_id_uq").on(t.organizationId, t.id),
    // Fase 1 (H6): la plantilla es de la MISMA organización
    foreignKey({
      name: "campaign_org_template_fk",
      columns: [t.organizationId, t.templateId],
      foreignColumns: [template.organizationId, template.id],
    }).onDelete("restrict"),
  ]
);

/**
 * El log de auditoría de la campaña: a quién, cuándo y con qué resultado.
 * El teléfono y el nombre se copian al crear la fila para que el registro
 * sobreviva al borrado del contacto.
 */
export const campaignRecipient = pgTable(
  "campaign_recipient",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    campaignId: text("campaign_id")
      .notNull(),
    contactId: text("contact_id"),
    contactName: text("contact_name").notNull(),
    phone: text("phone"),
    /**
     * Campañas v2 (PR 2): `sending` = reclamado por un despachador (con
     * `claimed_at`/`claimed_by`); `skipped` = no se le envió por una regla
     * (se dio de baja, se archivó) — no cuenta como fallo del número.
     */
    status: text("status", { enum: ["pending", "sending", "sent", "failed", "skipped"] })
      .notNull()
      .default("pending"),
    /** `message.id` del CRM (no el wamid): enlaza con el chat. */
    messageId: text("message_id"),
    errorMessage: text("error_message"),
    sentAt: timestamp("sent_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    /** Cuándo lo reclamó un despachador. Un reclamo vencido se recupera. */
    claimedAt: timestamp("claimed_at"),
    /** Qué proceso lo reclamó (id aleatorio por contenedor). */
    claimedBy: text("claimed_by"),
    /** Intentos ante errores transitorios (límite de ritmo, Meta caído). */
    attempts: integer("attempts").notNull().default(0),
    /** No antes de esta hora (espera creciente tras un error transitorio). */
    nextAttemptAt: timestamp("next_attempt_at"),
    /** Los valores de {{1}}…{{n}} ya resueltos para este destinatario. */
    variables: jsonb("variables").$type<string[]>(),
    /** Código de error de Meta del último intento, si lo hubo. */
    errorCode: integer("error_code"),
  },
  (t) => [
    // Idempotencia: reanudar tras un reinicio nunca manda dos veces a nadie.
    uniqueIndex("campaign_recipient_campaign_contact_uq").on(
      t.campaignId,
      t.contactId
    ),
    index("campaign_recipient_campaign_status_idx").on(t.campaignId, t.status),
    // Fase 1 (H20): avance de una campaña (conteo por estado) y los
    // pendientes que reanuda el ejecutor, dentro de su organización.
    index("campaign_recipient_org_campaign_status_idx").on(t.organizationId, t.campaignId, t.status),
    // Fase 1 (H6): la campaña es de la MISMA organización
    foreignKey({
      name: "campaign_recipient_org_campaign_fk",
      columns: [t.organizationId, t.campaignId],
      foreignColumns: [campaign.organizationId, campaign.id],
    }).onDelete("cascade"),
    index("campaign_recipient_org_message_idx").on(t.organizationId, t.messageId),
    // 038 (PR 6): «¿recibió marketing hace menos de N días?», por contacto.
    index("campaign_recipient_org_contact_sent_idx").on(t.organizationId, t.contactId, t.sentAt),
    // Campañas v2 (PR 1): el mensaje es de la MISMA organización. El estado
    // de entrega se deriva de él (no se duplica). En la BD es
    // ON DELETE SET NULL (message_id) (0031).
    foreignKey({
      name: "campaign_recipient_org_message_fk",
      columns: [t.organizationId, t.messageId],
      foreignColumns: [message.organizationId, message.id],
    }).onDelete("set null"),
    // Fase 1 (H6). En la BD es ON DELETE SET NULL (contact_id) (0024)
    foreignKey({
      name: "campaign_recipient_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("set null"),
  ]
);

/**
 * 022 — Bitácora de actividad del contacto: lo que NO registran
 * `lead_stage_event` ni `contact_assignment_event`. Append-only, mismo
 * contrato que ellas. Con esas dos arma la línea de tiempo del chat
 * (`src/server/activity/timeline.ts`); la única puerta que escribe aquí es
 * `src/server/activity/log.ts`.
 */
export const contactActivityEvent = pgTable(
  "contact_activity_event",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull(),
    kind: text("kind", {
      enum: [
        "note_added",
        "ai_paused",
        "ai_resumed",
        "ai_handoff",
        "consent_changed",
        "tag_added",
        "tag_removed",
        // 031 (PR B): cambió el agente que atiende (detail: from/to + nombres)
        "agent_changed",
        // 038 (PR 6): Meta avisó 131050 (detail.action = "set") o una persona
        // quitó esa marca (detail.action = "cleared").
        "marketing_opt_out",
      ],
    }).notNull(),
    /** Quién; NULL = no fue una persona (agente, cerebro externo, sistema). */
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    source: text("source", { enum: ["usuario", "bot", "api", "sistema"] })
      .notNull()
      .default("usuario"),
    /** Lo propio de cada tipo: texto de la nota, motivo, etiqueta… */
    detail: jsonb("detail").$type<Record<string, string | null>>(),
    occurredAt: timestamp("occurred_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("cace_contact_occurred_idx").on(t.contactId, t.occurredAt),
    index("cace_org_occurred_idx").on(t.organizationId, t.occurredAt),
    // Fase 1 (H6): de la MISMA organización
    foreignKey({
      name: "contact_activity_event_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("cascade"),
  ]
);

/**
 * 022 — Preferencias de interfaz POR USUARIO (siguen entre dispositivos, a
 * diferencia del tema, que es por dispositivo). NULL = el default del rol.
 */
export const userPreference = pgTable(
  "user_preference",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    navCollapsed: boolean("nav_collapsed"),
    /** 022 — "expanded" | "collapsed" | "hidden" (ver `NAV_MODES`). Aditiva:
     *  `nav_collapsed` se conserva y se escribe en paralelo. */
    navMode: text("nav_mode"),
    /** 038 (PR 1) — Cuándo aceptó el aviso de consumo del asistente interno (NULL = aún no). */
    assistantNoticeAcceptedAt: timestamp("assistant_notice_accepted_at"),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId] })]
);

/* ============================================================
 * 025 — Chat de equipo (comunicación INTERNA entre usuarios de la misma
 * organización; los clientes no participan y nada de esto sale a Meta).
 *
 * Tablas propias y no `sales_team`: un canal necesita membresía explícita y
 * muchos-a-muchos (una persona en varios canales), y `sales_team` es "un
 * miembro, un equipo" sin código ni interfaz.
 * ============================================================ */

/**
 * 025 — Un hilo del chat de equipo: directo 1 a 1, grupo (creado desde
 * Ajustes) o el canal de avisos (uno por organización, todos participan de
 * forma implícita: no lleva filas en `team_chat_member`).
 */
export const teamChatThread = pgTable(
  "team_chat_thread",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["direct", "group", "announcements"] }).notNull(),
    /** Nombre del grupo o del canal; NULL en los directos. */
    name: text("name"),
    /** Directos: los dos userId ordenados y unidos por "|" (un directo por par). */
    directKey: text("direct_key"),
    createdByUserId: text("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    lastMessageAt: timestamp("last_message_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("team_chat_thread_org_last_idx").on(t.organizationId, t.lastMessageAt),
    uniqueIndex("team_chat_thread_direct_uq").on(t.organizationId, t.directKey),
    uniqueIndex("team_chat_thread_announcements_uq")
      .on(t.organizationId)
      .where(sql`${t.kind} = 'announcements'`),
    unique("team_chat_thread_org_id_uq").on(t.organizationId, t.id),
  ]
);

/** 025 — Quién participa en un directo o un grupo. */
export const teamChatMember = pgTable(
  "team_chat_member",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    threadId: text("thread_id")
      .notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    addedByUserId: text("added_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.threadId, t.userId] }),
    index("team_chat_member_org_user_idx").on(t.organizationId, t.userId),
    // Fase 1 (H6): de la MISMA organización
    foreignKey({
      name: "team_chat_member_org_thread_fk",
      columns: [t.organizationId, t.threadId],
      foreignColumns: [teamChatThread.organizationId, teamChatThread.id],
    }).onDelete("cascade"),
  ]
);

/**
 * 025 — Un adjunto del chat de equipo, en `MEDIA_DIR/team-chat/` (sin S3).
 * Aparte de `media_asset` a propósito: su visibilidad es por membresía del
 * hilo, no por el chat de un cliente (`scopedMediaAssets`).
 */
export const teamChatAttachment = pgTable(
  "team_chat_attachment",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    threadId: text("thread_id")
      .notNull(),
    uploadedByUserId: text("uploaded_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    mimeType: text("mime_type").notNull(),
    fileName: text("file_name").notNull(),
    fileSize: integer("file_size").notNull(),
    /** Ruta relativa dentro de MEDIA_DIR. */
    storagePath: text("storage_path").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("team_chat_attachment_thread_idx").on(t.threadId),
    // Fase 1 (H20): los adjuntos de un hilo del chat de equipo.
    index("team_chat_attachment_org_thread_idx").on(t.organizationId, t.threadId),
    unique("team_chat_attachment_org_id_uq").on(t.organizationId, t.id),
    // Fase 1 (H6): de la MISMA organización
    foreignKey({
      name: "team_chat_attachment_org_thread_fk",
      columns: [t.organizationId, t.threadId],
      foreignColumns: [teamChatThread.organizationId, teamChatThread.id],
    }).onDelete("cascade"),
  ]
);

/**
 * 025 — Un mensaje del chat de equipo. Borrado SUAVE (`deleted_at`): el hilo
 * conserva el hueco ("mensaje eliminado") y el texto se vacía.
 */
export const teamChatMessage = pgTable(
  "team_chat_message",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    threadId: text("thread_id")
      .notNull(),
    authorUserId: text("author_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    body: text("body").notNull().default(""),
    attachmentId: text("attachment_id"),
    /** Menciones (PR 2: chats de cliente). Solo ids: el nombre se resuelve al leer. */
    mentions: jsonb("mentions").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    editedAt: timestamp("edited_at"),
    deletedAt: timestamp("deleted_at"),
  },
  (t) => [
    index("team_chat_message_thread_created_idx").on(t.threadId, t.createdAt),
    // Fase 1 (H20): paginar un hilo por fecha dentro de la organización
    // (team-chat/messages.ts: scoped(org, thread_id) order by created_at).
    index("team_chat_message_org_thread_created_idx").on(t.organizationId, t.threadId, t.createdAt),
    unique("team_chat_message_org_id_uq").on(t.organizationId, t.id),
    // Fase 1 (H6): de la MISMA organización
    foreignKey({
      name: "team_chat_message_org_thread_fk",
      columns: [t.organizationId, t.threadId],
      foreignColumns: [teamChatThread.organizationId, teamChatThread.id],
    }).onDelete("cascade"),
    // Fase 1 (H6). En la BD es ON DELETE SET NULL (attachment_id) (0025)
    foreignKey({
      name: "team_chat_message_org_attachment_fk",
      columns: [t.organizationId, t.attachmentId],
      foreignColumns: [teamChatAttachment.organizationId, teamChatAttachment.id],
    }).onDelete("set null"),
  ]
);

/** 025 — Reacciones con emoji: una fila por (mensaje, persona, emoji). */
export const teamChatReaction = pgTable(
  "team_chat_reaction",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    messageId: text("message_id")
      .notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.userId, t.emoji] }),
    // Fase 1 (H20): las reacciones de los mensajes de una página
    // (scoped(org, message_id in …)).
    index("team_chat_reaction_org_message_idx").on(t.organizationId, t.messageId),
    // Fase 1 (H6): de la MISMA organización
    foreignKey({
      name: "team_chat_reaction_org_message_fk",
      columns: [t.organizationId, t.messageId],
      foreignColumns: [teamChatMessage.organizationId, teamChatMessage.id],
    }).onDelete("cascade"),
  ]
);

/**
 * 025 — Hasta dónde leyó cada persona cada hilo: los "no leídos" son los
 * mensajes de OTROS posteriores a `last_read_at`. Sin fila = nada leído.
 */
export const teamChatReadState = pgTable(
  "team_chat_read_state",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    threadId: text("thread_id")
      .notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    lastReadAt: timestamp("last_read_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.threadId, t.userId] }),
    index("team_chat_read_state_org_user_idx").on(t.organizationId, t.userId),
    // Fase 1 (H6): de la MISMA organización
    foreignKey({
      name: "team_chat_read_state_org_thread_fk",
      columns: [t.organizationId, t.threadId],
      foreignColumns: [teamChatThread.organizationId, teamChatThread.id],
    }).onDelete("cascade"),
  ]
);

/**
 * 025 — Ajustes del chat de equipo por organización. Sin fila = los defaults
 * (supervisión del Propietario ENCENDIDA, aviso apagado, grupos solo el
 * Propietario).
 */
export const teamChatSettings = pgTable("team_chat_settings", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  /** El Propietario ve directos y grupos ajenos (solo lectura). */
  ownerOversight: boolean("owner_oversight").notNull().default(true),
  /** Los demás ven "El Propietario puede supervisar…" (solo si la supervisión está activa). */
  showOversightNotice: boolean("show_oversight_notice").notNull().default(false),
  /** Delegación de `team_chat.create_groups` al Coordinador (ver permissions.ts). */
  coordinatorsCanCreateGroups: boolean("coordinators_can_create_groups").notNull().default(false),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * Fase 1 multitenant (H2) — Llaves del cerebro externo (`/api/bot/*`), UNA
 * organización por llave: la llave dice sobre qué negocio opera el cerebro.
 *
 * Solo se guarda el SHA-256 de la llave (32 bytes aleatorios: no hace falta
 * un hash lento) y un prefijo para reconocerla. Sin fila activa, la
 * superficie responde 401 para esa organización. Las crea el operador de la
 * plataforma (`scripts/bot-key.mjs`), no una pantalla: hoy el cerebro
 * externo es solo de la organización de la plataforma.
 *
 * `source = 'env'` es la `BOT_API_KEY` de la variable de entorno, que el
 * arranque liga a `PLATFORM_ORG_ID` (y revoca si la variable cambia).
 */
export const botApiKey = pgTable(
  "bot_api_key",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Los primeros caracteres de la llave, para reconocerla en un listado. */
    keyPrefix: text("key_prefix").notNull(),
    /** SHA-256 (hex) de la llave completa. */
    keyHash: text("key_hash").notNull(),
    source: text("source", { enum: ["script", "env"] }).notNull().default("script"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at"),
    revokedAt: timestamp("revoked_at"),
  },
  (t) => [
    uniqueIndex("bot_api_key_hash_uq").on(t.keyHash),
    index("bot_api_key_org_idx").on(t.organizationId),
  ]
);

/**
 * PR 1 Fase 3 — Eventos de webhook FIRMADOS por Meta que no se pudieron
 * enrutar: número, WABA o página que ninguna organización tiene conectada.
 * Antes se descartaban; ahora se guardan 7 días para diagnóstico.
 *
 * Tabla de PLATAFORMA (sin organización: justo no se sabe cuál es). La
 * escribe y la limpia solo el pool de sistema (`src/server/webhooks/unrouted.ts`).
 * El evento puede traer mensajes de clientes: va CIFRADO, nunca al log, y no
 * hay pantalla que lo muestre. Sin reprocesamiento automático.
 */
export const webhookUnrouted = pgTable(
  "webhook_unrouted",
  {
    id: text("id").primaryKey(),
    receivedAt: timestamp("received_at").notNull().defaultNow(),
    /** whatsapp | instagram | messenger */
    source: text("source").notNull(),
    /** Qué se buscó y no apareció: phone_number_id, waba_id, page_id… */
    routeKind: text("route_kind").notNull(),
    routeKey: text("route_key").notNull(),
    /** Campo del webhook (messages, message_template_status_update…). */
    field: text("field"),
    /** Por qué no se enrutó (`unknown_route`; en el PR 2, `org_suspended`). */
    reason: text("reason").notNull().default("unknown_route"),
    /** SHA-256 del contenido: el mismo evento reintentado por Meta no se duplica. */
    payloadHash: text("payload_hash").notNull(),
    payloadCipher: text("payload_cipher").notNull(),
    payloadIv: text("payload_iv").notNull(),
    payloadTag: text("payload_tag").notNull(),
    keyVersion: integer("key_version").notNull().default(1),
  },
  (t) => [
    uniqueIndex("webhook_unrouted_hash_uq").on(t.payloadHash),
    index("webhook_unrouted_received_idx").on(t.receivedAt),
    index("webhook_unrouted_route_idx").on(t.routeKind, t.routeKey),
  ]
);

/**
 * Auditoría DF-03 — Bandeja de entrada DURABLE de los webhooks.
 *
 * Cada evento firmado de Meta (y cada aviso de mensajes del dispositivo
 * vinculado) se guarda aquí ANTES de responder «recibido»: si el proceso o la
 * base fallan después, el trabajador de fondo lo reintenta
 * (`src/server/webhooks/inbox.ts`). Al procesarse bien, la fila se borra.
 *
 * Tabla de PLATAFORMA (al recibir todavía no se sabe la organización): solo
 * el pool de sistema. Trae mensajes de clientes: va CIFRADA y nunca al log.
 */
export const webhookInbox = pgTable(
  "webhook_inbox",
  {
    id: text("id").primaryKey(),
    receivedAt: timestamp("received_at").notNull().defaultNow(),
    /** whatsapp (Meta) | direct (dispositivo vinculado) */
    source: text("source").notNull(),
    /** Huella con llave: el mismo evento reintentado no se guarda dos veces. */
    payloadHash: text("payload_hash").notNull(),
    payloadCipher: text("payload_cipher").notNull(),
    payloadIv: text("payload_iv").notNull(),
    payloadTag: text("payload_tag").notNull(),
    keyVersion: integer("key_version").notNull().default(1),
    /** pending (por procesar o reintentar) | failed (se agotaron los intentos) */
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at").notNull().defaultNow(),
    /** Quién lo procesa lo aparta hasta esta hora (si se cae, otro lo retoma). */
    lockedUntil: timestamp("locked_until"),
    /** Último error, SIN contenido del mensaje. */
    lastError: text("last_error"),
  },
  (t) => [
    uniqueIndex("webhook_inbox_hash_uq").on(t.payloadHash),
    index("webhook_inbox_due_idx").on(t.status, t.nextAttemptAt),
  ]
);

/**
 * PR 1 Fase 3 — Tope mensual de IA de UNA organización (la llave de
 * OpenRouter es de la plataforma y la comparten todas). Sin fila, o con
 * NULL, vale el default del entorno (`AI_DEFAULT_MONTHLY_TURNS` /
 * `AI_DEFAULT_MONTHLY_TOKENS`); sin default, no hay tope.
 */
export const aiQuota = pgTable("ai_quota", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  monthlyTurnLimit: integer("monthly_turn_limit"),
  monthlyTokenLimit: integer("monthly_token_limit"),
  /**
   * 038 (PR 1) — Tope PROPIO del asistente interno (tokens al mes). Cuenta
   * además en el total. NULL = el de `AI_DEFAULT_MONTHLY_ASSISTANT_TOKENS`;
   * sin ninguno, el asistente no responde (nunca corre sin tope).
   */
  assistantMonthlyTokenLimit: integer("assistant_monthly_token_limit"),
  /**
   * 0070 — Tope mensual de IA en DÓLARES (costo estimado con el precio del
   * modelo de cada llamada, `ai_usage.est_cost_usd`). NULL = el de su plan
   * (`platform_ai_defaults`); sin ninguno, no hay tope en dólares.
   */
  monthlyUsdLimit: numeric("monthly_usd_limit", { precision: 12, scale: 4 }),
  /**
   * 0070 — Modelo y esfuerzo PROPIOS de esta organización por función
   * (agentes, creador, asistente). NULL = el de su plan o el de la instancia.
   * Los elige solo el administrador de plataforma.
   */
  agentModel: text("agent_model"),
  agentEffort: text("agent_effort"),
  creatorModel: text("creator_model"),
  creatorEffort: text("creator_effort"),
  assistantModel: text("assistant_model"),
  /**
   * 0071 — Topes de seguridad por función (en dólares, costo estimado):
   * agentes, creador y asistente. NULL = usa la bolsa de IA. `*_mode`: al
   * llenarse, `block` frena esa función y `warn` solo avisa. `pool_mode` es
   * lo mismo para la bolsa en dólares.
   */
  agentUsdLimit: numeric("agent_usd_limit", { precision: 12, scale: 4 }),
  creatorUsdLimit: numeric("creator_usd_limit", { precision: 12, scale: 4 }),
  assistantUsdLimit: numeric("assistant_usd_limit", { precision: 12, scale: 4 }),
  /** 0072 — Cómo se escribió cada tope por función: unidad y valor tal cual (`pct` = % del total). */
  agentCapUnit: text("agent_cap_unit").notNull().default("usd"),
  agentCapValue: numeric("agent_cap_value", { precision: 14, scale: 4 }),
  creatorCapUnit: text("creator_cap_unit").notNull().default("usd"),
  creatorCapValue: numeric("creator_cap_value", { precision: 14, scale: 4 }),
  assistantCapUnit: text("assistant_cap_unit").notNull().default("usd"),
  assistantCapValue: numeric("assistant_cap_value", { precision: 14, scale: 4 }),
  poolMode: text("pool_mode").notNull().default("block"),
  agentMode: text("agent_mode").notNull().default("block"),
  creatorMode: text("creator_mode").notNull().default("block"),
  assistantMode: text("assistant_mode").notNull().default("block"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  check("ai_quota_fn_usd_chk", sql`(${t.agentUsdLimit} is null or ${t.agentUsdLimit} >= 0) and (${t.creatorUsdLimit} is null or ${t.creatorUsdLimit} >= 0) and (${t.assistantUsdLimit} is null or ${t.assistantUsdLimit} >= 0)`),
  check("ai_quota_cap_units_chk", sql`${t.agentCapUnit} in ('usd', 'mtok', 'pct') and ${t.creatorCapUnit} in ('usd', 'mtok', 'pct') and ${t.assistantCapUnit} in ('usd', 'mtok', 'pct')`),
  check("ai_quota_modes_chk", sql`${t.poolMode} in ('block', 'warn') and ${t.agentMode} in ('block', 'warn') and ${t.creatorMode} in ('block', 'warn') and ${t.assistantMode} in ('block', 'warn')`),
  check("ai_quota_usd_chk", sql`${t.monthlyUsdLimit} is null or ${t.monthlyUsdLimit} >= 0`),
  check("ai_quota_agent_effort_chk", sql`${t.agentEffort} is null or ${t.agentEffort} in ('none', 'low', 'medium', 'high')`),
  check("ai_quota_creator_effort_chk", sql`${t.creatorEffort} is null or ${t.creatorEffort} in ('none', 'low', 'medium', 'high')`),
  check(
    "ai_quota_assistant_tokens_chk",
    sql`${t.assistantMonthlyTokenLimit} is null or ${t.assistantMonthlyTokenLimit} >= 0`
  ),
]);

/**
 * Fase 3, PR 3 — Qué módulos opcionales tiene ESTA organización (antes, las
 * banderas de despliegue CAMPAIGNS, AGENDA, ATRIBUCION y CHANNELS para toda la
 * instancia). Una fila por organización; la escribe solo el administrador de
 * plataforma (`src/server/modules/`). Sin fila, valen las variables de
 * entorno, que ahora son solo el valor por defecto para organizaciones nuevas.
 *
 * `channels`: los canales OPCIONALES encendidos (instagram, messenger).
 * WhatsApp no se apaga: es el canal por el que existe el producto.
 * `campaign_send_rate`: mensajes por segundo de las campañas; nulo = el de
 * `CAMPAIGN_SEND_RATE` (o 10).
 */
export const organizationModule = pgTable(
  "organization_module",
  {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  campaigns: boolean("campaigns").notNull().default(false),
  agenda: boolean("agenda").notNull().default(false),
  atribucion: boolean("atribucion").notNull().default(false),
  channels: text("channels").array().notNull().default(sql`'{}'::text[]`),
  campaignSendRate: integer("campaign_send_rate"),
  /**
   * 030 (PR 4) — Módulos que antes eran de todas las organizaciones. Nacen
   * ENCENDIDOS (DEFAULT true): migrar no le quita nada a nadie. `lab`
   * requiere `agent` (src/lib/modules/registry.ts).
   */
  knowledge: boolean("knowledge").notNull().default(true),
  lab: boolean("lab").notNull().default(true),
  agent: boolean("agent").notNull().default(true),
  teamChat: boolean("team_chat").notNull().default(true),
  results: boolean("results").notNull().default(true),
  /** 030 (PR 4) — ¿Puede el Propietario personalizar el menú por rol? Apagado por defecto. */
  customNav: boolean("custom_nav").notNull().default(false),
  /**
   * 033 — Tareas y Notas (dentro de «Trabajo», junto a Citas). Nace APAGADO
   * (DEFAULT false): a las organizaciones que ya existen no les aparece nada
   * nuevo. Los perfiles de alta Básico y Completo lo encienden.
   */
  trabajo: boolean("trabajo").notNull().default(false),
  /**
   * 038 (PR 1) — Asistente interno (premium): DEFAULT false y sin variable
   * de entorno ni perfil de alta que lo encienda. Solo el administrador de
   * plataforma lo enciende, organización por organización.
   */
  asistente: boolean("asistente").notNull().default(false),
  /**
   * Conexión directa (PR 1, 0055) — complemento OCULTO: DEFAULT false, sin
   * variable de entorno ni plan de alta que lo encienda; no cuenta entre los
   * 13 interruptores ni para el plan. Solo /platform lo enciende. Sin él, la
   * organización no ve ningún rastro (rutas en 404). Ver
   * `src/server/direct-connection/`.
   */
  conexionDirecta: boolean("conexion_directa").notNull().default(false),
  /**
   * Mi número (046, 0057) — complemento OCULTO como la conexión directa (y
   * la requiere): cada persona autorizada vincula su propio WhatsApp. Solo
   * /platform lo enciende y fija `mi_numero_max`, cuántos números puede
   * tener la organización (además del de la empresa).
   */
  miNumero: boolean("mi_numero").notNull().default(false),
  miNumeroMax: integer("mi_numero_max").notNull().default(0),
  /**
   * Conector de IA (047, 0060) — complemento OCULTO: DEFAULT false y solo
   * /platform lo enciende. Con él, el Propietario decide en Ajustes si su
   * equipo puede conectar su propia IA (`ai_connector_settings`).
   */
  conectorIa: boolean("conector_ia").notNull().default(false),
  /**
   * Pagos con Stripe (051, 0084) — complemento OCULTO: DEFAULT false y solo
   * /platform lo enciende. Con él, el negocio conecta su Stripe y cobra con
   * links desde el chat (`src/server/payments/`).
   */
  pagos: boolean("pagos").notNull().default(false),
  /**
   * Formularios web (053, 0087) — complemento OCULTO: DEFAULT false y solo
   * /platform lo enciende. Con él, el negocio crea formularios públicos cuyos
   * envíos entran como contactos y leads (`src/server/forms/`).
   */
  formularios: boolean("formularios").notNull().default(false),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: text("updated_by"),
},
  (t) => [
    check(
      "organization_module_send_rate_chk",
      sql`${t.campaignSendRate} is null or ${t.campaignSendRate} between 1 and 80`
    ),
    check("organization_module_channels_chk", sql`${t.channels} <@ array['instagram', 'messenger']::text[]`),
    // 030 (PR 4): el Laboratorio evalúa al agente; sin agente no existe.
    check("organization_module_lab_requires_agent_chk", sql`not ${t.lab} or ${t.agent}`),
    // 046: «Mi número» vive sobre la conexión directa.
    check("organization_module_mi_numero_chk", sql`not ${t.miNumero} or ${t.conexionDirecta}`),
    check("organization_module_mi_numero_max_chk", sql`${t.miNumeroMax} between 0 and 200`),
  ]
);

/* ============================================================
 * Conexión directa (PR 1, migración 0055) — dispositivo vinculado
 * ============================================================ */

/**
 * Servidores del dispositivo vinculado que registra el administrador de
 * plataforma (pueden ser varios). Tabla de PLATAFORMA: sin organización, sin
 * RLS y solo el pool de sistema (`vocero_app` no tiene permisos, ver
 * SOLO_SISTEMA en scripts/migrate.mjs). La llave maestra va cifrada con
 * ENCRYPTION_KEY y jamás sale del servidor; se lee y escribe solo por
 * `src/server/credentials/direct.ts`.
 */
export const evolutionServer = pgTable(
  "evolution_server",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    baseUrl: text("base_url").notNull(),
    apiKeyCipher: text("api_key_cipher").notNull(),
    apiKeyIv: text("api_key_iv").notNull(),
    apiKeyTag: text("api_key_tag").notNull(),
    /** Últimos 4 de la llave, para reconocerla en pantalla sin descifrar. */
    apiKeyLast4: text("api_key_last4").notNull(),
    keyVersion: integer("key_version").notNull().default(1),
    /** Cuántas empresas caben (decisión del 21 oct: 25 hasta medirlo). */
    maxInstances: integer("max_instances").notNull().default(25),
    /** `active` recibe empresas nuevas; `full` y `disabled`, no. */
    status: text("status", { enum: ["active", "full", "disabled"] }).notNull().default("active"),
    notes: text("notes"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("evolution_server_base_url_uq").on(t.baseUrl),
    check("evolution_server_status_chk", sql`${t.status} in ('active', 'full', 'disabled')`),
    check("evolution_server_capacity_chk", sql`${t.maxInstances} between 1 and 1000`),
    check("evolution_server_name_chk", sql`char_length(${t.name}) between 1 and 80`),
  ]
);

/**
 * Una conexión directa: en qué servidor vive su instancia, su llave
 * (cifrada), su estado y su número. La de la EMPRESA (`direct_number_id`
 * NULL) es una por organización; desde 046 cada «Mi número» tiene la suya.
 * Todo el código de antes lee SOLO la de la empresa
 * (`src/server/credentials/direct.ts`).
 */
export const directConnection = pgTable(
  "direct_connection",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** RESTRICT: un servidor con empresas no se puede borrar (se mueve antes). */
    serverId: text("server_id")
      .notNull()
      .references(() => evolutionServer.id, { onDelete: "restrict" }),
    instanceName: text("instance_name").notNull(),
    instanceKeyCipher: text("instance_key_cipher"),
    instanceKeyIv: text("instance_key_iv"),
    instanceKeyTag: text("instance_key_tag"),
    keyVersion: integer("key_version").notNull().default(1),
    /**
     * SHA-256 del token secreto que va en la URL del webhook de esta
     * organización (como el de Meta). Solo el hash: el token no se guarda.
     */
    webhookTokenHash: text("webhook_token_hash"),
    status: text("status", { enum: ["pending", "connecting", "connected", "disconnected"] })
      .notNull()
      .default("pending"),
    phoneNumber: text("phone_number"),
    connectedAt: timestamp("connected_at"),
    lastSeenAt: timestamp("last_seen_at"),
    lastCheckAt: timestamp("last_check_at"),
    /** Desconexiones del día (freno de emergencia: 2 en un día pausan 24 h). */
    disconnectCount: integer("disconnect_count").notNull().default(0),
    disconnectWindowStart: timestamp("disconnect_window_start"),
    /** Freno de emergencia: hasta cuándo está en pausa la conexión directa. */
    pausedUntil: timestamp("paused_until"),
    pauseReason: text("pause_reason", { enum: ["ban", "disconnects", "manual"] }),
    /**
     * Mi número (046, 0057) — de qué número es esta instancia. NULL = la
     * conexión de la EMPRESA (la de siempre, una por organización); con
     * valor, la de una persona (una por número).
     */
    directNumberId: text("direct_number_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 046: una de la empresa por organización (antes `direct_connection_org_uq`)
    // y una por cada «Mi número».
    uniqueIndex("direct_connection_org_company_uq").on(t.organizationId).where(sql`${t.directNumberId} is null`),
    uniqueIndex("direct_connection_number_uq").on(t.directNumberId).where(sql`${t.directNumberId} is not null`),
    unique("direct_connection_org_id_uq").on(t.organizationId, t.id),
    foreignKey({
      name: "direct_connection_org_direct_number_fk",
      columns: [t.organizationId, t.directNumberId],
      foreignColumns: [directNumber.organizationId, directNumber.id],
    }).onDelete("cascade"),
    uniqueIndex("direct_connection_server_instance_uq").on(t.serverId, t.instanceName),
    uniqueIndex("direct_connection_webhook_uq").on(t.webhookTokenHash),
    check(
      "direct_connection_status_chk",
      sql`${t.status} in ('pending', 'connecting', 'connected', 'disconnected')`
    ),
    check(
      "direct_connection_pause_chk",
      sql`${t.pauseReason} is null or ${t.pauseReason} in ('ban', 'disconnects', 'manual')`
    ),
    check(
      "direct_connection_key_chk",
      sql`(${t.instanceKeyCipher} is null) = (${t.instanceKeyIv} is null) and (${t.instanceKeyIv} is null) = (${t.instanceKeyTag} is null)`
    ),
  ]
);

/**
 * La «Configuración avanzada» de la conexión directa de una organización.
 * Sin fila, valen los valores por defecto de `DEFAULT_DIRECT_SETTINGS`
 * (src/lib/direct-connection.ts), que son los mismos que los DEFAULT de aquí.
 */
export const directConnectionSettings = pgTable(
  "direct_connection_settings",
  {
    organizationId: text("organization_id")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Modo de un chat sin modo propio. */
    defaultMode: text("default_mode", { enum: ["meta", "directa", "mixta"] }).notNull().default("meta"),
    /** Límites de envío: activos por defecto; el Propietario los cambia o apaga. */
    limitsEnabled: boolean("limits_enabled").notNull().default(true),
    minIntervalSeconds: integer("min_interval_seconds").notNull().default(8),
    perChatPerMinute: integer("per_chat_per_minute").notNull().default(5),
    perHour: integer("per_hour").notNull().default(60),
    /** «Usar Meta mientras la ventana de 24 h esté abierta». */
    preferMetaInWindow: boolean("prefer_meta_in_window").notNull().default(true),
    /** Regreso automático a Oficial cuando el contacto vuelve a escribir. */
    autoReturnToMeta: boolean("auto_return_to_meta").notNull().default(true),
    /** A qué modo pasa «Continuar por conexión directa» con la ventana cerrada. */
    closedWindowMode: text("closed_window_mode", { enum: ["directa", "mixta"] }).notNull().default("mixta"),
    /** La IA responde por la conexión directa (solo organizaciones sin Meta; lo enciende la plataforma). */
    aiViaDirect: boolean("ai_via_direct").notNull().default(false),
    /**
     * Permisos delegados por el Propietario (roles, además de él). Los
     * permisos y a quién se pueden dar viven en src/lib/auth/permissions.ts.
     */
    modeRoles: text("mode_roles").array().notNull().default(sql`'{coordinador}'::text[]`),
    linkRoles: text("link_roles").array().notNull().default(sql`'{}'::text[]`),
    limitsRoles: text("limits_roles").array().notNull().default(sql`'{}'::text[]`),
    /** Aviso de activación: quién lo aceptó y cuándo. */
    noticeAcceptedBy: text("notice_accepted_by").references(() => user.id, { onDelete: "set null" }),
    noticeAcceptedAt: timestamp("notice_accepted_at"),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("direct_connection_settings_mode_chk", sql`${t.defaultMode} in ('meta', 'directa', 'mixta')`),
    check("direct_connection_settings_closed_chk", sql`${t.closedWindowMode} in ('directa', 'mixta')`),
    check(
      "direct_connection_settings_limits_chk",
      sql`${t.minIntervalSeconds} between 0 and 3600 and ${t.perChatPerMinute} between 1 and 60 and ${t.perHour} between 1 and 10000`
    ),
    check(
      "direct_connection_settings_roles_chk",
      sql`${t.modeRoles} <@ array['coordinador', 'asesor']::text[] and ${t.linkRoles} <@ array['coordinador', 'asesor']::text[] and ${t.limitsRoles} <@ array['coordinador', 'asesor']::text[]`
    ),
  ]
);

/**
 * 030 (PR 4) — Menú lateral de un ROL en una organización (Ajustes →
 * Navegación). `items`: `[{ key, hidden }]` en orden (claves del registro de
 * módulos). Solo estético: el permiso y el módulo se validan en el servidor
 * aunque la entrada se vea. Sin fila, el menú de fábrica. Solo se aplica si la
 * plataforma encendió `organization_module.custom_nav`.
 */
export const navLayout = pgTable(
  "nav_layout",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    items: jsonb("items").notNull(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.role] }),
    check("nav_layout_role_chk", sql`${t.role} in ('owner', 'coordinador', 'asesor')`),
    check("nav_layout_items_chk", sql`jsonb_typeof(${t.items}) = 'array'`),
  ]
);

/**
 * 030 (PR 4) — Bitácora de Ajustes → Navegación: quién cambió el menú de qué
 * rol, con el antes y el después. Append-only (un disparador rechaza UPDATE).
 */
export const navLayoutEvent = pgTable(
  "nav_layout_event",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    action: text("action", { enum: ["saved", "reset"] }).notNull(),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    /** NULL = era el de fábrica. */
    before: jsonb("before"),
    /** NULL = volvió al de fábrica. */
    after: jsonb("after"),
    at: timestamp("at").notNull().defaultNow(),
  },
  (t) => [
    index("nav_layout_event_org_at_idx").on(t.organizationId, t.at),
    check("nav_layout_event_role_chk", sql`${t.role} in ('owner', 'coordinador', 'asesor')`),
    check("nav_layout_event_action_chk", sql`${t.action} in ('saved', 'reset')`),
  ]
);

/**
 * PR 1 Fase 3 — Consumo de IA por organización, mes (UTC) y tipo. Un turno
 * es una llamada a `chatJson` (con sus reintentos internos). Se reserva el
 * turno ANTES de llamar al modelo (atómico contra el tope) y se suman los
 * tokens que el proveedor reporta al terminar.
 */
export const aiUsage = pgTable(
  "ai_usage",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Primer día del mes en UTC, 'YYYY-MM-01'. */
    period: text("period").notNull(),
    /** agent | lab | judge | writing | embed (035, aparte del total) | total */
    kind: text("kind").notNull(),
    turns: integer("turns").notNull().default(0),
    reservedTokens: integer("reserved_tokens").notNull().default(0),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    /**
     * 036 (PR 3) — Costo REAL que reportó el proveedor (OpenRouter `usage.cost`,
     * en USD), sumado. 0 si el proveedor no lo reporta: el panel de costos
     * usa entonces el estimado con los precios de `platform_ai_pricing`.
     */
    costUsd: numeric("cost_usd", { precision: 14, scale: 6 }).notNull().default("0"),
    /**
     * 0070 — Costo ESTIMADO (USD) con el precio del modelo que contestó cada
     * llamada (`platform_ai_model_price` o la lista conocida). Es lo que se
     * compara contra el tope en dólares (`ai_quota.monthly_usd_limit`).
     */
    estCostUsd: numeric("est_cost_usd", { precision: 14, scale: 6 }).notNull().default("0"),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.period, t.kind] })]
);

/**
 * 036 (PR 1) — Consumo de IA por AGENTE: el mismo turno que ya cuenta
 * `ai_usage`, desglosado por el agente que lo pidió (organización, mes UTC,
 * agente, tipo). Solo reporta; los topes siguen en la fila `total` de
 * `ai_usage`. Tipos con agente: `agent` (turno real), `lab` (Laboratorio y
 * vista previa) y `judge` (el juez evaluando a ese agente). La escritura y los
 * embeddings no tienen agente y no llegan aquí. Existe desde su migración: lo
 * anterior no se reconstruye.
 */
export const aiUsageAgent = pgTable(
  "ai_usage_agent",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Primer día del mes en UTC, 'YYYY-MM-01' (igual que `ai_usage`). */
    period: text("period").notNull(),
    agentId: text("agent_id").notNull(),
    kind: text("kind", { enum: ["agent", "lab", "judge"] }).notNull(),
    turns: integer("turns").notNull().default(0),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    /** 036 (PR 3) — Costo real del proveedor (USD), como en `ai_usage`. */
    costUsd: numeric("cost_usd", { precision: 14, scale: 6 }).notNull().default("0"),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.period, t.agentId, t.kind] }),
    check("ai_usage_agent_kind_chk", sql`${t.kind} in ('agent', 'lab', 'judge')`),
    foreignKey({
      name: "ai_usage_agent_org_agent_fk",
      columns: [t.organizationId, t.agentId],
      foreignColumns: [agent.organizationId, agent.id],
    }).onDelete("cascade"),
  ]
);

/**
 * 036 (PR 3) — Plan y topes propios de una organización que no viven en otra
 * tabla. Los turnos y tokens de IA siguen en `ai_quota` y los límites de
 * documentos en `kb_document_limit` (los scripts del operador siguen
 * funcionando). Sin fila, o NULL: el del entorno o sin tope. Única puerta:
 * `src/server/limits/`. La edita solo el administrador de plataforma.
 *
 * `plan_key` (040): 'esencial' | 'pro' | 'ultra' | 'custom' («Personalizado»).
 * Reflejo de los 13 interruptores (`syncPlanKey`); los topes de aquí son
 * ajustes encima del plan.
 * `storage_mode`: 'warn' solo avisa; 'block_uploads' rechaza las subidas
 * hechas desde el CRM que pasarían el tope. La multimedia ENTRANTE de
 * WhatsApp se guarda siempre.
 */
export const organizationPlan = pgTable(
  "organization_plan",
  {
    organizationId: text("organization_id")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    planKey: text("plan_key").notNull().default("custom"),
    maxMembers: integer("max_members"),
    storageLimitBytes: bigint("storage_limit_bytes", { mode: "number" }),
    storageMode: text("storage_mode", { enum: ["warn", "block_uploads"] }).notNull().default("warn"),
    maxActiveModules: integer("max_active_modules"),
    embedTokenLimit: bigint("embed_token_limit", { mode: "number" }),
    /**
     * 038 (PR 1) — Cómo ve el CLIENTE su consumo de IA (en «Uso y plan», los
     * avisos y el asistente): `percent` (porcentaje del tope, por defecto),
     * `status` (solo «Disponible» / «Agotado») o `tokens` (solo si el
     * administrador lo habilita). Nunca ve dólares. La plataforma ve todo.
     */
    usageVisibility: text("usage_visibility", { enum: ["status", "percent", "tokens", "usd"] }).notNull().default("percent"),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    check("organization_plan_key_chk", sql`${t.planKey} in ('inicio', 'esencial', 'pro', 'ultra', 'custom')`),
    check("organization_plan_storage_mode_chk", sql`${t.storageMode} in ('warn', 'block_uploads')`),
    check("organization_plan_max_members_chk", sql`${t.maxMembers} is null or ${t.maxMembers} >= 0`),
    check("organization_plan_storage_chk", sql`${t.storageLimitBytes} is null or ${t.storageLimitBytes} >= 0`),
    check(
      "organization_plan_modules_chk",
      sql`${t.maxActiveModules} is null or ${t.maxActiveModules} between 0 and 13`
    ),
    check("organization_plan_embed_chk", sql`${t.embedTokenLimit} is null or ${t.embedTokenLimit} >= 0`),
    check("organization_plan_usage_visibility_chk", sql`${t.usageVisibility} in ('status', 'percent', 'tokens', 'usd')`),
  ]
);

/**
 * 036 (PR 3) — Avisos de consumo al 80 % y al 100 % de cada tope, uno por
 * (organización, mes UTC, medida, umbral): no se repite en el mes. Los ve el
 * Propietario dentro de la app (`seen_at` = lo marcó como visto) y el
 * administrador de plataforma en la fila de la organización.
 */
export const usageAlert = pgTable(
  "usage_alert",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    metric: text("metric", {
      enum: ["ai_tokens", "ai_turns", "embed_tokens", "storage", "members", "modules", "assistant_tokens", "ai_usd"],
    }).notNull(),
    threshold: integer("threshold").notNull(),
    used: bigint("used", { mode: "number" }).notNull(),
    limitValue: bigint("limit_value", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    seenAt: timestamp("seen_at"),
    seenBy: text("seen_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.period, t.metric, t.threshold] }),
    check(
      "usage_alert_metric_chk",
      sql`${t.metric} in ('ai_tokens', 'ai_turns', 'embed_tokens', 'storage', 'members', 'modules', 'assistant_tokens', 'ai_usd')`
    ),
    check("usage_alert_threshold_chk", sql`${t.threshold} in (80, 100)`),
  ]
);

/**
 * 036 (PR 3) — Precios de IA que captura el administrador de plataforma
 * (USD por millón de tokens) y el tipo de cambio a la moneda local. Tabla de
 * PLATAFORMA (sin organización), con historial: cada cambio es una fila
 * nueva con su `valid_from`, para que un mes pasado se estime con el precio
 * de entonces. Solo el pool de sistema.
 */
export const platformAiPricing = pgTable(
  "platform_ai_pricing",
  {
    id: text("id").primaryKey(),
    validFrom: timestamp("valid_from").notNull().defaultNow(),
    chatInputUsdPerMtok: numeric("chat_input_usd_per_mtok", { precision: 12, scale: 6 }).notNull(),
    chatOutputUsdPerMtok: numeric("chat_output_usd_per_mtok", { precision: 12, scale: 6 }).notNull(),
    /** NULL = el juez usa los precios del modelo principal. */
    judgeInputUsdPerMtok: numeric("judge_input_usd_per_mtok", { precision: 12, scale: 6 }),
    judgeOutputUsdPerMtok: numeric("judge_output_usd_per_mtok", { precision: 12, scale: 6 }),
    /** 0056: NULL = el análisis del asistente usa los precios del modelo principal. */
    analysisInputUsdPerMtok: numeric("analysis_input_usd_per_mtok", { precision: 12, scale: 6 }),
    analysisOutputUsdPerMtok: numeric("analysis_output_usd_per_mtok", { precision: 12, scale: 6 }),
    embedUsdPerMtok: numeric("embed_usd_per_mtok", { precision: 12, scale: 6 }).notNull().default("0"),
    /** Unidades de la moneda local por 1 USD. 0056: NULL = sin tipo de cambio (solo USD). */
    usdToLocal: numeric("usd_to_local", { precision: 14, scale: 6 }),
    localCurrency: text("local_currency").notNull().default("MXN"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("platform_ai_pricing_valid_from_idx").on(t.validFrom),
    check("platform_ai_pricing_currency_chk", sql`${t.localCurrency} ~ '^[A-Z]{3}$'`),
    check(
      "platform_ai_pricing_positive_chk",
      sql`${t.chatInputUsdPerMtok} >= 0 and ${t.chatOutputUsdPerMtok} >= 0 and ${t.embedUsdPerMtok} >= 0 and ${t.usdToLocal} > 0`
    ),
  ]
);

/**
 * 036 (PR 3) — Cierre mensual de lo que NO se acumula por mes (almacenamiento
 * aprox., personas, módulos activos): un trabajo diario lo actualiza y el
 * último valor del mes queda como su cierre. La IA ya tiene su historial
 * mensual en `ai_usage`/`ai_usage_agent`. Empieza el día que se despliega.
 */
export const orgUsageMonthly = pgTable(
  "org_usage_monthly",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    storageBytes: bigint("storage_bytes", { mode: "number" }).notNull().default(0),
    /** { whatsapp, knowledge, teamChat, documents } en bytes. */
    storageByCategory: jsonb("storage_by_category").$type<Record<string, number>>().notNull().default({}),
    filesWithoutSize: integer("files_without_size").notNull().default(0),
    members: integer("members").notNull().default(0),
    activeModules: integer("active_modules").notNull().default(0),
    capturedAt: timestamp("captured_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.period] })]
);

/**
 * Fase 3, PR 2 — Administradores de PLATAFORMA (no son un rol de
 * organización: ser Propietario de un negocio no da nada aquí). El primero lo
 * crea el operador con `scripts/platform-admin.mjs`; nunca desde la interfaz.
 * Tabla de plataforma: solo el pool de sistema (`vocero_app` sin permisos).
 *
 * `failed_reauth` / `locked_until`: confirmar su propia contraseña antes de
 * generar un enlace de restablecimiento; 3 fallos → bloqueo temporal. En la
 * BD (no en memoria): reiniciar el servidor no lo borra.
 */
export const platformAdmin = pgTable("platform_admin", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  /** null = lo creó el script del operador. */
  createdBy: text("created_by"),
  failedReauth: integer("failed_reauth").notNull().default(0),
  lockedUntil: timestamp("locked_until"),
});

/**
 * Fase 3, PR 2 — Bitácora de lo que hace un administrador de plataforma
 * sobre una organización o un usuario. Sin FK a propósito: sobrevive al
 * borrado definitivo de la organización (por eso copia nombre y correo).
 * Nunca guarda secretos ni enlaces.
 */
export const platformAuditLog = pgTable(
  "platform_audit_log",
  {
    id: text("id").primaryKey(),
    at: timestamp("at").notNull().defaultNow(),
    actorUserId: text("actor_user_id"),
    actorEmail: text("actor_email"),
    action: text("action").notNull(),
    targetOrgId: text("target_org_id"),
    targetOrgName: text("target_org_name"),
    targetUserId: text("target_user_id"),
    targetUserEmail: text("target_user_email"),
    detail: jsonb("detail"),
    ip: text("ip"),
  },
  (t) => [
    index("platform_audit_log_at_idx").on(t.at),
    index("platform_audit_log_org_idx").on(t.targetOrgId, t.at),
  ]
);

/**
 * 053 — Bandeja de solicitudes de la PLATAFORMA: lo que los negocios piden al
 * administrador (conexión de WhatsApp, cambio de plan, ayuda) con su estado.
 * Tabla de plataforma, sin `organization_id` de dominio (la organización de
 * origen va en `source_org_id`, solo metadatos): solo el pool de sistema.
 */
export const platformRequest = pgTable(
  "platform_request",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: ["connection", "plan", "support", "other"] }).notNull(),
    status: text("status", { enum: ["new", "in_progress", "resolved"] }).notNull().default("new"),
    sourceOrgId: text("source_org_id"),
    sourceOrgName: text("source_org_name"),
    fromUserId: text("from_user_id"),
    fromEmail: text("from_email"),
    title: text("title").notNull(),
    body: text("body"),
    detail: jsonb("detail"),
    note: text("note"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at"),
  },
  (t) => [index("platform_request_status_idx").on(t.status, t.createdAt)]
);

/**
 * Fase 3, PR 2 — Enlaces de un solo uso para que una persona ponga SU
 * contraseña: activación del primer Propietario de una organización nueva y
 * restablecimiento que genera el administrador de plataforma. Solo se guarda
 * el SHA-256 del token; el enlace se muestra una vez. Tabla de plataforma
 * (la persona aún no tiene sesión): solo el pool de sistema.
 */
export const accountLinkToken = pgTable(
  "account_link_token",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    purpose: text("purpose", { enum: ["activate", "reset"] }).notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    usedAt: timestamp("used_at"),
    usedIp: text("used_ip"),
    usedUserAgent: text("used_user_agent"),
    /** El administrador que lo generó (null = el alta de la organización). */
    createdBy: text("created_by"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("account_link_token_hash_uq").on(t.tokenHash),
    index("account_link_token_user_idx").on(t.userId),
  ]
);

/**
 * Campañas v2 (PR 1) — Historial DIARIO de la salud de cada número de
 * WhatsApp: calidad, límite de mensajería, estado y rendimiento, tal como
 * los reporta Meta. Una fila por (organización, número, día), con upsert: la
 * sincronización diaria, el botón "Actualizar" y los webhooks
 * `phone_number_quality_update` / `account_update` escriben la fila del día.
 * Lleva `phone_number_id` desde ya: el esquema admite varios números aunque
 * hoy haya uno por organización. Sin FK a `meta_credentials` a propósito: el
 * historial sobrevive a una reconexión.
 */
export const waPhoneHealth = pgTable(
  "wa_phone_health",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    phoneNumberId: text("phone_number_id").notNull(),
    /** Día en UTC al que corresponde la lectura. */
    day: date("day", { mode: "string" }).notNull(),
    /** GREEN, YELLOW, RED, UNKNOWN o NA (crudo de Meta). */
    qualityRating: text("quality_rating"),
    /** Límite crudo de Meta (TIER_250, TIER_1K… o UNLIMITED). */
    messagingLimit: text("messaging_limit"),
    /** El mismo límite como número de destinatarios; NULL = ilimitado o desconocido. */
    messagingLimitValue: integer("messaging_limit_value"),
    /** Estado del número (CONNECTED, FLAGGED, RESTRICTED…). */
    status: text("status"),
    /** Nivel de rendimiento (STANDARD, HIGH…). */
    throughputLevel: text("throughput_level"),
    /** Estado del nombre para mostrar (APPROVED, PENDING_REVIEW…). */
    nameStatus: text("name_status"),
    /** Último evento `account_update` de la WABA (violación o restricción), crudo. */
    accountEvent: jsonb("account_event").$type<Record<string, unknown>>(),
    source: text("source", { enum: ["sync", "manual", "webhook"] }).notNull(),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("wa_phone_health_org_phone_day_uq").on(t.organizationId, t.phoneNumberId, t.day),
    check("wa_phone_health_source_chk", sql`${t.source} in ('sync', 'manual', 'webhook')`),
  ]
);

/**
 * Campañas v2 (PR 1) — Ajustes de mensajería por organización. Sin fila =
 * los valores por defecto del código (`src/server/messaging-settings.ts`).
 *
 * - Palabras de baja (STOP/BAJA): un entrante que coincide COMPLETO con una
 *   de ellas pasa al contacto a `opt_out`.
 * - Respuesta automática a la baja: apagada por defecto.
 * - Umbral de la alerta de uso del límite de mensajería (porcentaje).
 */
export const messagingSettings = pgTable(
  "messaging_settings",
  {
    organizationId: text("organization_id")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    stopKeywordsEnabled: boolean("stop_keywords_enabled").notNull().default(true),
    stopKeywords: text("stop_keywords").array().notNull(),
    stopReplyEnabled: boolean("stop_reply_enabled").notNull().default(false),
    stopReplyText: text("stop_reply_text"),
    usageAlertPercent: integer("usage_alert_percent").notNull().default(80),
    /**
     * 048 — «Chats nuevos de los asesores»: encendido, un Asesor no abre chats
     * ni le escribe primero a un contacto nuevo con el número de la empresa
     * (solo atiende los que ya existen). APAGADO por defecto.
     */
    advisorNewChatsBlocked: boolean("advisor_new_chats_blocked").notNull().default(false),
    /**
     * 049 — Mensajes automáticos SIN IA: bienvenida (primer mensaje de un chat
     * nuevo) y «fuera de horario» (una vez cada 12 h por chat). El horario es
     * propio (`auto_hours`, una ventana por día; hora de pared en `auto_timezone`).
     * APAGADOS por defecto; sin fila = apagados.
     */
    welcomeEnabled: boolean("welcome_enabled").notNull().default(false),
    welcomeText: text("welcome_text"),
    awayEnabled: boolean("away_enabled").notNull().default(false),
    awayText: text("away_text"),
    autoHours: jsonb("auto_hours"),
    autoTimezone: text("auto_timezone").notNull().default("America/Mexico_City"),
    /**
     * 049 — Aviso de chats olvidados: horas sin respuesta a partir de las
     * cuales se avisa al asesor (y a quien ve todo). NULL = sin aviso.
     */
    forgottenAlertHours: integer("forgotten_alert_hours"),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "messaging_settings_usage_alert_chk",
      sql`${t.usageAlertPercent} between 1 and 100`
    ),
  ]
);

/* ============================================================
 * Campañas v2 (PR 2) — Audiencias, ajustes de envío y cola por número
 * ============================================================ */

/**
 * Una base de contactos subida (.xlsx o .csv) desde Campañas → Audiencias.
 * Es la "base guardada" que el asistente ofrece como público: sus miembros
 * están en `audience_member`, y además todos quedan con la etiqueta de la
 * importación (`tag_id`) para filtrarlos en Contactos.
 *
 * `failures` guarda hasta 5 000 filas rechazadas para descargarlas después;
 * `consent_source` es lo que la persona DECLARÓ sobre cómo obtuvo el
 * consentimiento (queda también en cada contacto).
 */
export const audienceImport = pgTable(
  "audience_import",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    fileName: text("file_name").notNull(),
    fileKind: text("file_kind", { enum: ["csv", "xlsx"] }).notNull(),
    tagId: text("tag_id"),
    consentSource: text("consent_source").notNull(),
    /** Columnas extra del archivo (no nombre/número/correo/etiquetas): sirven como variables. */
    columns: jsonb("columns").$type<string[]>().notNull().default([]),
    /** { totalRows, created, updated, invalid, duplicate, empty, members }. */
    counts: jsonb("counts").$type<Record<string, number>>().notNull(),
    /** Filas rechazadas: { line, name, phone, reason }[] (máx. 5 000). */
    failures: jsonb("failures")
      .$type<{ line: number; name: string; phone: string; reason: string }[]>()
      .notNull()
      .default([]),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("audience_import_org_id_uq").on(t.organizationId, t.id),
    index("audience_import_org_created_idx").on(t.organizationId, t.createdAt),
    check("audience_import_file_kind_chk", sql`${t.fileKind} in ('csv', 'xlsx')`),
    // En la BD es ON DELETE SET NULL (tag_id) (0032): borrar la etiqueta no
    // borra la base.
    foreignKey({
      name: "audience_import_org_tag_fk",
      columns: [t.organizationId, t.tagId],
      foreignColumns: [contactTag.organizationId, contactTag.id],
    }).onDelete("set null"),
  ]
);

/**
 * Quién está en cada base, con los valores de sus columnas extra (`fields`),
 * que el asistente usa para llenar variables ("{{2}}" = columna "cupón").
 */
export const audienceMember = pgTable(
  "audience_member",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    importId: text("import_id").notNull(),
    contactId: text("contact_id").notNull(),
    fields: jsonb("fields").$type<Record<string, string>>().notNull().default({}),
  },
  (t) => [
    primaryKey({ name: "audience_member_pk", columns: [t.organizationId, t.importId, t.contactId] }),
    index("audience_member_org_contact_idx").on(t.organizationId, t.contactId),
    foreignKey({
      name: "audience_member_org_import_fk",
      columns: [t.organizationId, t.importId],
      foreignColumns: [audienceImport.organizationId, audienceImport.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "audience_member_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("cascade"),
  ]
);

/**
 * Ajustes de envío de campañas por organización. Sin fila = los valores por
 * defecto del código (`src/server/campaigns/settings.ts`).
 *
 * - Pausa de seguridad: tasa de fallos (%) sobre los últimos N intentos (con
 *   mínimo N), calidad ROJA del número y uso del límite diario (%).
 * - Tarifas ESTIMADAS por categoría de plantilla y su moneda: las captura el
 *   negocio; Vocero no trae precios de Meta.
 * - Ventana de respuestas (horas) para Métricas (PR 3).
 */
export const campaignSettings = pgTable(
  "campaign_settings",
  {
    organizationId: text("organization_id")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    failRatePercent: integer("fail_rate_percent").notNull().default(20),
    failRateWindow: integer("fail_rate_window").notNull().default(50),
    pauseOnQualityRed: boolean("pause_on_quality_red").notNull().default(true),
    usagePausePercent: integer("usage_pause_percent").notNull().default(95),
    /** { marketing?, utility?, authentication? }: costo estimado por mensaje. */
    rates: jsonb("rates").$type<Record<string, number>>().notNull().default({}),
    currency: text("currency"),
    replyWindowHours: integer("reply_window_hours").notNull().default(72),
    /**
     * 038 (PR 6): días mínimos entre dos campañas de MARKETING al mismo
     * contacto (0 = sin tope). Utilidad y autenticación no cuentan.
     */
    marketingMinDays: integer("marketing_min_days").notNull().default(7),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("campaign_settings_fail_rate_chk", sql`${t.failRatePercent} between 1 and 100`),
    check("campaign_settings_fail_window_chk", sql`${t.failRateWindow} between 10 and 1000`),
    check("campaign_settings_usage_pause_chk", sql`${t.usagePausePercent} between 1 and 100`),
    check("campaign_settings_reply_window_chk", sql`${t.replyWindowHours} between 1 and 720`),
    check("campaign_settings_marketing_min_days_chk", sql`${t.marketingMinDays} between 0 and 90`),
  ]
);

/**
 * Quién despacha los envíos de un número. Varias réplicas del contenedor
 * pueden correr a la vez: solo la dueña de la concesión (renovada cada pocos
 * segundos) envía por ese número, así el ritmo es POR NÚMERO y no se suma
 * entre réplicas. Una concesión sin renovar vence y la toma otra.
 */
export const waSendLease = pgTable(
  "wa_send_lease",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    phoneNumberId: text("phone_number_id").notNull(),
    owner: text("owner").notNull(),
    heartbeatAt: timestamp("heartbeat_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "wa_send_lease_pk", columns: [t.organizationId, t.phoneNumberId] })]
);

/* ============================================================
 * Campañas v2 (PR 3) — Analíticas de Meta copiadas a la base propia
 * ============================================================ */

/**
 * Lo que Meta reporta de cada plantilla por día (`template_analytics` de la
 * WABA): enviados, entregados, leídos y clics de botón. Meta lo guarda 90
 * días; aquí se conserva. Lo escribe SOLO la sincronización diaria
 * (`src/server/meta-sync/analytics.ts`, upsert por llave): ninguna pantalla
 * consulta a Meta en vivo. Sin FK a `template` a propósito: Meta reporta
 * plantillas que el CRM pudo haber borrado; el nombre se busca al leer.
 */
export const waTemplateAnalyticsDaily = pgTable(
  "wa_template_analytics_daily",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    wabaId: text("waba_id").notNull(),
    /** El id de la plantilla en Meta (`template.wa_template_id`). */
    waTemplateId: text("wa_template_id").notNull(),
    /** Día (UTC, como lo corta Meta). */
    day: date("day", { mode: "string" }).notNull(),
    sent: integer("sent").notNull().default(0),
    delivered: integer("delivered").notNull().default(0),
    read: integer("read").notNull().default(0),
    /** Suma de los clics de todos los botones. */
    clicked: integer("clicked").notNull().default(0),
    /** Detalle crudo de clics: { type, button_content, count }[]. */
    clicks: jsonb("clicks").$type<{ type?: string; button_content?: string; count?: number }[]>().notNull().default([]),
    syncedAt: timestamp("synced_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "wa_template_analytics_daily_pk", columns: [t.organizationId, t.wabaId, t.waTemplateId, t.day] }),
    index("wa_template_analytics_daily_org_day_idx").on(t.organizationId, t.day),
  ]
);

/**
 * Volumen y costo que Meta reporta por día (`pricing_analytics` de la WABA),
 * por número, país, categoría y tipo de cobro. Meta lo guarda 1 año. Es lo
 * "Reportado por Meta" frente al costo "Estimado" de las campañas. Las
 * dimensiones que Meta no mande quedan en '' (forman parte de la llave).
 */
export const waPricingAnalyticsDaily = pgTable(
  "wa_pricing_analytics_daily",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    wabaId: text("waba_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    phoneNumberId: text("phone_number_id").notNull().default(""),
    country: text("country").notNull().default(""),
    /** MARKETING, UTILITY, AUTHENTICATION, SERVICE… (crudo de Meta). */
    pricingCategory: text("pricing_category").notNull().default(""),
    /** REGULAR, FREE_CUSTOMER_SERVICE, FREE_ENTRY_POINT… (crudo de Meta). */
    pricingType: text("pricing_type").notNull().default(""),
    volume: integer("volume").notNull().default(0),
    cost: numeric("cost", { precision: 14, scale: 4, mode: "number" }).notNull().default(0),
    /** Moneda de la WABA según Meta; NULL si no la reportó. */
    currency: text("currency"),
    syncedAt: timestamp("synced_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: "wa_pricing_analytics_daily_pk",
      columns: [t.organizationId, t.wabaId, t.day, t.phoneNumberId, t.country, t.pricingCategory, t.pricingType],
    }),
    index("wa_pricing_analytics_daily_org_day_idx").on(t.organizationId, t.day),
  ]
);

/**
 * Estado de la última sincronización de cada analítica (plantillas, precios)
 * por WABA: decide la primera carga (90 días / 1 año) frente a la diaria, y
 * deja dicho en la pantalla si Meta respondió que las analíticas de
 * plantillas no están activas (`not_enabled`).
 */
export const waAnalyticsSync = pgTable(
  "wa_analytics_sync",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    wabaId: text("waba_id").notNull(),
    kind: text("kind", { enum: ["template", "pricing"] }).notNull(),
    status: text("status", { enum: ["ok", "not_enabled", "error"] }).notNull(),
    /** Mensaje de Meta del último fallo (sin secretos), si lo hubo. */
    error: text("error"),
    /** Último intento (éxito o fallo). */
    attemptedAt: timestamp("attempted_at").notNull().defaultNow(),
    /** Última sincronización completa; NULL = nunca (toca la carga inicial). */
    syncedAt: timestamp("synced_at"),
  },
  (t) => [
    primaryKey({ name: "wa_analytics_sync_pk", columns: [t.organizationId, t.wabaId, t.kind] }),
    check("wa_analytics_sync_kind_chk", sql`${t.kind} in ('template', 'pricing')`),
    check("wa_analytics_sync_status_chk", sql`${t.status} in ('ok', 'not_enabled', 'error')`),
  ]
);

/**
 * 033 — Tareas del equipo (módulo «Trabajo», clave `trabajo`). Lista simple
 * tipo recordatorios: título, descripción y fecha límite opcionales,
 * responsable (una persona del negocio) y hecha/pendiente. Puede ligarse a un
 * contacto o a una conversación; borrar ese contacto o chat deja la tarea sin
 * ligadura (SET NULL solo de esa columna), no la borra.
 *
 * La ÚNICA puerta que la lee y escribe es `src/server/work/tasks.ts`. Nunca
 * sale nada a Meta: es trabajo interno.
 */
export const workTask = pgTable(
  "work_task",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    dueAt: timestamp("due_at"),
    /** Responsable. Que sea del negocio lo valida el código (como la asignación). */
    assigneeUserId: text("assignee_user_id").references(() => user.id, { onDelete: "set null" }),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    contactId: text("contact_id"),
    conversationId: text("conversation_id"),
    /** NULL = pendiente. */
    doneAt: timestamp("done_at"),
    doneBy: text("done_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("work_task_org_id_uq").on(t.organizationId, t.id),
    check("work_task_title_chk", sql`char_length(${t.title}) between 1 and 200`),
    index("work_task_org_assignee_idx").on(t.organizationId, t.assigneeUserId, t.doneAt),
    index("work_task_org_contact_idx").on(t.organizationId, t.contactId),
    // En la BD es ON DELETE SET NULL (contact_id) (0037).
    foreignKey({
      name: "work_task_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("set null"),
    // En la BD es ON DELETE SET NULL (conversation_id) (0037).
    foreignKey({
      name: "work_task_org_conversation_fk",
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [conversation.organizationId, conversation.id],
    }).onDelete("set null"),
  ]
);

/**
 * 033 (PR 2) — Notas del equipo, tipo Keep (módulo «Trabajo», clave
 * `trabajo`). Título opcional, texto, color de una lista cerrada, fijar
 * arriba y archivar. Internas: NUNCA se envían al cliente.
 *
 * Quién la ve: sin ligar (`contact_id` NULL), solo quien la escribió; ligada
 * a un contacto/chat, todo el que puede ver ese contacto (020). Borrar el
 * contacto o el chat deja la nota sin ligadura (SET NULL solo de esa columna):
 * vuelve a ser solo de quien la escribió.
 *
 * La ÚNICA puerta que la lee y escribe es `src/server/work/notes.ts`.
 */
export const workNote = pgTable(
  "work_note",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    title: text("title"),
    body: text("body").notNull().default(""),
    color: text("color").notNull().default("ninguno"),
    pinnedAt: timestamp("pinned_at"),
    archivedAt: timestamp("archived_at"),
    authorUserId: text("author_user_id").references(() => user.id, { onDelete: "set null" }),
    contactId: text("contact_id"),
    conversationId: text("conversation_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("work_note_org_id_uq").on(t.organizationId, t.id),
    check("work_note_color_chk", sql`${t.color} in ('ninguno', 'amarillo', 'verde', 'azul', 'rosa', 'morado')`),
    check("work_note_title_chk", sql`${t.title} is null or char_length(${t.title}) <= 200`),
    check("work_note_body_chk", sql`char_length(${t.body}) <= 10000`),
    check("work_note_not_empty_chk", sql`char_length(${t.body}) > 0 or char_length(coalesce(${t.title}, '')) > 0`),
    index("work_note_org_author_idx").on(t.organizationId, t.authorUserId, t.archivedAt),
    index("work_note_org_contact_idx").on(t.organizationId, t.contactId),
    // En la BD es ON DELETE SET NULL (contact_id) (0038).
    foreignKey({
      name: "work_note_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("set null"),
    // En la BD es ON DELETE SET NULL (conversation_id) (0038).
    foreignKey({
      name: "work_note_org_conversation_fk",
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [conversation.organizationId, conversation.id],
    }).onDelete("set null"),
  ]
);

/**
 * 035 — `tsvector` de Postgres (búsqueda por texto en español). Solo se lee
 * en SQL (`@@`, `ts_rank_cd`): la columna es generada y nadie la escribe.
 */
const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

/**
 * 037 — Grupos de documentos (General, Ventas, Dirección…). «General» NO es
 * una fila: es `kb_document.group_id IS NULL`, así los documentos de antes de
 * 037 ya están en General sin tocarlos. Única puerta: `src/server/kb-docs/store.ts`.
 */
export const kbDocumentGroup = pgTable(
  "kb_document_group",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("kb_document_group_org_id_uq").on(t.organizationId, t.id),
    uniqueIndex("kb_document_group_org_name_uq").on(t.organizationId, sql`lower(${t.name})`),
    check("kb_document_group_name_chk", sql`char_length(${t.name}) between 1 and 40`),
  ]
);

/**
 * 035 — Documentos del negocio que lee el agente (RAG ligero). Solo se guarda
 * el TEXTO extraído (para reindexar si cambia el modelo de embeddings); el
 * archivo original no. Única puerta: `src/server/kb-docs/store.ts`.
 * `embedding_model` NULL = sus fragmentos solo se buscan por texto.
 */
export const kbDocument = pgTable(
  "kb_document",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    filename: text("filename").notNull(),
    mime: text("mime", { enum: ["text/plain", "text/markdown", "application/pdf"] }).notNull(),
    byteSize: integer("byte_size").notNull(),
    charCount: integer("char_count").notNull(),
    contentSha256: text("content_sha256").notNull(),
    text: text("text").notNull(),
    status: text("status", { enum: ["pending", "processing", "ready", "failed"] }).notNull().default("pending"),
    errorCode: text("error_code"),
    chunkCount: integer("chunk_count").notNull().default(0),
    embeddingModel: text("embedding_model"),
    uploadedByUserId: text("uploaded_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    indexedAt: timestamp("indexed_at"),
    /** 037 — NULL = General. */
    groupId: text("group_id"),
    /** 037 — NULL = de la empresa; si no, exclusivo de ese agente (sin grupo). */
    agentId: text("agent_id"),
    /**
     * 040 — Biblioteca unificada: la entrada de Conocimientos que guarda el
     * ARCHIVO original de este documento (mismo archivo, dos destinos).
     * NULL = solo IA (o subido antes del 040). Borrar la entrada deja el
     * documento como «solo IA» (SET NULL de esta columna).
     */
    knowledgeEntryId: text("knowledge_entry_id"),
  },
  (t) => [
    unique("kb_document_org_id_uq").on(t.organizationId, t.id),
    unique("kb_document_org_sha_uq").on(t.organizationId, t.contentSha256),
    check("kb_document_mime_chk", sql`${t.mime} in ('text/plain', 'text/markdown', 'application/pdf')`),
    check("kb_document_status_chk", sql`${t.status} in ('pending', 'processing', 'ready', 'failed')`),
    check("kb_document_title_chk", sql`char_length(${t.title}) between 1 and 200`),
    index("kb_document_org_status_idx").on(t.organizationId, t.status),
    check("kb_document_owner_chk", sql`${t.groupId} is null or ${t.agentId} is null`),
    index("kb_document_org_group_idx").on(t.organizationId, t.groupId),
    index("kb_document_org_agent_idx").on(t.organizationId, t.agentId),
    // En la BD es ON DELETE SET NULL (group_id): sin el grupo, el documento queda en General.
    foreignKey({
      name: "kb_document_org_group_fk",
      columns: [t.organizationId, t.groupId],
      foreignColumns: [kbDocumentGroup.organizationId, kbDocumentGroup.id],
    }).onDelete("set null"),
    foreignKey({
      name: "kb_document_org_agent_fk",
      columns: [t.organizationId, t.agentId],
      foreignColumns: [agent.organizationId, agent.id],
    }).onDelete("cascade"),
    // 040 — En la BD es ON DELETE SET NULL (knowledge_entry_id). Una entrada, un documento.
    foreignKey({
      name: "kb_document_org_knowledge_fk",
      columns: [t.organizationId, t.knowledgeEntryId],
      foreignColumns: [knowledgeEntry.organizationId, knowledgeEntry.id],
    }).onDelete("set null"),
    uniqueIndex("kb_document_org_knowledge_uq")
      .on(t.organizationId, t.knowledgeEntryId)
      .where(sql`${t.knowledgeEntryId} is not null`),
  ]
);

/** 035 — Fragmentos de un documento: texto + `tsvector` + vector (`real[]`). */
export const kbChunk = pgTable(
  "kb_chunk",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    documentId: text("document_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    content: text("content").notNull(),
    // Sin acentos (la mayoría escribe «envio», no «envío»), con la ñ intacta:
    // la consulta se normaliza igual en `src/lib/kb-docs.ts` (`foldAccents`).
    tsv: tsvector("tsv").generatedAlwaysAs(
      sql`to_tsvector('spanish'::regconfig, translate("content", 'ÁÉÍÓÚÜáéíóúü', 'AEIOUUaeiouu'))`
    ),
    embedding: real("embedding").array(),
    embeddingModel: text("embedding_model"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("kb_chunk_doc_ordinal_uq").on(t.organizationId, t.documentId, t.ordinal),
    check("kb_chunk_content_chk", sql`char_length(${t.content}) between 1 and 2000`),
    index("kb_chunk_tsv_idx").using("gin", t.tsv),
    foreignKey({
      name: "kb_chunk_org_document_fk",
      columns: [t.organizationId, t.documentId],
      foreignColumns: [kbDocument.organizationId, kbDocument.id],
    }).onDelete("cascade"),
  ]
);

/**
 * 052 — Búsqueda por significado en los chats. Cada fila es una VENTANA de
 * mensajes seguidos de una conversación (texto de clientes y del equipo, y
 * la transcripción de las notas de voz), con su vector del MISMO modelo que
 * los documentos. Solo la lee `src/server/chat-search/` (única puerta).
 */
export const chatChunk = pgTable(
  "chat_chunk",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    content: text("content").notNull(),
    messageCount: integer("message_count").notNull(),
    firstAt: timestamp("first_at").notNull(),
    lastAt: timestamp("last_at").notNull(),
    tsv: tsvector("tsv").generatedAlwaysAs(
      sql`to_tsvector('spanish'::regconfig, translate("content", 'ÁÉÍÓÚÜáéíóúü', 'AEIOUUaeiouu'))`
    ),
    embedding: real("embedding").array(),
    embeddingModel: text("embedding_model"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("chat_chunk_conv_ordinal_uq").on(t.organizationId, t.conversationId, t.ordinal),
    check("chat_chunk_content_chk", sql`char_length(${t.content}) between 1 and 4000`),
    index("chat_chunk_tsv_idx").using("gin", t.tsv),
    index("chat_chunk_conv_idx").on(t.organizationId, t.conversationId, t.lastAt),
  ]
);

/**
 * 035 — Límites propios de una organización (NULL o sin fila = los del
 * entorno: KB_DOCS_MAX_FILE_MB, KB_DOCS_MAX_DOCUMENTS, KB_DOCS_MAX_CHUNKS).
 * Los fija el operador con `scripts/kb-limits.mjs`.
 */
export const kbDocumentLimit = pgTable("kb_document_limit", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  maxFileBytes: integer("max_file_bytes"),
  maxDocuments: integer("max_documents"),
  maxChunks: integer("max_chunks"),
  /** 0071 — Freno de seguridad: bytes de documentos cargados (NULL = 1 GB). */
  maxTotalBytes: bigint("max_total_bytes", { mode: "number" }),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * 038 (PR 1) — Conversaciones del asistente interno: de UNA persona (su
 * autor; otro Propietario no las lee) en una organización. Retención de 90
 * días (la limpieza llega con el motor, PR 2). Solo lectura de datos del
 * negocio: el asistente nunca envía ni cambia nada.
 */
export const assistantThread = pgTable(
  "assistant_thread",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title"),
    /** 0069 — `general`: el Chat general fijo (uno por persona); `thread`: un hilo. */
    kind: text("kind", { enum: ["general", "thread"] }).notNull().default("thread"),
    /** 0069 — Archivado: sale de «Hilos» y vive en «Archivados». */
    archivedAt: timestamp("archived_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("assistant_thread_org_id_uq").on(t.organizationId, t.id),
    uniqueIndex("assistant_thread_general_uq").on(t.organizationId, t.userId).where(sql`${t.kind} = 'general'`),
    check("assistant_thread_kind_chk", sql`${t.kind} in ('general', 'thread')`),
    index("assistant_thread_org_user_idx").on(t.organizationId, t.userId, t.updatedAt),
    check("assistant_thread_title_chk", sql`${t.title} is null or char_length(${t.title}) <= 200`),
  ]
);

/** 038 (PR 1) — Cada mensaje de una conversación del asistente, con lo que costó (tokens). */
export const assistantMessage = pgTable(
  "assistant_message",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    threadId: text("thread_id").notNull(),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    /**
     * 038 (PR 2) — El mismo texto como lo vio el modelo: nombres, teléfonos y
     * correos ENMASCARADOS. Es lo que se le recuerda en las preguntas
     * siguientes del hilo, para que el historial no reabra los datos reales.
     */
    maskedContent: text("masked_content"),
    /**
     * 038 (PR 2) — De dónde salen los datos de la respuesta: las consultas del
     * catálogo que corrieron (con sus parámetros y su resultado), cuáles citó
     * el modelo, los avisos de verificación y cuántas consultas y llamadas al
     * modelo costó (`AssistantMessageMeta`). NULL en las preguntas.
     */
    sources: jsonb("sources"),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("assistant_message_org_thread_idx").on(t.organizationId, t.threadId, t.createdAt),
    check("assistant_message_role_chk", sql`${t.role} in ('user', 'assistant')`),
    check("assistant_message_content_chk", sql`char_length(${t.content}) <= 20000`),
    check("assistant_message_masked_chk", sql`char_length(${t.maskedContent}) <= 20000`),
    // De la MISMA organización (patrón H6).
    foreignKey({
      name: "assistant_message_org_thread_fk",
      columns: [t.organizationId, t.threadId],
      foreignColumns: [assistantThread.organizationId, assistantThread.id],
    }).onDelete("cascade"),
  ]
);

/**
 * 038 (PR 3) — Análisis guardado por conversación (lo usa el asistente
 * interno). Se analiza UNA vez y se reutiliza mientras la conversación no
 * tenga mensajes nuevos (`message_count`). Categorías CERRADAS (CHECK); lo
 * que el modelo no sabe queda «no_se_sabe». `status = 'insufficient'`: sin
 * información suficiente (vacía, corta, solo multimedia, solo automáticos):
 * se marca sin llamar al modelo. El resultado «etiquetado» (la etapa del
 * lead ganada o perdida) se aplica al leer, no se guarda aquí.
 * ÚNICA puerta: `src/server/assistant/insights.ts`.
 */
export const conversationInsight = pgTable(
  "conversation_insight",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").notNull(),
    status: text("status", { enum: ["analyzed", "insufficient"] }).notNull(),
    insufficientReason: text("insufficient_reason"),
    /** Mensajes que tenía la conversación al analizarla: con más, se vuelve a analizar. */
    messageCount: integer("message_count").notNull(),
    outcome: text("outcome"),
    lossReason: text("loss_reason"),
    objection: text("objection"),
    advisorPerformance: text("advisor_performance"),
    confidence: text("confidence"),
    /** Resumen con los datos reales (lo ve el Propietario como fuente). */
    summary: text("summary"),
    /** El mismo resumen con fichas en vez de datos personales (lo que se le vuelve a dar al modelo). */
    summaryMasked: text("summary_masked"),
    /** Modelo que hizo el análisis (NULL si no hizo falta: sin información suficiente). */
    model: text("model"),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    analyzedAt: timestamp("analyzed_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("conversation_insight_org_conversation_uq").on(t.organizationId, t.conversationId),
    index("conversation_insight_org_analyzed_idx").on(t.organizationId, t.analyzedAt),
    check("conversation_insight_status_chk", sql`${t.status} in ('analyzed', 'insufficient')`),
    check(
      "conversation_insight_reason_chk",
      sql`${t.insufficientReason} is null or ${t.insufficientReason} in ('vacia', 'muy_corta', 'solo_multimedia', 'solo_automaticos', 'sin_mensajes_del_cliente')`
    ),
    check(
      "conversation_insight_outcome_chk",
      sql`${t.outcome} is null or ${t.outcome} in ('venta', 'perdida', 'en_curso', 'sin_respuesta', 'no_se_sabe')`
    ),
    check(
      "conversation_insight_loss_chk",
      sql`${t.lossReason} is null or ${t.lossReason} in ('precio', 'no_interesado', 'eligio_competencia', 'sin_respuesta', 'fuera_de_zona', 'sin_disponibilidad', 'otro', 'no_aplica', 'no_se_sabe')`
    ),
    check(
      "conversation_insight_objection_chk",
      sql`${t.objection} is null or ${t.objection} in ('precio', 'tiempo_entrega', 'confianza', 'forma_pago', 'caracteristicas', 'ninguna', 'otro', 'no_se_sabe')`
    ),
    check(
      "conversation_insight_advisor_chk",
      sql`${t.advisorPerformance} is null or ${t.advisorPerformance} in ('bueno', 'regular', 'malo', 'sin_asesor', 'no_se_sabe')`
    ),
    check("conversation_insight_confidence_chk", sql`${t.confidence} is null or ${t.confidence} in ('alta', 'media', 'baja')`),
    check("conversation_insight_count_chk", sql`${t.messageCount} >= 0`),
    check("conversation_insight_summary_chk", sql`char_length(${t.summary}) <= 500 and char_length(${t.summaryMasked}) <= 500`),
    // De la MISMA organización (patrón H6); se borra con su conversación.
    foreignKey({
      name: "conversation_insight_org_conversation_fk",
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [conversation.organizationId, conversation.id],
    }).onDelete("cascade"),
  ]
);

/* ============================================================
 * Mi número (046, migración 0057) — el WhatsApp de cada persona
 * ============================================================ */

/**
 * El «Mi número» de una persona de la organización: lo autoriza el
 * Propietario o un Coordinador (hasta `organization_module.mi_numero_max`) y
 * la persona lo vincula con su QR (`direct_connection.direct_number_id`).
 *
 * `kind`: `personal` = el número es de la persona: sus chats son SOLO suyos
 * y solo ELLA cambia los cuatro interruptores; `empresa` = un chip de la
 * empresa: el dueño y los coordinadores ven sus chats. Pasar de `personal`
 * a `empresa` necesita el OK del dueño (lo cuida el servidor, no la BD).
 *
 * Los cuatro interruptores nacen APAGADOS («aislado por defecto»):
 * - `share_clients`: aparece «Es cliente»; solo lo marcado pasa al CRM.
 * - `overlap_notice`: «También habla con…» en chats de cliente (parejo:
 *   apagado tampoco ve los avisos de otros).
 * - `allow_view_requests`: otros pueden PEDIR ver un chat de cliente.
 * - `ai_replies`: la IA contesta por este número (solo chats de cliente).
 *
 * `revoked_at`: la persona se fue o se le quitó el número; la fila se queda
 * mientras tenga chats de cliente (que pasan a otra persona).
 */
export const directNumber = pgTable(
  "direct_number",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** La persona dueña. NO ACTION: no se borra a alguien con un número vivo. */
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    kind: text("kind", { enum: ["personal", "empresa"] }).notNull().default("personal"),
    /** Nombre para mostrar («Número de Ana»); NULL = el de la persona. */
    label: text("label"),
    shareClients: boolean("share_clients").notNull().default(false),
    overlapNotice: boolean("overlap_notice").notNull().default(false),
    allowViewRequests: boolean("allow_view_requests").notNull().default(false),
    aiReplies: boolean("ai_replies").notNull().default(false),
    /**
     * 047 (0060) — quinto interruptor: la IA PROPIA del dueño (conector de
     * IA) puede leer y contestar los chats que marcó «Es cliente». Los
     * privados nunca. Apagado; solo el dueño lo cambia en un número personal.
     */
    aiConnector: boolean("ai_connector").notNull().default(false),
    /** 0061: los chats NUEVOS de este número nacen «Es cliente» (requiere `share_clients`). */
    clientByDefault: boolean("client_by_default").notNull().default(false),
    /** Aviso aceptado por la persona al vincular (privacidad, bloqueos, salida). */
    noticeAcceptedAt: timestamp("notice_accepted_at"),
    authorizedBy: text("authorized_by").references(() => user.id, { onDelete: "set null" }),
    revokedAt: timestamp("revoked_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // Un número vivo por persona; uno revocado no estorba para darle otro.
    uniqueIndex("direct_number_org_user_uq").on(t.organizationId, t.userId).where(sql`${t.revokedAt} is null`),
    unique("direct_number_org_id_uq").on(t.organizationId, t.id),
    check("direct_number_kind_chk", sql`${t.kind} in ('personal', 'empresa')`),
    check("direct_number_label_chk", sql`${t.label} is null or char_length(${t.label}) between 1 and 60`),
  ]
);

/**
 * 046 — Permisos para VER un chat de «Mi número» que no es tuyo: la
 * solicitud (`pending`) y su respuesta. Solo lectura, de un chat, y se
 * retira cuando el dueño quiera (`revoked`). Solo existe para chats de
 * cliente y si el dueño permite solicitudes (lo cuida el servidor).
 */
export const conversationAccess = pgTable(
  "conversation_access",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").notNull(),
    /** Quién quiere ver (o ya puede ver) el chat. */
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["pending", "granted", "rejected", "revoked"] }).notNull().default("pending"),
    requestedAt: timestamp("requested_at").notNull().defaultNow(),
    decidedAt: timestamp("decided_at"),
    decidedBy: text("decided_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    // Una solicitud viva (pendiente o concedida) por persona y chat.
    uniqueIndex("conversation_access_live_uq")
      .on(t.conversationId, t.userId)
      .where(sql`${t.status} in ('pending', 'granted')`),
    index("conversation_access_org_user_idx").on(t.organizationId, t.userId),
    check("conversation_access_status_chk", sql`${t.status} in ('pending', 'granted', 'rejected', 'revoked')`),
    foreignKey({
      name: "conversation_access_org_conversation_fk",
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [conversation.organizationId, conversation.id],
    }).onDelete("cascade"),
  ]
);

/**
 * 046 — «Quién ha visto tus chats»: cada vez que alguien abre con permiso un
 * chat de «Mi número» que no es suyo. Lo lee el dueño del número.
 */
export const conversationAccessLog = pgTable(
  "conversation_access_log",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    viewedAt: timestamp("viewed_at").notNull().defaultNow(),
  },
  (t) => [
    index("conversation_access_log_conversation_idx").on(t.organizationId, t.conversationId, t.viewedAt),
    foreignKey({
      name: "conversation_access_log_org_conversation_fk",
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [conversation.organizationId, conversation.id],
    }).onDelete("cascade"),
  ]
);

/**
 * Motivos de pérdida editables del Pipeline. `key` es lo que se guarda en
 * `lead_stage_event.loss_reason` (estable: los seis de siempre conservan su
 * clave; los nuevos nacen como `m_xxxx`). Editar el nombre cambia cómo se ve
 * en todo el historial; «quitar» solo lo archiva (`active = false`), así que
 * lo ya registrado sigue teniendo nombre. Una organización sin filas usa los
 * seis por defecto (se siembran la primera vez que se leen).
 */
export const lossReason = pgTable(
  "loss_reason",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    position: integer("position").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("loss_reason_org_key_uq").on(t.organizationId, t.key),
    index("loss_reason_org_pos_idx").on(t.organizationId, t.position),
    check("loss_reason_label_chk", sql`char_length(${t.label}) between 1 and 60`),
  ]
);

/**
 * Respuestas rápidas: mensajes que el equipo guarda en Ajustes y manda desde
 * el chat con el botón del rayo o escribiendo `/atajo` (Empresa y Mi número).
 * `shortcut` es único por organización (minúsculas, sin espacios). `body`
 * puede llevar `{nombre}` (el primer nombre del contacto al insertarla).
 */
export const quickReply = pgTable(
  "quick_reply",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    shortcut: text("shortcut").notNull(),
    body: text("body").notNull(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("quick_reply_org_shortcut_uq").on(t.organizationId, t.shortcut),
    check("quick_reply_shortcut_chk", sql`${t.shortcut} ~ '^[a-z0-9_-]{1,30}$'`),
    check("quick_reply_body_chk", sql`char_length(${t.body}) between 1 and 4096`),
  ]
);

/* ============================================================
 * Conector de IA (047, migración 0060) — la IA de cada persona
 * ============================================================ */

/**
 * Lo que decide el Propietario: si su equipo puede conectar su IA, qué roles
 * (el Propietario siempre puede) y cuántos mensajes al día puede mandar la IA
 * de cada persona. Sin fila = apagado. Además hace falta el complemento
 * `organization_module.conector_ia`.
 */
export const aiConnectorSettings = pgTable(
  "ai_connector_settings",
  {
    organizationId: text("organization_id")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    /** Roles que pueden conectar su IA además del Propietario. */
    allowedRoles: text("allowed_roles").array().notNull().default(sql`'{}'::text[]`),
    /** Mensajes a clientes por persona en 24 h (0 = la IA solo lee). */
    dailyMessageLimit: integer("daily_message_limit").notNull().default(100),
    /**
     * PR 6 «Funciones avanzadas» (APAGADAS): exportar/importar contactos,
     * preparar campañas, etiquetas, agentes y algunos ajustes. El Propietario
     * siempre; el Coordinador solo si está en `advanced_roles`. Nunca el Asesor.
     */
    advancedEnabled: boolean("advanced_enabled").notNull().default(false),
    advancedRoles: text("advanced_roles").array().notNull().default(sql`'{}'::text[]`),
    advancedAreas: text("advanced_areas").array().notNull().default(sql`'{}'::text[]`),
    /** Sin esto la IA deja la campaña LISTA y una persona la lanza con un clic. */
    advancedLaunchCampaigns: boolean("advanced_launch_campaigns").notNull().default(false),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    check("ai_connector_settings_roles_chk", sql`${t.allowedRoles} <@ array['coordinador', 'asesor']::text[]`),
    check("ai_connector_settings_limit_chk", sql`${t.dailyMessageLimit} between 0 and 1000`),
    check("ai_connector_settings_advanced_roles_chk", sql`${t.advancedRoles} <@ array['coordinador']::text[]`),
    check(
      "ai_connector_settings_advanced_areas_chk",
      sql`${t.advancedAreas} <@ array['contacts', 'campaigns', 'tags', 'agents', 'settings']::text[]`
    ),
  ]
);

/**
 * Una IA conectada por una persona («Claude de Ana»). Actúa SIEMPRE como esa
 * persona: mismos permisos y mismo alcance. `kind`: `oauth` = la conectó
 * Claude, ChatGPT u otra app con «Iniciar sesión»; `key` = llave personal
 * pegada a mano (n8n, Cursor). Nunca se borra: se revoca (la bitácora y los
 * mensajes la siguen nombrando).
 */
export const aiConnection = pgTable(
  "ai_connection",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["oauth", "key"] }).notNull(),
    name: text("name").notNull(),
    /**
     * 047 PR 4 — Cómo se llama esta IA en el equipo («Joe»), opcional: es lo
     * que dice la burbuja de lo que envía. NULL = «Asistente».
     */
    assistantName: text("assistant_name"),
    /** OAuth: el `client_id` de la app (una URL con CIMD o el de registro). */
    clientId: text("client_id"),
    /** `read` = solo leer; `write` = además actuar (enviar, etiquetar…). */
    scopes: text("scopes").array().notNull().default(sql`'{read}'::text[]`),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at"),
    revokedAt: timestamp("revoked_at"),
    revokedBy: text("revoked_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    index("ai_connection_org_user_idx").on(t.organizationId, t.userId),
    unique("ai_connection_org_id_uq").on(t.organizationId, t.id),
    check("ai_connection_kind_chk", sql`${t.kind} in ('oauth', 'key')`),
    check("ai_connection_name_chk", sql`char_length(${t.name}) between 1 and 80`),
    check(
      "ai_connection_assistant_name_chk",
      sql`${t.assistantName} is null or char_length(${t.assistantName}) between 1 and 30`
    ),
    check(
      "ai_connection_scopes_chk",
      sql`${t.scopes} <@ array['read', 'write']::text[] and 'read' = any(${t.scopes})`
    ),
  ]
);

/**
 * Las llaves de una conexión. Solo se guarda el SHA-256 (32 bytes
 * aleatorios). `access` caduca en 1 h y `refresh` en 30 días (OAuth); `key`
 * no caduca (llave personal). La busca por hash el pool de sistema: es lo
 * que dice de qué organización y persona es la llamada.
 */
export const aiToken = pgTable(
  "ai_token",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    connectionId: text("connection_id").notNull(),
    kind: text("kind", { enum: ["access", "refresh", "key"] }).notNull(),
    tokenHash: text("token_hash").notNull(),
    /** Los primeros caracteres, para reconocer una llave personal en la lista. */
    tokenPrefix: text("token_prefix").notNull(),
    expiresAt: timestamp("expires_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    revokedAt: timestamp("revoked_at"),
  },
  (t) => [
    uniqueIndex("ai_token_hash_uq").on(t.tokenHash),
    index("ai_token_connection_idx").on(t.organizationId, t.connectionId),
    foreignKey({
      columns: [t.organizationId, t.connectionId],
      foreignColumns: [aiConnection.organizationId, aiConnection.id],
      name: "ai_token_connection_fk",
    }).onDelete("cascade"),
    check("ai_token_kind_chk", sql`${t.kind} in ('access', 'refresh', 'key')`),
    check("ai_token_expiry_chk", sql`(${t.kind} = 'key') = (${t.expiresAt} is null)`),
  ]
);

/**
 * Código de un solo uso del «Iniciar sesión» OAuth (PKCE S256): nace cuando
 * la persona acepta en la pantalla de Dashfort y se cambia por llaves en
 * menos de 10 minutos. Solo el hash.
 */
export const aiOauthCode = pgTable(
  "ai_oauth_code",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    clientId: text("client_id").notNull(),
    clientName: text("client_name").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    codeChallenge: text("code_challenge").notNull(),
    /** RFC 8707: la dirección del conector para la que vale la llave. */
    resource: text("resource").notNull(),
    scopes: text("scopes").array().notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    usedAt: timestamp("used_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("ai_oauth_code_hash_uq").on(t.codeHash),
    index("ai_oauth_code_org_user_idx").on(t.organizationId, t.userId),
    check("ai_oauth_code_scopes_chk", sql`${t.scopes} <@ array['read', 'write']::text[]`),
  ]
);

/**
 * Apps de IA registradas por registro dinámico (RFC 7591, para las que aún
 * no usan CIMD). Tabla de PLATAFORMA: el registro ocurre antes de saber de
 * qué organización es la persona. Sin RLS y solo el pool de sistema
 * (SOLO_SISTEMA en scripts/migrate.mjs).
 */
export const aiOauthClient = pgTable(
  "ai_oauth_client",
  {
    clientId: text("client_id").primaryKey(),
    clientName: text("client_name").notNull(),
    redirectUris: text("redirect_uris").array().notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at"),
  },
  (t) => [check("ai_oauth_client_name_chk", sql`char_length(${t.clientName}) between 1 and 100`)]
);

/**
 * 047 — Enlace de subida de un solo uso: la IA conectada prepara a dónde van
 * los archivos (etiquetas, «Envío en chat», «Lectura IA» y su grupo) y la
 * persona los sube en el CRM. Solo lo abre quien lo pidió, con su sesión; se
 * guarda el SHA-256 del enlace, vence y se usa una vez.
 */
export const aiUploadLink = pgTable(
  "ai_upload_link",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    connectionId: text("connection_id"),
    tokenHash: text("token_hash").notNull(),
    /** Lo que la IA dice que va aquí («Los 19 planes de la UG»). */
    note: text("note"),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    inChat: boolean("in_chat").notNull().default(true),
    rag: boolean("rag").notNull().default(false),
    /** Grupo de documentos de la «Lectura IA»; NULL = General. */
    ragGroupId: text("rag_group_id"),
    expiresAt: timestamp("expires_at").notNull(),
    usedAt: timestamp("used_at"),
    /** Las entradas de la Biblioteca que se crearon al usarlo. */
    entryIds: text("entry_ids").array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("ai_upload_link_hash_uq").on(t.tokenHash),
    index("ai_upload_link_user_idx").on(t.organizationId, t.userId),
    check("ai_upload_link_destino_chk", sql`${t.inChat} or ${t.rag}`),
  ]
);

/**
 * «Qué hizo tu IA»: cada herramienta que usó la IA de una persona, con su
 * resultado. Nunca el texto de un mensaje ni datos del cliente: solo qué,
 * cuándo, sobre qué chat o contacto y un resumen corto. También es lo que
 * cuenta el tope diario de mensajes (`tool = 'send_message'`, `ok`).
 */
export const aiActionLog = pgTable(
  "ai_action_log",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    connectionId: text("connection_id"),
    tool: text("tool").notNull(),
    outcome: text("outcome", { enum: ["ok", "denied", "limited", "error"] }).notNull(),
    conversationId: text("conversation_id"),
    contactId: text("contact_id"),
    summary: text("summary"),
    at: timestamp("at").notNull().defaultNow(),
  },
  (t) => [
    index("ai_action_log_org_at_idx").on(t.organizationId, t.at),
    index("ai_action_log_org_user_at_idx").on(t.organizationId, t.userId, t.at),
    check("ai_action_log_outcome_chk", sql`${t.outcome} in ('ok', 'denied', 'limited', 'error')`),
    check("ai_action_log_tool_chk", sql`${t.tool} ~ '^[a-z_]{1,40}$'`),
    check("ai_action_log_summary_chk", sql`${t.summary} is null or char_length(${t.summary}) <= 200`),
  ]
);

/** DF-05: función y modelo conservados por separado, sin reescribir historia. */
export const aiUsageModel = pgTable("ai_usage_model", {
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  period: text("period").notNull(),
  kind: text("kind").notNull(),
  model: text("model").notNull(),
  turns: integer("turns").notNull().default(0),
  promptTokens: integer("prompt_tokens").notNull().default(0),
  completionTokens: integer("completion_tokens").notNull().default(0),
  costUsd: numeric("cost_usd", { precision: 14, scale: 6 }).notNull().default("0"),
}, (t) => [primaryKey({ columns: [t.organizationId, t.period, t.kind, t.model] })]);

/**
 * 0070 — Modelos de IA por defecto de la INSTANCIA y de cada PLAN, más la
 * meta de gasto de la plataforma. Tabla de PLATAFORMA (sin organización),
 * solo pool de sistema. `scope`: 'instance' (los «Modelos de Dashfort»,
 * encima de las variables de entorno) o el plan ('esencial' | 'pro' |
 * 'ultra'). NULL en una columna = hereda (plan → instancia → entorno).
 * Prioridad al responder: empresa (`ai_quota`) > plan > instancia > entorno.
 * Única puerta: `src/server/ai-settings/`.
 */
export const platformAiDefaults = pgTable(
  "platform_ai_defaults",
  {
    scope: text("scope").primaryKey(),
    agentModel: text("agent_model"),
    agentEffort: text("agent_effort"),
    creatorModel: text("creator_model"),
    creatorEffort: text("creator_effort"),
    assistantModel: text("assistant_model"),
    /** Solo planes: tope mensual de IA en USD de las empresas de ese plan. */
    monthlyUsdLimit: numeric("monthly_usd_limit", { precision: 12, scale: 4 }),
    /** Solo 'instance': meta de gasto mensual y créditos de la plataforma. */
    budgetMonthlyUsd: numeric("budget_monthly_usd", { precision: 12, scale: 4 }),
    creditsUsd: numeric("credits_usd", { precision: 12, scale: 4 }),
    creditsSince: text("credits_since"),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    check("platform_ai_defaults_scope_chk", sql`${t.scope} in ('instance', 'inicio', 'esencial', 'pro', 'ultra')`),
    check("platform_ai_defaults_agent_effort_chk", sql`${t.agentEffort} is null or ${t.agentEffort} in ('none', 'low', 'medium', 'high')`),
    check("platform_ai_defaults_creator_effort_chk", sql`${t.creatorEffort} is null or ${t.creatorEffort} in ('none', 'low', 'medium', 'high')`),
    check("platform_ai_defaults_usd_chk", sql`${t.monthlyUsdLimit} is null or ${t.monthlyUsdLimit} >= 0`),
    check("platform_ai_defaults_since_chk", sql`${t.creditsSince} is null or ${t.creditsSince} ~ '^[0-9]{4}-[0-9]{2}-01$'`),
  ]
);

/**
 * 0073 — Catálogo de planes (nombre, precio en MXN, qué incluye) que edita el
 * administrador de plataforma. Tabla de PLATAFORMA (sin organización), solo
 * pool de sistema. Cada columna NULL = el valor de fábrica de
 * `src/lib/plan-catalog.ts`. Única puerta: `src/server/plan-catalog/`.
 */
export const platformPlanCatalog = pgTable(
  "platform_plan_catalog",
  {
    scope: text("scope").primaryKey(),
    name: text("name"),
    tagline: text("tagline"),
    priceMonthlyMxn: integer("price_monthly_mxn"),
    priceYearlyMxn: integer("price_yearly_mxn"),
    implementationFeeMxn: integer("implementation_fee_mxn"),
    peopleLimit: integer("people_limit"),
    storageGb: integer("storage_gb"),
    features: jsonb("features").$type<string[]>(),
    recommended: boolean("recommended"),
    /**
     * 0078 (048) — Qué módulos trae el plan (los 13 interruptores de /platform,
     * claves de `PLATFORM_MODULE_TOGGLES`). NULL = los de fábrica de
     * `src/lib/modules/registry.ts` (`FACTORY_PLAN_PROFILES`).
     */
    modules: jsonb("modules").$type<Record<string, boolean>>(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [check("platform_plan_catalog_scope_chk", sql`${t.scope} in ('inicio', 'esencial', 'pro', 'ultra')`)]
);

/**
 * 0077 — Ajustes de la PLATAFORMA (sin organización), clave → valor. Hoy solo
 * `contact_whatsapp`: el número que el cliente ve en «¿Necesitas más?». Solo
 * pool de sistema; ÚNICA puerta `src/server/plan-catalog/store.ts`.
 */
export const platformSetting = pgTable(
  "platform_setting",
  {
    key: text("key", { enum: ["contact_whatsapp"] }).primaryKey(),
    value: text("value"),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    check("platform_setting_key_chk", sql`${t.key} in ('contact_whatsapp')`),
    check("platform_setting_value_chk", sql`${t.value} is null or length(${t.value}) <= 200`),
  ]
);

/**
 * 0078 (048) — Cobro a mano mientras no hay pasarela: prueba gratis con fecha
 * de fin, «pagado hasta», días de gracia y la IA extra del mes
 * («restablecer IA»: `ai_bonus_usd` vale solo en `ai_bonus_month`). Sin fila
 * = la organización no lleva cobro desde Plataforma y opera como siempre.
 * Lo escribe solo el administrador de plataforma; ÚNICA puerta
 * `src/server/billing/store.ts`. Reglas puras en `src/lib/billing.ts`.
 */
export const organizationBilling = pgTable(
  "organization_billing",
  {
    organizationId: text("organization_id")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    trialEndsAt: timestamp("trial_ends_at"),
    paidUntil: timestamp("paid_until"),
    graceDays: integer("grace_days").notNull().default(5),
    aiBonusUsd: numeric("ai_bonus_usd", { precision: 12, scale: 4 }),
    aiBonusMonth: text("ai_bonus_month"),
    note: text("note"),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    check("organization_billing_grace_chk", sql`${t.graceDays} between 0 and 60`),
    check("organization_billing_bonus_chk", sql`${t.aiBonusUsd} is null or ${t.aiBonusUsd} >= 0`),
    check("organization_billing_bonus_month_chk", sql`${t.aiBonusMonth} is null or ${t.aiBonusMonth} ~ '^[0-9]{4}-[0-9]{2}$'`),
    check("organization_billing_note_chk", sql`${t.note} is null or char_length(${t.note}) <= 500`),
  ]
);

/** 0078 (048) — Bitácora de pagos y extras registrados a mano en Plataforma. */
export const organizationPayment = pgTable(
  "organization_payment",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["plan", "ai_reset", "extra_person", "extra_storage", "onboarding", "other"] }).notNull(),
    amountMxn: integer("amount_mxn").notNull().default(0),
    months: integer("months"),
    quantity: integer("quantity").notNull().default(1),
    note: text("note"),
    paidAt: timestamp("paid_at").notNull().defaultNow(),
    recordedBy: text("recorded_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("organization_payment_org_idx").on(t.organizationId, t.paidAt.desc()),
    check(
      "organization_payment_kind_chk",
      sql`${t.kind} in ('plan', 'ai_reset', 'extra_person', 'extra_storage', 'onboarding', 'other')`
    ),
    check("organization_payment_amount_chk", sql`${t.amountMxn} between 0 and 10000000`),
    check("organization_payment_months_chk", sql`${t.months} is null or ${t.months} between 1 and 36`),
    check("organization_payment_quantity_chk", sql`${t.quantity} between 1 and 100`),
    check("organization_payment_note_chk", sql`${t.note} is null or char_length(${t.note}) <= 300`),
  ]
);

/**
 * 0078 (048) — Interruptores de emergencia para TODAS las organizaciones a la
 * vez (por ejemplo, apagar campañas si Meta tiene un problema). Tabla de
 * PLATAFORMA, solo pool de sistema; ÚNICA puerta `src/server/platform-controls/`.
 */
export const platformKillSwitch = pgTable(
  "platform_kill_switch",
  {
    key: text("key", { enum: ["ai", "campaigns", "direct_send"] }).primaryKey(),
    active: boolean("active").notNull().default(false),
    reason: text("reason"),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    check("platform_kill_switch_key_chk", sql`${t.key} in ('ai', 'campaigns', 'direct_send')`),
    check("platform_kill_switch_reason_chk", sql`${t.reason} is null or char_length(${t.reason}) <= 300`),
  ]
);

/**
 * 0078 (048) — Aviso a todos los clientes (franja de mantenimiento o
 * novedades). Vigente = sin `ended_at`, ya empezó y no ha pasado `ends_at`.
 * Tabla de PLATAFORMA, solo pool de sistema.
 */
export const platformBroadcast = pgTable(
  "platform_broadcast",
  {
    id: text("id").primaryKey(),
    message: text("message").notNull(),
    level: text("level", { enum: ["info", "warning"] }).notNull().default("info"),
    startsAt: timestamp("starts_at").notNull().defaultNow(),
    endsAt: timestamp("ends_at"),
    endedAt: timestamp("ended_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    check("platform_broadcast_level_chk", sql`${t.level} in ('info', 'warning')`),
    check("platform_broadcast_message_chk", sql`char_length(${t.message}) between 1 and 300`),
  ]
);

/**
 * 0070 — Precio de cada MODELO (USD por millón de tokens de entrada y de
 * salida) para estimar el costo de cada llamada y el tope en dólares. Sin
 * fila, vale la lista conocida del código (`KNOWN_PRICES`). Tabla de
 * PLATAFORMA, solo pool de sistema.
 */
export const platformAiModelPrice = pgTable(
  "platform_ai_model_price",
  {
    model: text("model").primaryKey(),
    inputUsdPerMtok: numeric("input_usd_per_mtok", { precision: 12, scale: 6 }).notNull(),
    outputUsdPerMtok: numeric("output_usd_per_mtok", { precision: 12, scale: 6 }).notNull(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    check("platform_ai_model_price_positive_chk", sql`${t.inputUsdPerMtok} >= 0 and ${t.outputUsdPerMtok} >= 0`),
  ]
);

/**
 * 051 (0084) — Stripe del propio negocio: la llave secreta y el secreto del
 * webhook, CIFRADOS (puerta única `src/server/credentials/`). Hacia fuera solo
 * salen los últimos 4 de la llave.
 */
export const stripeCredentials = pgTable(
  "stripe_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountId: text("account_id"),
    accountName: text("account_name"),
    livemode: boolean("livemode").notNull().default(false),
    secretCipher: text("secret_cipher").notNull(),
    secretIv: text("secret_iv").notNull(),
    secretTag: text("secret_tag").notNull(),
    secretLast4: text("secret_last4").notNull(),
    webhookEndpointId: text("webhook_endpoint_id"),
    webhookConfiguredAt: timestamp("webhook_configured_at"),
    webhookReceivedAt: timestamp("webhook_received_at"),
    webhookSecretCipher: text("webhook_secret_cipher"),
    webhookSecretIv: text("webhook_secret_iv"),
    webhookSecretTag: text("webhook_secret_tag"),
    keyVersion: integer("key_version").notNull().default(1),
    status: text("status", { enum: ["connected", "error"] }).notNull().default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("stripe_credentials_org_uq").on(t.organizationId)]
);

/** 051 — Un link de pago de Dashfort (`/pagar/<token>`). */
export const paymentLink = pgTable(
  "payment_link",
  {
    stripeAccount: text("stripe_account"),
    stripeLive: boolean("stripe_live"),
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    kind: text("kind", { enum: ["one_time", "monthly"] }).notNull().default("one_time"),
    concept: text("concept").notNull(),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("MXN"),
    contactId: text("contact_id"),
    conversationId: text("conversation_id"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    active: boolean("active").notNull().default(true),
    /** Reserva durable para una única sesión activa de un pago único. */
    checkoutGeneration: integer("checkout_generation").notNull().default(0),
    checkoutStartedAt: timestamp("checkout_started_at"),
    checkoutSessionId: text("checkout_session_id"),
    /** Sesiones de Stripe distintas (no clics, ni cobros confirmados). */
    opens: integer("opens").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("payment_link_org_id_uq").on(t.organizationId, t.id),
    foreignKey({
      name: "payment_link_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("set null"),
    foreignKey({
      name: "payment_link_org_conversation_fk",
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [conversation.organizationId, conversation.id],
    }).onDelete("set null"),
    uniqueIndex("payment_link_token_uq").on(t.token),
    index("payment_link_org_created_idx").on(t.organizationId, t.createdAt),
    check("payment_link_kind_chk", sql`${t.kind} in ('one_time', 'monthly')`),
    check("payment_link_amount_chk", sql`${t.amountCents} between 1000 and 100000000`),
    check("payment_link_concept_chk", sql`char_length(${t.concept}) between 1 and 120`),
  ]
);

/** 051 — Un cobro abierto en Stripe (Checkout Session) desde un link. */
export const paymentCheckout = pgTable(
  "payment_checkout",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    linkId: text("link_id").notNull(),
    stripeAccount: text("stripe_account"),
    stripeLive: boolean("stripe_live"),
    intentId: text("intent_id"),
    fee: integer("fee"),
    net: integer("net"),
    stripeSessionId: text("stripe_session_id").notNull(),
    stripeUrl: text("stripe_url"),
    /** Solo Stripe puede comprobar que una sesión vencida no puede liquidarse. */
    retiredAt: timestamp("retired_at"),
    /** open: abierto · awaiting: ficha OXXO / SPEI emitida · paid · failed · expired. */
    status: text("status", { enum: ["open", "awaiting", "paid", "failed", "expired"] }).notNull().default("open"),
    method: text("method"),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("MXN"),
    customerEmail: text("customer_email"),
    expiresAt: timestamp("expires_at"),
    paidAt: timestamp("paid_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "payment_checkout_org_link_fk",
      columns: [t.organizationId, t.linkId],
      foreignColumns: [paymentLink.organizationId, paymentLink.id],
    }).onDelete("cascade"),
    uniqueIndex("payment_checkout_session_uq").on(t.organizationId, t.stripeSessionId),
    index("payment_checkout_link_idx").on(t.linkId, t.createdAt),
    check("payment_checkout_status_chk", sql`${t.status} in ('open', 'awaiting', 'paid', 'failed', 'expired')`),
  ]
);

/** 051 — Una suscripción mensual de Stripe que nació de un link. */
export const paymentSubscription = pgTable(
  "payment_subscription",
  {
    stripeAccount: text("stripe_account"),
    stripeLive: boolean("stripe_live"),
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    linkId: text("link_id"),
    stripeSubscriptionId: text("stripe_subscription_id").notNull(),
    revision: integer("revision").notNull().default(0),
    status: text("status").notNull(),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("MXN"),
    customerEmail: text("customer_email"),
    currentPeriodEnd: timestamp("current_period_end"),
    canceledAt: timestamp("canceled_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "payment_subscription_org_link_fk",
      columns: [t.organizationId, t.linkId],
      foreignColumns: [paymentLink.organizationId, paymentLink.id],
    }).onDelete("set null"),
    uniqueIndex("payment_subscription_stripe_uq").on(t.organizationId, t.stripeSubscriptionId),
    check("payment_subscription_status_chk", sql`char_length(${t.status}) between 1 and 40`),
  ]
);

/**
 * 053 — Un formulario web de Dashfort (`/f/<token>`): lo arma el negocio y
 * cada envío entra como contacto + lead. `fields` son las preguntas extra
 * (nombre y WhatsApp van siempre); la forma exacta la valida `src/lib/forms.ts`.
 */
export const webForm = pgTable(
  "web_form",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    name: text("name").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    fields: jsonb("fields").notNull().$type<unknown[]>().default(sql`'[]'::jsonb`),
    buttonText: text("button_text").notNull().default("Enviar"),
    successMessage: text("success_message").notNull().default("¡Gracias! Te contactamos muy pronto."),
    /** Texto de la casilla de consentimiento; NULL = sin casilla (no cambia el consentimiento). */
    consentText: text("consent_text"),
    /** Etapa donde cae el lead; NULL = la primera etapa abierta. Sin FK: si la etapa se borra, se usa la primera. */
    stageId: text("stage_id"),
    source: text("source", { enum: ["anuncio", "organico", "referido", "conocido", "otro"] }).notNull().default("otro"),
    active: boolean("active").notNull().default(true),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("web_form_org_id_uq").on(t.organizationId, t.id),
    uniqueIndex("web_form_token_uq").on(t.token),
    index("web_form_org_created_idx").on(t.organizationId, t.createdAt),
  ]
);

/** 053 — Un envío de un formulario web: lo que la persona respondió y el contacto que quedó. */
export const formSubmission = pgTable(
  "form_submission",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    formId: text("form_id").notNull(),
    contactId: text("contact_id"),
    answers: jsonb("answers").notNull().$type<Record<string, string>>(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "form_submission_org_form_fk",
      columns: [t.organizationId, t.formId],
      foreignColumns: [webForm.organizationId, webForm.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "form_submission_org_contact_fk",
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("set null"),
    index("form_submission_form_idx").on(t.organizationId, t.formId, t.createdAt),
  ]
);

/** Contactos → Importar. Los datos de cada fila solo viven dentro del sobre AES-GCM. */
export const contactImportJob = pgTable(
  "contact_import_job",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    actorUserId: text("actor_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    requestId: text("request_id").notNull(),
    status: text("status").$type<ImportStatus>().notNull().default("queued"),
    counts: jsonb("counts").$type<ImportCounts>().notNull(),
    payload: jsonb("payload").$type<{ cipher: string; iv: string; tag: string; keyVersion: number }>(),
    attempt: integer("attempt").notNull().default(0),
    availableAt: timestamp("available_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    expiresAt: timestamp("expires_at").notNull(),
  },
  (t) => [
    check("contact_import_status_chk", sql`${t.status} in ('queued','contacts','tags','pipeline','retry','done','failed')`),
    unique("contact_import_request_uq").on(t.organizationId, t.actorUserId, t.requestId),
    uniqueIndex("contact_import_active_uq").on(t.organizationId, t.actorUserId).where(sql`${t.status} not in ('done','failed')`),
    index("contact_import_due_idx").on(t.availableAt).where(sql`${t.status} not in ('done','failed')`),
    index("contact_import_expiry_idx").on(t.expiresAt),
  ]
);

export const speiProfile = pgTable(
  "spei_profile",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    livemode: boolean("livemode").notNull(),
    contactId: text("contact_id").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    customerId: text("customer_id"),
    tokenHash: text("token_hash"),
    tokenCipher: text("token_cipher"),
    tokenIv: text("token_iv"),
    tokenTag: text("token_tag"),
    keyVersion: integer("key_version").notNull().default(1),
    balance: bigint("balance", { mode: "number" }),
    syncedAt: timestamp("synced_at"),
    enabled: boolean("enabled").notNull(),
    creator: text("creator").notNull(),
  },
  (t) => [
    index("spei_profile_contact").on(t.organizationId, t.contactId, t.createdAt),
    foreignKey({
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("no action"),
    unique().on(t.organizationId, t.accountId, t.livemode, t.contactId),
    unique().on(t.tokenHash),
    unique().on(t.organizationId, t.accountId, t.livemode, t.customerId),
  ],
);

export const speiEntry = pgTable(
  "spei_entry",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    livemode: boolean("livemode").notNull(),
    contactId: text("contact_id").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    sourceId: text("source_id").notNull(),
    kind: text("kind").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    intentId: text("intent_id"),
    transactionAt: timestamp("transaction_at").notNull(),
  },
  (t) => [
    index("spei_entry_contact").on(t.organizationId, t.contactId, t.createdAt),
    foreignKey({
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("no action"),
    unique().on(t.organizationId, t.accountId, t.livemode, t.sourceId),
  ],
);

export const speiOrder = pgTable(
  "spei_order",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    livemode: boolean("livemode").notNull(),
    contactId: text("contact_id").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    reference: text("reference").notNull(),
    remaining: integer("remaining"),
    revision: integer("revision").notNull().default(0),
    amount: integer("amount").notNull(),
    actor: text("actor").notNull(),
    intentId: text("intent_id"),
    status: text("status").notNull(),
    fee: integer("fee"),
    net: integer("net"),
    availableAt: timestamp("available_at"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("spei_order_contact").on(t.organizationId, t.contactId, t.createdAt),
    foreignKey({
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("no action"),
    unique().on(t.organizationId, t.accountId, t.livemode, t.reference),
    unique().on(t.organizationId, t.accountId, t.livemode, t.intentId),
    check("spei_order_amount_check", sql`${t.amount} between 1000 and 99999999`),
  ],
);

export const speiAudit = pgTable(
  "spei_audit",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    livemode: boolean("livemode").notNull(),
    contactId: text("contact_id").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    resource: text("resource").notNull(),
  },
  (t) => [
    index("spei_audit_contact").on(t.organizationId, t.contactId, t.createdAt),
    foreignKey({
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contact.organizationId, contact.id],
    }).onDelete("no action"),
  ],
);
