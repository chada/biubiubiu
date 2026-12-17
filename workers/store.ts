import { DeliveryLimitError } from './delivery-budget';
import { afterCursor, pageSize, toPage, type Cursor, type Page } from './pagination';
import { parseJsonArray } from './util';
import type { ApiTokenRow, DeviceRow, GroupRow, MessageRow, PushLogRow, ScheduledRow, SendTarget } from './types';

const DEVICE_INSERT_COLUMNS = `id, device_key, name, endpoint, p256dh, auth, muted_groups,
  user_id, platform, disabled, created_at, updated_at, last_seen_at, secret_hash, owner_id, install_hash`;
const DEVICE_COLUMNS = `${DEVICE_INSERT_COLUMNS}, claim_version, notification_version, notification_identity, push_session_id`;

// ---------------------------------------------------------------- devices

const allRows = async <T>(stmt: D1PreparedStatement): Promise<T[]> => (await stmt.all<T>()).results ?? [];
const byDeviceCol = (db: D1Database, col: string, value: string, extra = '') =>
  db.prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE ${col} = ?${extra}`).bind(value).first<DeviceRow>();

export const DEVICE_PENDING = 1;
export const DEVICE_DISABLED = 2;

export function deviceApproval(disabled: number): 'active' | 'pending' | 'disabled' {
  return disabled === 0 ? 'active' : disabled === DEVICE_PENDING ? 'pending' : 'disabled';
}

export const getDeviceById = (db: D1Database, id: string) => byDeviceCol(db, 'id', id);
export const getDeviceByKey = (db: D1Database, deviceKey: string) => byDeviceCol(db, 'device_key', deviceKey);
export const getDeviceByEndpoint = (db: D1Database, endpoint: string) => byDeviceCol(db, 'endpoint', endpoint);
export const getDeviceBySecretHash = (db: D1Database, secretHash: string) => byDeviceCol(db, 'secret_hash', secretHash);
export const getDeviceByInstallHash = (db: D1Database, installHash: string) =>
  byDeviceCol(db, 'install_hash', installHash, ' ORDER BY updated_at DESC LIMIT 1');
export const countDevices = async (db: D1Database) =>
  (await db.prepare('SELECT COUNT(*) AS count FROM devices').first<number>('count')) ?? 0;

/** Device totals for the admin overview; `disabled` covers both pending and disabled devices. */
export const deviceStatsStatement = (db: D1Database) =>
  db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(disabled != 0), 0) AS disabled FROM devices');

export async function deviceStats(db: D1Database): Promise<{ total: number; disabled: number }> {
  const row = await deviceStatsStatement(db).first<{ total: number; disabled: number }>();
  return { total: row?.total ?? 0, disabled: row?.disabled ?? 0 };
}

/** An existing device may change only at the authenticated version. A stale
 * re-registration must never recreate a deleted device or replace a new one. */
export async function upsertDevice(db: D1Database, row: DeviceRow): Promise<boolean> {
  if (row.notification_version) {
    const updated = await db.prepare(`UPDATE devices SET name = ?, endpoint = ?, p256dh = ?, auth = ?,
      user_id = ?, platform = ?, updated_at = ?, last_seen_at = ?, secret_hash = ?, install_hash = ?
      WHERE id = ? AND notification_version = ?
      AND NOT EXISTS (SELECT 1 FROM devices WHERE endpoint = ? AND id <> ?) RETURNING id`).bind(
      row.name, row.endpoint, row.p256dh, row.auth, row.user_id, row.platform, row.updated_at,
      row.last_seen_at, row.secret_hash, row.install_hash, row.id, row.notification_version, row.endpoint, row.id
    ).first();
    return updated !== null;
  }
  const inserted = await db.prepare(
    `INSERT INTO devices (${DEVICE_INSERT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT DO NOTHING RETURNING id`
  ).bind(
    row.id, row.device_key, row.name, row.endpoint, row.p256dh, row.auth, row.muted_groups,
    row.user_id, row.platform, row.disabled, row.created_at, row.updated_at, row.last_seen_at,
    row.secret_hash, row.owner_id, row.install_hash
  ).first();
  return inserted !== null;
}

// A concurrent rotation, credential reset or removal wins over a stale foreground check.
export async function updateSubscription(db: D1Database, device: DeviceRow, endpoint: string, p256dh: string, auth: string) {
  const result = await db.prepare(
    `UPDATE devices SET endpoint = ?, p256dh = ?, auth = ?, updated_at = ?
     WHERE id = ? AND notification_version = ?
       AND NOT EXISTS (SELECT 1 FROM devices WHERE endpoint = ? AND id <> ?)`
  ).bind(endpoint, p256dh, auth, Date.now(), device.id, device.notification_version, endpoint, device.id).run();
  return result.meta.changes > 0;
}

// Keep the session reference private. Session revocation, expiry and account suspension
// all stop delivery, including when a cached device row has already been selected.
export const LIVE_SESSION_SQL = `EXISTS (SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id
  WHERE s.id = d.push_session_id AND s.user_id = d.owner_id AND s.expires_at > unixepoch('subsec') * 1000
    AND coalesce(u.banned,0) = 0)`;

export async function activateRegistration(db: D1Database, device: DeviceRow, user: { userId: string; sessionId: string }) {
  return Boolean(await db.prepare(`UPDATE devices SET push_session_id = ?
    WHERE id = ? AND owner_id = ? AND notification_identity = ? AND secret_hash = ?
      AND EXISTS (SELECT 1 FROM sessions WHERE id = ? AND user_id = ? AND expires_at > ?) RETURNING id`)
    .bind(user.sessionId, device.id, user.userId, device.notification_identity, device.secret_hash,
      user.sessionId, user.userId, Date.now()).first());
}

/** Compare-and-set: no stale confirmation can replace a concurrent admin/claim decision. */
export async function claimDeviceOwner(db: D1Database, device: DeviceRow, ownerId: string): Promise<number> {
  const result = await db.prepare(`UPDATE devices SET owner_id = ?,
    disabled = CASE WHEN owner_id IS NULL AND disabled = 1 THEN 0 ELSE disabled END,
    updated_at = ? WHERE id = ? AND claim_version = ? AND owner_id IS NULL AND disabled = ? AND secret_hash IS ? RETURNING id`)
    .bind(ownerId, Date.now(), device.id, device.claim_version, device.disabled, device.secret_hash).all();
  return result.results.length;
}

export const listDevicesByOwner = (db: D1Database, ownerId: string) =>
  allRows<DeviceRow>(db.prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE owner_id = ? ORDER BY created_at ASC`).bind(ownerId));
