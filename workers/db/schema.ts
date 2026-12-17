/**
 * The whole D1 schema. Drizzle Kit diffs this file to write migrations/*.sql, which
 * `cf d1 migrations apply` runs; never use drizzle-kit migrate or push.
 *
 * Tables up to 0005 are the hand-written baseline and must match those migrations exactly.
 * The Better Auth tables follow `npx @better-auth/cli generate --config auth.cli.ts`.
 */
import { sql } from 'drizzle-orm';
import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;

// ---------------------------------------------------------------- accounts (Better Auth)

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).default(false).notNull(),
  image: text('image'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).default(nowMs).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .default(nowMs)
    .$onUpdate(() => new Date())
    .notNull(),
  // admin plugin
  role: text('role'),
  banned: integer('banned', { mode: 'boolean' }).default(false),
  banReason: text('ban_reason'),
  banExpires: integer('ban_expires', { mode: 'timestamp_ms' }),
});

// The CLI names this table "session" when the admin plugin is on, ignoring modelName.
export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).default(nowMs).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .$onUpdate(() => new Date())
      .notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // admin plugin
    impersonatedBy: text('impersonated_by'),
    /** 'client' (PWA, 90 days) or 'admin' (dashboard, 12 h from creation). */
    kind: text('kind').notNull().default('client'),
  },
  (table) => [index('sessions_user_id_idx').on(table.userId)]
);

export const accounts = sqliteTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
    refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
    scope: text('scope'),
    password: text('password'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).default(nowMs).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index('accounts_user_id_idx').on(table.userId)]
);

export const verifications = sqliteTable(
  'verifications',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).default(nowMs).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .default(nowMs)
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index('verifications_identifier_idx').on(table.identifier)]
);

/**
 * One-time invitations and admin-issued password resets: a link token and a short code,
 * both stored as sha256 hex. Emails are stored lowercased.
 */
export const invites = sqliteTable(
  'invites',
  {
    id: text('id').primaryKey(),
    purpose: text('purpose').notNull().default('invite'),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role').notNull().default('user'),
    tokenHash: text('token_hash').notNull().unique(),
    codeHash: text('code_hash').notNull().unique(),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    usedAt: integer('used_at'),
  },
  (table) => [index('idx_invites_email').on(table.email)]
);

// ---------------------------------------------------------------- push (baseline 0001–0005)

export const devices = sqliteTable(
  'devices',
  {
    id: text('id').primaryKey(),
    deviceKey: text('device_key').notNull().unique(),
    name: text('name').notNull().default(''),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    mutedGroups: text('muted_groups').notNull().default('[]'),
    /** Free-form label set by the client for `userId` targeting. Not ownership: see ownerId. */
    userId: text('user_id'),
    platform: text('platform').notNull().default(''),
    disabled: integer('disabled').notNull().default(0),
    claimVersion: integer('claim_version').notNull().default(0),
    /** Random, non-secret subscription/identity incarnation; maintained by SQL triggers. */
    notificationVersion: text('notification_version').notNull().default(''),
    /** Inbox identity survives subscription-only rotations, but not ownership/credential changes. */
    notificationIdentity: text('notification_identity').notNull().default(''),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    lastSeenAt: integer('last_seen_at'),
    secretHash: text('secret_hash'),
    /** The account that owns this device (accounts mode). */
    ownerId: text('owner_id').references(() => users.id, { onDelete: 'set null' }),
    /** sha256 hex of the browser's install cookie: matches a reinstalled web app to its old row. */
    installHash: text('install_hash'),
    pushSessionId: text('push_session_id'),
  },
  (table) => [
    index('idx_devices_user').on(table.userId),
    index('idx_devices_secret').on(table.secretHash),
    index('idx_devices_endpoint').on(table.endpoint),
    index('idx_devices_owner').on(table.ownerId),
    index('idx_devices_install').on(table.installHash),
  ]
);

// ---------------------------------------------------------------- device groups (0007)

/** Admin-managed device groups, the targets of `toGroup`. `default` always exists. */
export const deviceGroups = sqliteTable('groups', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull().unique(),
  createdAt: integer('created_at').notNull(),
});

/** Which groups a device is in; a device can be in several. */
export const deviceGroupMembers = sqliteTable(
  'device_groups',
  {
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    groupId: integer('group_id')
      .notNull()
      .references(() => deviceGroups.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.deviceId, table.groupId] }),
    index('idx_device_groups_group').on(table.groupId),
  ]
);