export const listDevices = (db: D1Database) =>
  allRows<DeviceRow>(db.prepare(`SELECT ${DEVICE_COLUMNS} FROM devices ORDER BY created_at ASC`));

/** Narrowed to `target.ownerScope` (personal tokens) across every targeting mode. */
export function listDevicesForTarget(db: D1Database, target: SendTarget, accounts = false): Promise<DeviceRow[]> {
  const where = ['disabled = 0'];
  if (accounts) where.push(LIVE_SESSION_SQL);
  const params: unknown[] = [];
  if (target.ownerScope) { where.push('owner_id = ?'); params.push(target.ownerScope); }
  if (target.deviceKeys?.length) {
    where.push(`device_key IN (${target.deviceKeys.map(() => '?').join(',')})`);
    params.push(...target.deviceKeys);
  } else if (target.userId) {
    where.push('user_id = ?');
    params.push(target.userId);
  } else if (target.toGroup) {
    where.push('id IN (SELECT dg.device_id FROM device_groups dg JOIN groups g ON g.id = dg.group_id WHERE g.name = ?)');
    params.push(target.toGroup);
  }
  if (target.identities) {
    where.push('notification_identity IN (SELECT value FROM json_each(?))');
    params.push(JSON.stringify(target.identities));
  }
  return allRows<DeviceRow>(db.prepare(`SELECT ${DEVICE_COLUMNS} FROM devices d WHERE ${where.join(' AND ')}`).bind(...params));
}

export async function updateDeviceFields(db: D1Database, id: string, fields: Partial<Pick<DeviceRow, 'name' | 'muted_groups' | 'disabled'>>): Promise<void> {
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [column, value] of Object.entries(fields)) {
    if (value !== undefined) { sets.push(`${column} = ?`); values.push(value); }
  }
  if (!sets.length) return;
  sets.push('updated_at = ?');
  values.push(Date.now(), id);
  await db.prepare(`UPDATE devices SET ${sets.join(', ')} WHERE id = ?`).bind(...values).run();
}

export const rotateDeviceKey = async (db: D1Database, id: string, deviceKey: string) => {
  await db.prepare('UPDATE devices SET device_key = ?, updated_at = ? WHERE id = ?').bind(deviceKey, Date.now(), id).run();
};
export const deleteDevice = async (db: D1Database, id: string) => { await deleteDeviceStatement(db, id).run(); };
export const deleteDeviceStatement = (db: D1Database, id: string, notificationVersion?: string) =>
  notificationVersion === undefined
    ? db.prepare('DELETE FROM devices WHERE id = ?').bind(id)
    : db.prepare('DELETE FROM devices WHERE id = ? AND notification_version = ?').bind(id, notificationVersion);

export type BulkDeviceChange =
  | { kind: 'disabled'; disabled: boolean }
  | { kind: 'delete' }
  | { kind: 'addToGroup'; groupId: number };

/** One statement per device stays well under D1's bound-parameter limit. */
export async function bulkChangeDevices(db: D1Database, ids: string[], change: BulkDeviceChange): Promise<string[]> {
  const now = Date.now();
  const statement = (id: string): D1PreparedStatement => {
    switch (change.kind) {
      case 'disabled': return db.prepare('UPDATE devices SET disabled = ?, updated_at = ? WHERE id = ? RETURNING id').bind(change.disabled ? DEVICE_DISABLED : 0, now, id);
      case 'delete': return db.prepare('DELETE FROM devices WHERE id = ? RETURNING id').bind(id);
      case 'addToGroup': return db.prepare('SELECT id FROM devices WHERE id = ?').bind(id);
    }
  };
  const unique = [...new Set(ids)];
  const statements = unique.map(statement);
  if (change.kind === 'addToGroup') {
    statements.push(...unique.map((id) =>
      db.prepare('INSERT OR IGNORE INTO device_groups (device_id, group_id) SELECT id, ? FROM devices WHERE id = ?').bind(change.groupId, id)));
  }
  const results = await db.batch<{ id: string }>(statements);
  return results.slice(0, unique.length).flatMap((r) => r.results.map((row) => row.id));
}

export const DEVICE_TOUCH_INTERVAL_MS = 3600_000;

export async function touchDeviceActivity(db: D1Database, device: DeviceRow, now = Date.now()): Promise<void> {
  if (device.last_seen_at !== null && now - device.last_seen_at < DEVICE_TOUCH_INTERVAL_MS) return;
  await db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)')
    .bind(now, device.id, now - DEVICE_TOUCH_INTERVAL_MS).run();
}

export async function pruneInactiveDevices(db: D1Database, before: number): Promise<number> {
  // RETURNING avoids counting cascaded device_groups rows in meta.changes.
  return (await db.prepare('DELETE FROM devices WHERE COALESCE(last_seen_at, updated_at, created_at) < ? RETURNING id').bind(before).all<{ id: string }>()).results.length;
}

// ---------------------------------------------------------------- device groups

export const DEFAULT_GROUP_ID = 1;
export interface GroupWithCount extends GroupRow { device_count: number; }

export const listGroups = (db: D1Database) =>
  allRows<GroupWithCount>(db.prepare(
    `SELECT g.id, g.name, g.created_at, COUNT(dg.device_id) AS device_count
     FROM groups g LEFT JOIN device_groups dg ON dg.group_id = g.id
     GROUP BY g.id ORDER BY g.id = ${DEFAULT_GROUP_ID} DESC, g.name ASC`));
export const getGroupById = (db: D1Database, id: number) =>
  db.prepare('SELECT id, name, created_at FROM groups WHERE id = ?').bind(id).first<GroupRow>();
export const getGroupByName = (db: D1Database, name: string) =>
  db.prepare('SELECT id, name, created_at FROM groups WHERE name = ?').bind(name).first<GroupRow>();

export async function getGroupsByNames(db: D1Database, names: readonly string[]): Promise<Map<string, GroupRow>> {
  const unique = [...new Set(names)];
  if (!unique.length) return new Map();
  const rows = await allRows<GroupRow>(db.prepare(`SELECT id, name, created_at FROM groups WHERE name IN (${unique.map(() => '?').join(',')})`).bind(...unique));
  return new Map(rows.map((g) => [g.name, g]));
}

export const createGroup = (db: D1Database, name: string) =>
  db.prepare('INSERT INTO groups (name, created_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING RETURNING id, name, created_at')
    .bind(name, Date.now()).first<GroupRow>();

export async function renameGroup(db: D1Database, id: number, name: string): Promise<boolean> {
  const res = await db.prepare('UPDATE groups SET name = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM groups WHERE name = ? AND id != ?)')
    .bind(name, id, name, id).run();
  return (res.meta.changes ?? 0) > 0;
}

export const deleteGroup = async (db: D1Database, id: number) =>
  (await db.prepare('DELETE FROM groups WHERE id = ?').bind(id).run()).meta.changes ?? 0;

export async function deviceGroupNames(db: D1Database, deviceId?: string): Promise<Map<string, string[]>> {
  const rows = await allRows<{ device_id: string; name: string }>(
    db.prepare(`SELECT dg.device_id, g.name FROM device_groups dg JOIN groups g ON g.id = dg.group_id ${deviceId ? 'WHERE dg.device_id = ?' : ''} ORDER BY g.name ASC`)
      .bind(...(deviceId ? [deviceId] : [])));
  const byDevice = new Map<string, string[]>();
  for (const row of rows) {
    const names = byDevice.get(row.device_id);
    if (names) names.push(row.name);
    else byDevice.set(row.device_id, [row.name]);
  }
  return byDevice;
}

export const groupsOfDevice = async (db: D1Database, deviceId: string) => (await deviceGroupNames(db, deviceId)).get(deviceId) ?? [];

export async function joinDefaultGroup(db: D1Database, deviceId: string): Promise<void> {
  await db.prepare('INSERT OR IGNORE INTO device_groups (device_id, group_id) SELECT ?, id FROM groups WHERE id = ?')
    .bind(deviceId, DEFAULT_GROUP_ID).run();
}

export async function setDeviceGroups(db: D1Database, deviceId: string, groupIds: number[]): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM device_groups WHERE device_id = ?').bind(deviceId),
    ...[...new Set(groupIds)].map((gid) => db.prepare('INSERT INTO device_groups (device_id, group_id) VALUES (?, ?)').bind(deviceId, gid)),
  ]);
}

// ---------------------------------------------------------------- messages

export function insertMessageStatement(db: D1Database, row: MessageRow): D1PreparedStatement {
  return db.prepare(
    `INSERT INTO messages (id, notif_id, title, subtitle, body, body_type, url, group_name, icon, image,
       level, badge, copy_text, action, is_archive, encrypted, ciphertext, iv, ttl_seconds, created_at,
       expires_at, read, choices, deadline_at, asked_by, allow_text, passkey_choices, passkey_text,
       source, severity, fingerprint, data, event_owner, silenced, replacement_scope)
     VALUES (${Array(35).fill('?').join(', ')})`
  ).bind(
    row.id, row.notif_id, row.title, row.subtitle, row.body, row.body_type, row.url, row.group_name,
    row.icon, row.image, row.level, row.badge, row.copy_text, row.action, row.is_archive, row.encrypted,
    row.ciphertext, row.iv, row.ttl_seconds, row.created_at, row.expires_at, row.read, row.choices,
    row.deadline_at, row.asked_by, row.allow_text, row.passkey_choices, row.passkey_text,
    row.source, row.severity, row.fingerprint, row.data, row.event_owner, row.silenced, row.replacement_scope ?? null);
}