export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    notifId: text('notif_id'),
    replacementScope: text('replacement_scope'),
    source: text('source'),
    severity: text('severity'),
    fingerprint: text('fingerprint'),
    data: text('data'),
    eventOwner: text('event_owner').notNull().default(''),
    silenced: integer('silenced').notNull().default(0),
    title: text('title').notNull().default(''),
    subtitle: text('subtitle').notNull().default(''),
    body: text('body').notNull().default(''),
    bodyType: text('body_type').notNull().default('text'),
    url: text('url'),
    groupName: text('group_name').notNull().default('default'),
    icon: text('icon'),
    image: text('image'),
    level: text('level').notNull().default('active'),
    badge: integer('badge'),
    copyText: text('copy_text'),
    action: text('action'),
    isArchive: integer('is_archive').notNull().default(1),
    encrypted: integer('encrypted').notNull().default(0),
    ciphertext: text('ciphertext'),
    iv: text('iv'),
    ttlSeconds: integer('ttl_seconds'),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at'),
    read: integer('read').notNull().default(0),
    /** JSON array of answer buttons; set when the message asks the recipient a question. */
    choices: text('choices'),
    /** The first answer wins; later answers are rejected. */
    answer: text('answer'),
    answeredAt: integer('answered_at'),
    /** Name of the device that answered. */
    answeredBy: text('answered_by'),
    /** After this time a question can no longer be answered. */
    deadlineAt: integer('deadline_at'),
    /** Logical closure time, NOT confirmation that other devices received an update. */
    closedAt: integer('closed_at'),
    closedExcludeDeviceId: text('closed_exclude_device_id'),
    /** Who asked (see askerKey): only they, or an instance admin, may read the answer. */
    askedBy: text('asked_by'),
    /** 1 when the question also takes a typed answer. */
    allowText: integer('allow_text').notNull().default(0),
    /** JSON array of the choices that count only with a passkey (null: none). */
    passkeyChoices: text('passkey_choices'),
    /** 1 when a typed answer needs a passkey. */
    passkeyText: integer('passkey_text').notNull().default(0),
    /** 1 when the recorded answer was confirmed with a passkey. */
    answerVerified: integer('answer_verified').notNull().default(0),
  },
  (table) => [
    index('idx_messages_created').on(sql`${table.createdAt} DESC`),
    index('idx_messages_group').on(table.groupName),
    index('idx_messages_notif').on(table.notifId),
    index('idx_messages_expires').on(table.expiresAt),
    index('idx_messages_open_questions').on(table.closedAt, table.deadlineAt),
    index('idx_messages_event_group').on(table.eventOwner, table.source, table.fingerprint, sql`${table.createdAt} DESC`),
  ]
);