export const insertMessage = async (db: D1Database, row: MessageRow) => { await insertMessageStatement(db, row).run(); };

export function deleteMessagesByNotifIdStatement(db: D1Database, notifId: string, scope: string) {
  return db.prepare('DELETE FROM messages WHERE notif_id = ? AND replacement_scope = ? AND choices IS NULL RETURNING id')
    .bind(notifId, scope);
}
export const deleteMessagesByNotifId = async (db: D1Database, notifId: string, scope: string) =>
  (await deleteMessagesByNotifIdStatement(db, notifId, scope).all<{ id: string }>()).results.length;
export const getMessage = (db: D1Database, id: string) => db.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first<MessageRow>();

export interface MessageListResult { messages: MessageRow[]; nextCursor: string | null; groups: string[]; unread: number; }

export const countUnreadStatement = (db: D1Database, now = Date.now()) =>
  db.prepare('SELECT COUNT(*) AS count FROM messages WHERE is_archive = 1 AND read = 0 AND (expires_at IS NULL OR expires_at > ?)').bind(now);
export const countUnread = async (db: D1Database) => (await countUnreadStatement(db).first<number>('count')) ?? 0;

export const markMessageReadStatements = (db: D1Database, id: string) => [
  db.prepare('UPDATE messages SET read = 1 WHERE id = ?').bind(id),
  db.prepare('DELETE FROM realerts WHERE message_id = ?').bind(id),
];
export const markMessageRead = async (db: D1Database, id: string) => { await db.batch(markMessageReadStatements(db, id)); };
export const markAllMessagesRead = async (db: D1Database) => {
  await db.batch([db.prepare('UPDATE messages SET read = 1 WHERE read = 0'), db.prepare('DELETE FROM realerts')]);
};
export const deleteMessage = async (db: D1Database, id: string) =>
  (await db.prepare('DELETE FROM messages WHERE id = ? RETURNING id').bind(id).all<{ id: string }>()).results.length;
export const deleteExpiredMessages = async (db: D1Database) =>
  (await db.prepare('DELETE FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ? RETURNING id').bind(Date.now()).all<{ id: string }>()).results.length;

// ---------------------------------------------------------------- retention

const PRUNE_BATCH = 1000;
const PRUNE_MAX_BATCHES = 20;

async function pruneInBatches(statement: D1PreparedStatement): Promise<number> {
  let total = 0;
  for (let i = 0; i < PRUNE_MAX_BATCHES; i++) {
    const changed = (await statement.run()).meta.changes ?? 0;
    total += changed;
    if (changed < PRUNE_BATCH) break;
  }
  return total;
}

export const pruneDeliveryLogs = (db: D1Database, before: number) => pruneInBatches(db.prepare(
  `DELETE FROM push_logs WHERE id IN (
     SELECT l.id FROM push_logs l LEFT JOIN messages m ON m.id = l.message_id
     WHERE l.created_at < ? AND (NOT ${INBOX_DELIVERY_SQL} OR m.id IS NULL OR m.is_archive = 0
       OR (m.expires_at IS NOT NULL AND m.expires_at <= ?)) LIMIT ${PRUNE_BATCH})`
).bind(before, Date.now()));

export const pruneScheduled = (db: D1Database, before: number) => pruneInBatches(db.prepare(
  `DELETE FROM scheduled WHERE id IN (
     SELECT id FROM scheduled WHERE status IN ('sent', 'failed', 'canceled') AND COALESCE(sent_at, scheduled_at) < ? LIMIT ${PRUNE_BATCH})`
).bind(before));

// ---------------------------------------------------------------- device inbox

// A device's inbox includes sent pushes and event silences, but not ordinary skips or re-alerts.
// `read` comes from the device's own log row, not the global messages.read flag.
export const INBOX_DELIVERY_SQL = `(EXISTS (SELECT 1 FROM devices WHERE id = l.device_id AND notification_identity = l.device_identity AND owner_id IS l.recipient_owner) AND (l.status = 'sent' OR
  (l.status = 'skipped' AND m.silenced = 1 AND substr(COALESCE(l.error, ''), 1, 8) = 'silence:')))`;
const MESSAGE_FIELDS = `m.id, m.notif_id, m.title, m.subtitle, m.body, m.body_type, m.url, m.group_name,
  m.source, m.severity, m.fingerprint, m.data, m.event_owner, m.silenced,
  m.icon, m.image, m.level, m.badge, m.copy_text, m.action, m.is_archive, m.encrypted, m.ciphertext,
  m.iv, m.ttl_seconds, m.created_at, m.expires_at, m.choices, m.answer, m.answered_at, m.answered_by,
  m.deadline_at, m.allow_text, m.passkey_choices, m.passkey_text, m.answer_verified`;
// Request handlers bind the authenticated snapshot as well as checking the live identity.
// Internal callers without an authentication snapshot can query the current device by id.
export type InboxDevice = string | Pick<DeviceRow, 'id' | 'notification_identity'>;
export const INBOX_DEVICE_SQL = 'l.device_id = ? AND l.device_identity = coalesce(?, l.device_identity)';
export const inboxBindings = (d: InboxDevice) => typeof d === 'string' ? [d, null] : [d.id, d.notification_identity];
const INBOX_FROM = `FROM push_logs l JOIN messages m ON m.id = l.message_id
  WHERE ${INBOX_DEVICE_SQL} AND ${INBOX_DELIVERY_SQL} AND l.hidden = 0 AND m.is_archive = 1 AND (m.expires_at IS NULL OR m.expires_at > ?)`;

export const getDeviceMessage = (db: D1Database, deviceId: InboxDevice, id: string) =>
  db.prepare(`SELECT ${MESSAGE_FIELDS}, CASE WHEN l.read_at IS NULL THEN 0 ELSE 1 END AS read ${INBOX_FROM} AND m.id = ? LIMIT 1`)
    .bind(...inboxBindings(deviceId), Date.now(), id).first<MessageRow>();
export const countDeviceUnreadStatement = (db: D1Database, deviceId: InboxDevice, now = Date.now()) =>
  db.prepare(`SELECT COUNT(*) AS count ${INBOX_FROM} AND l.read_at IS NULL`).bind(...inboxBindings(deviceId), now);
export const countDeviceUnread = async (db: D1Database, deviceId: InboxDevice) =>
  (await countDeviceUnreadStatement(db, deviceId).first<number>('count')) ?? 0;

export const markDeviceMessageReadStatements = (db: D1Database, deviceId: InboxDevice, id: string, now = Date.now()) => [
  db.prepare(`UPDATE push_logs AS l SET read_at = ? WHERE ${INBOX_DEVICE_SQL} AND l.message_id = ? AND l.read_at IS NULL AND l.hidden = 0
    AND EXISTS (SELECT 1 FROM messages m WHERE m.id = l.message_id AND ${INBOX_DELIVERY_SQL})`).bind(now, ...inboxBindings(deviceId), id),
  db.prepare(`DELETE FROM realerts WHERE message_id = ? AND EXISTS (SELECT 1 FROM push_logs l JOIN messages m ON m.id = l.message_id WHERE ${INBOX_DEVICE_SQL} AND l.message_id = ? AND l.hidden = 0 AND ${INBOX_DELIVERY_SQL})`).bind(id, ...inboxBindings(deviceId), id),
];
export const markDeviceMessageRead = async (db: D1Database, deviceId: InboxDevice, id: string) => {
  await db.batch(markDeviceMessageReadStatements(db, deviceId, id));
};
export const markDeviceMessageUnreadStatement = (db: D1Database, deviceId: InboxDevice, id: string) =>
  db.prepare(`UPDATE push_logs AS l SET read_at = NULL WHERE ${INBOX_DEVICE_SQL} AND l.message_id = ? AND l.read_at IS NOT NULL AND l.hidden = 0
    AND EXISTS (SELECT 1 FROM messages m WHERE m.id = l.message_id AND ${INBOX_DELIVERY_SQL})`).bind(...inboxBindings(deviceId), id);
export const markDeviceMessageUnread = async (db: D1Database, deviceId: InboxDevice, id: string) => {
  await markDeviceMessageUnreadStatement(db, deviceId, id).run();
};

export async function markAllDeviceMessagesRead(db: D1Database, deviceId: InboxDevice): Promise<void> {
  await db.batch([
    db.prepare(`DELETE FROM realerts WHERE message_id IN (SELECT l.message_id FROM push_logs l JOIN messages m ON m.id = l.message_id WHERE ${INBOX_DEVICE_SQL} AND ${INBOX_DELIVERY_SQL} AND l.hidden = 0)`).bind(...inboxBindings(deviceId)),
    db.prepare(`UPDATE push_logs AS l SET read_at = ? WHERE ${INBOX_DEVICE_SQL} AND l.hidden = 0 AND l.read_at IS NULL AND EXISTS (SELECT 1 FROM messages m WHERE m.id = l.message_id AND ${INBOX_DELIVERY_SQL})`).bind(Date.now(), ...inboxBindings(deviceId)),
  ]);
}

export async function hideDeviceMessage(db: D1Database, deviceId: InboxDevice, id: string): Promise<number> {
  const [, hidden] = await db.batch([
    db.prepare(`DELETE FROM realerts WHERE message_id = ? AND EXISTS (SELECT 1 FROM push_logs l JOIN messages m ON m.id = l.message_id WHERE ${INBOX_DEVICE_SQL} AND l.message_id = ? AND l.hidden = 0 AND ${INBOX_DELIVERY_SQL})`).bind(id, ...inboxBindings(deviceId), id),
    db.prepare(`UPDATE push_logs AS l SET hidden = 1 WHERE ${INBOX_DEVICE_SQL} AND l.message_id = ? AND l.hidden = 0 AND EXISTS (SELECT 1 FROM messages m WHERE m.id = l.message_id AND ${INBOX_DELIVERY_SQL})`).bind(...inboxBindings(deviceId), id),
  ]);
  return hidden.meta.changes ?? 0;
}