export const eventSilences = sqliteTable(
  'event_silences',
  {
    id: text('id').primaryKey(),
    field: text('field').notNull(),
    value: text('value').notNull(),
    source: text('source'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_event_silences_field_value').on(table.field, table.value)]
);

export const pushLogs = sqliteTable(
  'push_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    messageId: text('message_id'),
    deviceId: text('device_id'),
    deviceVersion: text('device_version'),
    deviceIdentity: text('device_identity'),
    recipientOwner: text('recipient_owner'),
    deviceName: text('device_name'),
    // Snapshot of the message title, so the log still names it after the message is replaced or deleted.
    title: text('title'),
    status: text('status').notNull(),
    httpStatus: integer('http_status'),
    error: text('error'),
    createdAt: integer('created_at').notNull(),
    readAt: integer('read_at'),
    hidden: integer('hidden').notNull().default(0),
  },
  (table) => [
    index('idx_push_logs_created').on(sql`${table.createdAt} DESC`),
    index('idx_push_logs_device').on(table.deviceId, sql`${table.createdAt} DESC`),
    index('idx_push_logs_status').on(table.status, sql`${table.createdAt} DESC`),
    index('idx_push_logs_receipt').on(table.messageId, table.status, table.deviceId),
    index('idx_push_logs_inbox').on(table.deviceId, table.status, table.readAt, table.messageId).where(sql`hidden = 0 AND status IN ('sent', 'skipped')`),
  ]
);

export const scheduled = sqliteTable(
  'scheduled',
  {
    id: text('id').primaryKey(),
    payload: text('payload').notNull(),
    scheduledAt: integer('scheduled_at').notNull(),
    status: text('status').notNull().default('pending'),
    createdAt: integer('created_at').notNull(),
    sentAt: integer('sent_at'),
    error: text('error'),
  },
  (table) => [index('idx_scheduled_pending').on(table.status, table.scheduledAt)]
);

/** Durable closure propagation. No payloads, credentials or subscription endpoints. */
export const questionClosures = sqliteTable(
  'question_closures',
  {
    messageId: text('message_id').notNull(),
    deviceId: text('device_id').notNull(),
    deviceVersion: text('device_version').notNull(),
    state: text('state').notNull().default('pending'),
    reason: text('reason'),
    attempts: integer('attempts').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    dueAt: integer('due_at').notNull(),
    leaseToken: text('lease_token'),
    leaseUntil: integer('lease_until'),
    finishedAt: integer('finished_at'),
  },
  (table) => [
    primaryKey({ columns: [table.messageId, table.deviceId] }),
    index('idx_question_closures_due').on(table.dueAt).where(sql`state IN ('pending', 'retry', 'leased')`),
    index('idx_question_closures_finished').on(table.finishedAt),
  ]
);

export const apiTokens = sqliteTable(
  'api_tokens',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    scopes: text('scopes').notNull().default('[]'),
    createdAt: integer('created_at').notNull(),
    lastUsedAt: integer('last_used_at'),
    revokedAt: integer('revoked_at'),
    expiresAt: integer('expires_at'),
    /** Null for an instance token; a user id for a personal (owner-scoped) token. */
    ownerId: text('owner_id').references(() => users.id, { onDelete: 'cascade' }),
  },
  (table) => [index('idx_api_tokens_hash').on(table.tokenHash), index('idx_api_tokens_owner').on(table.ownerId)]
);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/** WebAuthn credentials. `owner` is a users.id (accounts mode) or 'master' (the operator). */
export const webauthnCredentials = sqliteTable(
  'webauthn_credentials',
  {
    /** Credential id, base64url. */
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    /** COSE public key, base64url. */
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull().default(0),
    /** JSON array of transports reported at registration. */
    transports: text('transports'),
    name: text('name').notNull().default(''),
    createdAt: integer('created_at').notNull(),
    lastUsedAt: integer('last_used_at'),
  },
  (table) => [index('idx_webauthn_credentials_owner').on(table.owner)]
);

/** One-time WebAuthn challenges: enrolling a passkey, or confirming one answer to one question. */
export const webauthnChallenges = sqliteTable(
  'webauthn_challenges',
  {
    challenge: text('challenge').primaryKey(),
    owner: text('owner').notNull(),
    /** 'register' | 'answer' */
    purpose: text('purpose').notNull(),
    messageId: text('message_id'),
    /** sha256 of the exact answer text, for 'answer'. */
    answerHash: text('answer_hash'),
    expiresAt: integer('expires_at').notNull(),
  },
  (table) => [index('idx_webauthn_challenges_expires').on(table.expiresAt)]
);

/**
 * Critical messages sent with `retry`: re-sent by the every-minute cron until acknowledged
 * (opened or marked read) or `expire_at`. The row is deleted when either happens.
 */
export const realerts = sqliteTable(
  'realerts',
  {
    messageId: text('message_id')
      .primaryKey()
      .references(() => messages.id, { onDelete: 'cascade' }),
    /** JSON { input, target } to send again. */
    payload: text('payload').notNull(),
    retrySeconds: integer('retry_seconds').notNull(),
    nextAlertAt: integer('next_alert_at').notNull(),
    expireAt: integer('expire_at').notNull(),
  },
  (table) => [index('idx_realerts_next').on(table.nextAlertAt)]
);

export const deliveryBudgets = sqliteTable('delivery_budgets', {
  bucket: text('bucket').primaryKey(),
  minute: integer('minute').notNull(),
  used: integer('used').notNull(),
});

export const approvalAudit = sqliteTable('approval_audit', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  messageId: text('message_id').notNull(),
  event: text('event').notNull(),
  actor: text('actor'),
  deviceId: text('device_id'),
  verified: integer('verified').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('idx_approval_audit_time').on(t.createdAt)]);