// ---------------------------------------------------------------- push logs

export function pushLogStatement(db: D1Database, log: Omit<PushLogRow, 'id' | 'read_at' | 'hidden'> & { device_version?: string; device_identity?: string; recipient_owner?: string | null }): D1PreparedStatement {
  return db.prepare(`INSERT INTO push_logs (message_id, device_id, device_name, title, status, http_status, error, created_at, device_version, device_identity, recipient_owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(log.message_id, log.device_id, log.device_name, log.title, log.status, log.http_status, log.error, log.created_at, log.device_version ?? null, log.device_identity ?? null, log.recipient_owner ?? null);
}

export interface PushLogWithMessage extends PushLogRow { message_title: string | null; message_group: string | null; }
export const PUSH_LOG_STATUSES = ['sent', 'failed', 'skipped', 'realert'] as const;
export type PushLogStatus = (typeof PUSH_LOG_STATUSES)[number];
export interface PushLogListOptions { limit?: number; cursor?: Cursor | null; status?: PushLogStatus; deviceId?: string; since?: number; until?: number; }

export async function listPushLogs(db: D1Database, options: PushLogListOptions = {}): Promise<Page<PushLogWithMessage>> {
  const limit = pageSize(options.limit);
  const conditions: string[] = [];
  const bindings: unknown[] = [];
  const add = (sql: string, value: unknown) => { conditions.push(sql); bindings.push(value); };
  if (options.status) add('l.status = ?', options.status);
  if (options.deviceId) add('l.device_id = ?', options.deviceId);
  if (options.since !== undefined) add('l.created_at >= ?', options.since);
  if (options.until !== undefined) add('l.created_at < ?', options.until);
  if (options.cursor) { const after = afterCursor(options.cursor, 'l'); conditions.push(after.sql); bindings.push(...after.bindings); }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = await allRows<PushLogWithMessage>(db.prepare(
    `SELECT l.*, m.title AS message_title, m.group_name AS message_group
     FROM push_logs l LEFT JOIN messages m ON m.id = l.message_id ${where} ORDER BY l.created_at DESC, l.id DESC LIMIT ?`
  ).bind(...bindings, limit + 1));
  return toPage(rows, limit, (row) => row.created_at);
}

export const pushLogStatsStatement = (db: D1Database, since: number) =>
  db.prepare('SELECT status, COUNT(*) AS count FROM push_logs WHERE created_at >= ? GROUP BY status').bind(since);
export async function pushLogStats(db: D1Database, since: number): Promise<Record<string, number>> {
  return Object.fromEntries((await allRows<{ status: string; count: number }>(pushLogStatsStatement(db, since))).map((r) => [r.status, r.count]));
}

// ---------------------------------------------------------------- scheduled

export async function insertScheduled(db: D1Database, row: Pick<ScheduledRow, 'id' | 'payload' | 'scheduled_at' | 'created_at'>): Promise<void> {
  const inserted = await db.prepare(`INSERT INTO scheduled (id, payload, scheduled_at, status, created_at) SELECT ?, ?, ?, 'pending', ?
    WHERE (SELECT COUNT(*) FROM scheduled WHERE status = 'pending' AND
      coalesce(json_extract(payload,'$.target.ownerScope'),json_extract(payload,'$.target.sender'),'') =
      coalesce(json_extract(?2,'$.target.ownerScope'),json_extract(?2,'$.target.sender'),'')) < 100 RETURNING id`)
    .bind(row.id, row.payload, row.scheduled_at, row.created_at).first();
  if (!inserted) throw new DeliveryLimitError();
}

export const SCHEDULED_STATUSES = ['pending', 'sending', 'sent', 'failed', 'canceled'] as const;
export type ScheduledStatus = (typeof SCHEDULED_STATUSES)[number];
export interface ScheduledListOptions { limit?: number; cursor?: Cursor | null; status?: ScheduledStatus; }

export async function listScheduled(db: D1Database, options: ScheduledListOptions = {}): Promise<Page<ScheduledRow>> {
  const limit = pageSize(options.limit);
  const conditions: string[] = [];
  const bindings: unknown[] = [];
  if (options.status) { conditions.push('s.status = ?'); bindings.push(options.status); }
  if (options.cursor) { const after = afterCursor(options.cursor, 's', 'scheduled_at'); conditions.push(after.sql); bindings.push(...after.bindings); }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = await allRows<ScheduledRow>(db.prepare(`SELECT s.* FROM scheduled s ${where} ORDER BY s.scheduled_at DESC, s.id DESC LIMIT ?`).bind(...bindings, limit + 1));
  return toPage(rows, limit, (row) => row.scheduled_at);
}

export const cancelScheduled = async (db: D1Database, id: string) =>
  (await db.prepare(`UPDATE scheduled SET status = 'canceled' WHERE id = ? AND status = 'pending'`).bind(id).run()).meta.changes ?? 0;
export const dueScheduled = (db: D1Database, at: number, limit = 50) =>
  allRows<Pick<ScheduledRow, 'id'>>(db.prepare(`SELECT id FROM scheduled WHERE status = 'pending' AND scheduled_at <= ? ORDER BY scheduled_at ASC LIMIT ?`).bind(at, limit));
export const claimScheduled = async (db: D1Database, id: string, at: number) =>
  (await db.prepare(`UPDATE scheduled SET status = 'sending', sent_at = ? WHERE id = ? AND status = 'pending' RETURNING payload`).bind(at, id).first<{ payload: string }>())?.payload ?? null;
export const failStaleScheduled = async (db: D1Database, claimedBefore: number) =>
  (await db.prepare(`UPDATE scheduled SET status = 'failed', error = 'interrupted while sending' WHERE status = 'sending' AND sent_at < ?`).bind(claimedBefore).run()).meta.changes ?? 0;

export async function completeScheduled(db: D1Database, id: string, status: 'sent' | 'failed', error?: string): Promise<boolean> {
  // Cleanup may have failed this claim while delivery awaited the push service.
  return ((await db.prepare("UPDATE scheduled SET status = ?, sent_at = ?, error = ? WHERE id = ? AND status = 'sending'").bind(status, Date.now(), error ?? null, id).run()).meta.changes ?? 0) > 0;
}

// ---------------------------------------------------------------- re-alerts

export const insertRealertStatement = (db: D1Database, row: { message_id: string; payload: string; retry_seconds: number; next_alert_at: number; expire_at: number }) =>
  db.prepare(`INSERT INTO realerts (message_id, payload, retry_seconds, next_alert_at, expire_at) VALUES (?, ?, ?, ?, ?)`)
    .bind(row.message_id, row.payload, row.retry_seconds, row.next_alert_at, row.expire_at);
export const insertRealert = async (db: D1Database, row: Parameters<typeof insertRealertStatement>[1]) => { await insertRealertStatement(db, row).run(); };

/** Drops expired/past-deadline re-alerts, then lists those due at `at`. */
export async function dueRealerts(db: D1Database, at: number, limit = 50): Promise<{ message_id: string; next_alert_at: number; retry_seconds: number }[]> {
  const [, selectRes] = await db.batch<{ message_id: string; next_alert_at: number; retry_seconds: number }>([
    db.prepare(`DELETE FROM realerts WHERE next_alert_at > expire_at OR message_id IN (SELECT r.message_id FROM realerts r JOIN messages m ON m.id = r.message_id WHERE m.deadline_at <= ?)`).bind(at),
    db.prepare(`SELECT message_id, next_alert_at, retry_seconds FROM realerts WHERE next_alert_at <= ? ORDER BY next_alert_at LIMIT ?`).bind(at, limit),
  ]);
  return selectRes.results ?? [];
}

export const claimRealert = async (db: D1Database, messageId: string, due: number, next: number) =>
  (await db.prepare(`UPDATE realerts SET next_alert_at = ? WHERE message_id = ? AND next_alert_at = ? RETURNING payload`).bind(next, messageId, due).first<{ payload: string }>())?.payload ?? null;
export const ackRealert = async (db: D1Database, messageId: string) => { await db.prepare('DELETE FROM realerts WHERE message_id = ?').bind(messageId).run(); };
export async function devicesWithMessage(db: D1Database, messageId: string): Promise<Set<string>> {
  return new Set((await allRows<{ device_id: string }>(db.prepare(`SELECT DISTINCT device_id FROM push_logs WHERE message_id = ? AND status = 'sent'`).bind(messageId))).map((r) => r.device_id));
}

// ---------------------------------------------------------------- api tokens

const TOKEN_COLUMNS = 'id, name, token_hash, scopes, created_at, last_used_at, revoked_at, owner_id, expires_at';
const TOKEN_JOIN_COLUMNS = 't.id, t.name, t.token_hash, t.scopes, t.created_at, t.last_used_at, t.revoked_at, t.owner_id, t.expires_at';

export async function insertApiToken(db: D1Database, row: ApiTokenRow): Promise<void> {
  const inserted = await db.prepare(`INSERT INTO api_tokens (${TOKEN_COLUMNS})
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ?8 IS NULL OR
      (SELECT COUNT(*) FROM api_tokens WHERE owner_id = ?8 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?5)) < 10
    RETURNING id`).bind(
    row.id, row.name, row.token_hash, row.scopes, row.created_at, row.last_used_at, row.revoked_at, row.owner_id, row.expires_at ?? null).first();
  if (!inserted) throw new DeliveryLimitError();
}
export const listApiTokens = (db: D1Database) => allRows<ApiTokenRow>(db.prepare(`SELECT ${TOKEN_COLUMNS} FROM api_tokens ORDER BY created_at DESC`));
export interface ActiveApiTokenWithUser extends ApiTokenRow { owner_exists: number; owner_banned: number | null; }
export const getActiveApiTokenByHash = (db: D1Database, tokenHash: string) =>
  db.prepare(`SELECT ${TOKEN_JOIN_COLUMNS}, (u.id IS NOT NULL) AS owner_exists, u.banned AS owner_banned FROM api_tokens t LEFT JOIN users u ON u.id = t.owner_id WHERE t.token_hash = ? AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > ?)`)
    .bind(tokenHash, Date.now()).first<ActiveApiTokenWithUser>();
export const listApiTokensByOwner = (db: D1Database, ownerId: string) =>
  allRows<ApiTokenRow>(db.prepare(`SELECT ${TOKEN_COLUMNS} FROM api_tokens WHERE owner_id = ? ORDER BY created_at DESC`).bind(ownerId));
export const revokeApiToken = async (db: D1Database, id: string, ownerId?: string) =>
  (await db.prepare(`UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL${ownerId ? ' AND owner_id = ?' : ''}`).bind(Date.now(), id, ...(ownerId ? [ownerId] : [])).run()).meta.changes ?? 0;
export async function touchApiToken(db: D1Database, id: string, now: number, minIntervalMs: number): Promise<void> {
  await db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)').bind(now, id, now - minIntervalMs).run();
}

// ---------------------------------------------------------------- questions

const QUESTION_POLL_MS = 1500;
export interface QuestionState {
  id: string; title: string; group: string; choices: string[]; allowText: boolean;
  passkeyChoices: string[]; passkeyText: boolean; verified: boolean; answered: boolean;
  answer: string | null; answeredAt: number | null; answeredBy: string | null; deadlineAt: number | null; expired: boolean;
}
type QuestionRow = Pick<MessageRow, 'id' | 'title' | 'group_name' | 'choices' | 'allow_text' | 'passkey_choices' | 'passkey_text' | 'answer' | 'answer_verified' | 'answered_at' | 'answered_by' | 'deadline_at'>;

export function toQuestion(row: QuestionRow, now = Date.now()): QuestionState {
  return {
    id: row.id, title: row.title, group: row.group_name,
    choices: parseJsonArray(row.choices), allowText: row.allow_text === 1,
    passkeyChoices: parseJsonArray(row.passkey_choices), passkeyText: row.passkey_text === 1,
    verified: row.answer_verified === 1, answered: row.answer !== null,
    answer: row.answer, answeredAt: row.answered_at, answeredBy: row.answered_by,
    deadlineAt: row.deadline_at, expired: row.answer === null && row.deadline_at !== null && row.deadline_at <= now,
  };
}

const QUESTION_FIELDS = 'id, title, group_name, choices, allow_text, passkey_choices, passkey_text, answer, answer_verified, answered_at, answered_by, deadline_at';
export const getQuestionStatement = (db: D1Database, id: string) =>
  db.prepare(`SELECT ${QUESTION_FIELDS} FROM messages WHERE id = ? AND choices IS NOT NULL`).bind(id);
export const getQuestion = async (db: D1Database, id: string) => {
  const row = await getQuestionStatement(db, id).first<QuestionRow>();
  return row ? toQuestion(row) : null;
};
export type { QuestionRow };
export const questionAsker = async (db: D1Database, id: string) => {
  const row = await db.prepare('SELECT asked_by FROM messages WHERE id = ? AND choices IS NOT NULL').bind(id).first<{ asked_by: string | null }>();
  return row ? row.asked_by : undefined;
};

export async function answerQuestion(db: D1Database, id: string, answer: string, by: string, verified = false, excludeDeviceId?: string, identity?: string, owner?: string | null, session?: string): Promise<boolean> {
  const now = Date.now();
  return (await db.prepare(
    `UPDATE messages SET answer = ?, answered_at = ?, answered_by = ?, closed_at = ?, answer_verified = ?, closed_exclude_device_id = ?
     WHERE id = ? AND choices IS NOT NULL AND closed_at IS NULL AND answer IS NULL
       AND (deadline_at IS NULL OR deadline_at > ?) AND (expires_at IS NULL OR expires_at > ?)
       AND (? IS NULL OR EXISTS (SELECT 1 FROM push_logs l JOIN devices d ON d.id = l.device_id
         JOIN messages m ON m.id = l.message_id WHERE l.message_id = messages.id AND d.id = ?
         AND d.disabled = 0 AND l.hidden = 0 AND d.notification_identity = ?
         AND l.recipient_owner IS d.owner_id AND d.owner_id IS ?
         AND (? IS NULL OR (d.push_session_id = ? AND ${LIVE_SESSION_SQL})) AND ${INBOX_DELIVERY_SQL}))
       RETURNING id`
  ).bind(answer, now, by, now, verified ? 1 : 0, excludeDeviceId ?? null, id, now, now, identity ?? null, excludeDeviceId ?? null, identity ?? null, owner ?? null, session ?? null, session ?? null).first<{ id: string }>()) !== null;
}

export async function claimExpiredQuestions(db: D1Database, now: number, limit = 50): Promise<QuestionState[]> {
  const rows = await allRows<QuestionRow>(db.prepare(
    `UPDATE messages SET closed_at = ? WHERE id IN (SELECT id FROM messages WHERE closed_at IS NULL AND deadline_at <= ? AND answer IS NULL LIMIT ?) RETURNING ${QUESTION_FIELDS}`
  ).bind(now, now, limit));
  return rows.map((row) => toQuestion(row, now));
}

export async function waitForAnswer(db: D1Database, id: string, waitMs: number, { pause = sleepMs, pollMs = QUESTION_POLL_MS }: { pause?: (ms: number) => Promise<unknown>; pollMs?: number } = {}): Promise<QuestionState | null> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const state = await getQuestion(db, id);
    if (!state || state.answered || state.expired || Date.now() >= deadline) return state;
    const until = Math.min(deadline, state.deadlineAt ?? deadline);
    await pause(Math.min(pollMs, Math.max(0, until - Date.now())));
  }
}

const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
