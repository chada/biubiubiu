import { afterCursor, pageSize, toPage, type Cursor, type Page } from './pagination';
import { parseJsonArray } from './util';
import type { ApiTokenRow, DeviceRow, GroupRow, MessageRow, PushLogRow, ScheduledRow, SendTarget } from './types';

const DEVICE_INSERT_COLUMNS = `id, device_key, name, endpoint, p256dh, auth, muted_groups,
  user_id, platform, disabled, created_at, updated_at, last_seen_at, secret_hash, owner_id, install_hash`;
const DEVICE_COLUMNS = `${DEVICE_INSERT_COLUMNS}, claim_version, notification_version, notification_identity`;

// ---------------------------------------------------------------- devices

/** `devices.disabled` values. Anything non-zero receives nothing; the two differ only in why. */
export const DEVICE_PENDING = 1;
export const DEVICE_DISABLED = 2;

export function deviceApproval(disabled: number): 'active' | 'pending' | 'disabled' {
  return disabled === 0 ? 'active' : disabled === DEVICE_PENDING ? 'pending' : 'disabled';
}

export function getDeviceById(db: D1Database, id: string): Promise<DeviceRow | null> {
  return db.prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE id = ?`).bind(id).first<DeviceRow>();
}

export function getDeviceByKey(db: D1Database, deviceKey: string): Promise<DeviceRow | null> {
  return db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE device_key = ?`)
    .bind(deviceKey)
    .first<DeviceRow>();
}

export function getDeviceByEndpoint(db: D1Database, endpoint: string): Promise<DeviceRow | null> {
  return db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE endpoint = ?`)
    .bind(endpoint)
    .first<DeviceRow>();
}

export function getDeviceBySecretHash(db: D1Database, secretHash: string): Promise<DeviceRow | null> {
  return db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE secret_hash = ?`)
    .bind(secretHash)
    .first<DeviceRow>();
}

/** The most recently updated device registered by this install cookie. */
export function getDeviceByInstallHash(db: D1Database, installHash: string): Promise<DeviceRow | null> {
  return db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE install_hash = ? ORDER BY updated_at DESC LIMIT 1`)
    .bind(installHash)
    .first<DeviceRow>();
}

export async function countDevices(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS count FROM devices').first<{ count: number }>();
  return row?.count ?? 0;
}

/** Device totals for the admin overview; `disabled` covers both pending and disabled devices. */
export async function deviceStats(db: D1Database): Promise<{ total: number; disabled: number }> {
  const row = await db
    .prepare('SELECT COUNT(*) AS total, COALESCE(SUM(disabled != 0), 0) AS disabled FROM devices')
    .first<{ total: number; disabled: number }>();
  return { total: row?.total ?? 0, disabled: row?.disabled ?? 0 };
}

/** Inserts or updates a device. An existing row keeps its owner: only setDeviceOwner changes it. */
export async function upsertDevice(db: D1Database, row: DeviceRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO devices (${DEVICE_INSERT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         device_key = excluded.device_key,
         name = excluded.name,
         endpoint = excluded.endpoint,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         muted_groups = excluded.muted_groups,
         user_id = excluded.user_id,
         platform = excluded.platform,
         updated_at = excluded.updated_at,
         last_seen_at = excluded.last_seen_at,
         secret_hash = excluded.secret_hash,
         install_hash = excluded.install_hash`
    )
    .bind(
      row.id,
      row.device_key,
      row.name,
      row.endpoint,
      row.p256dh,
      row.auth,
      row.muted_groups,
      row.user_id,
      row.platform,
      row.disabled,
      row.created_at,
      row.updated_at,
      row.last_seen_at,
      row.secret_hash,
      row.owner_id,
      row.install_hash
    )
    .run();
}

/** Assigns a device to an account (or none). `approve` also clears a pending state. */
export async function setDeviceOwner(
  db: D1Database,
  id: string,
  ownerId: string | null,
  { approve = false }: { approve?: boolean } = {}
): Promise<void> {
  await db
    .prepare(
      `UPDATE devices SET owner_id = ?, disabled = CASE WHEN ? AND disabled = 1 THEN 0 ELSE disabled END, updated_at = ? WHERE id = ?`
    )
    .bind(ownerId, approve ? 1 : 0, Date.now(), id)
    .run();
}

/** Compare-and-set: no stale confirmation can replace a concurrent admin/claim decision. */
export async function claimDeviceOwner(db: D1Database, device: DeviceRow, ownerId: string): Promise<number> {
  const result = await db.prepare(`UPDATE devices SET owner_id = ?,
    disabled = CASE WHEN owner_id IS NULL AND disabled = 1 THEN 0 ELSE disabled END,
    updated_at = ? WHERE id = ? AND claim_version = ? AND owner_id IS ? AND disabled = ? AND secret_hash IS ? RETURNING id`)
    .bind(ownerId, Date.now(), device.id, device.claim_version, device.owner_id, device.disabled, device.secret_hash).all();
  return result.results.length;
}

export async function listDevicesByOwner(db: D1Database, ownerId: string): Promise<DeviceRow[]> {
  const { results } = await db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE owner_id = ? ORDER BY created_at ASC`)
    .bind(ownerId)
    .all<DeviceRow>();
  return results ?? [];
}

export async function listDevices(db: D1Database): Promise<DeviceRow[]> {
  const { results } = await db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices ORDER BY created_at ASC`)
    .all<DeviceRow>();
  return results ?? [];
}

/**
 * Approved devices matched by `target`. With `target.ownerScope` (a personal token), every
 * kind of target is narrowed to that account's devices: this is the one place sends are scoped.
 */
export async function listDevicesForTarget(db: D1Database, target: SendTarget): Promise<DeviceRow[]> {
  const where = ['disabled = 0'];
  const params: unknown[] = [];
  if (target.ownerScope) {
    where.push('owner_id = ?');
    params.push(target.ownerScope);
  }
  if (target.deviceKeys && target.deviceKeys.length > 0) {
    where.push(`device_key IN (${target.deviceKeys.map(() => '?').join(',')})`);
    params.push(...target.deviceKeys);
  } else if (target.userId) {
    where.push('user_id = ?');
    params.push(target.userId);
  } else if (target.toGroup) {
    where.push(
      'id IN (SELECT dg.device_id FROM device_groups dg JOIN groups g ON g.id = dg.group_id WHERE g.name = ?)'
    );
    params.push(target.toGroup);
  }
  const { results } = await db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE ${where.join(' AND ')}`)
    .bind(...params)
    .all<DeviceRow>();
  return results ?? [];
}

export async function updateDeviceFields(
  db: D1Database,
  id: string,
  fields: Partial<Pick<DeviceRow, 'name' | 'muted_groups' | 'disabled'>>
): Promise<void> {
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [column, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    sets.push(`${column} = ?`);
    values.push(value);
  }
  if (sets.length === 0) return;
  sets.push('updated_at = ?');
  values.push(Date.now(), id);
  await db.prepare(`UPDATE devices SET ${sets.join(', ')} WHERE id = ?`).bind(...values).run();
}

export async function rotateDeviceKey(db: D1Database, id: string, deviceKey: string): Promise<void> {
  await db
    .prepare('UPDATE devices SET device_key = ?, updated_at = ? WHERE id = ?')
    .bind(deviceKey, Date.now(), id)
    .run();
}

export async function deleteDevice(db: D1Database, id: string): Promise<void> {
  await deleteDeviceStatement(db, id).run();
}

export function deleteDeviceStatement(db: D1Database, id: string, notificationVersion?: string): D1PreparedStatement {
  return notificationVersion === undefined
    ? db.prepare('DELETE FROM devices WHERE id = ?').bind(id)
    : db.prepare('DELETE FROM devices WHERE id = ? AND notification_version = ?').bind(id, notificationVersion);
}

export type BulkDeviceChange =
  | { kind: 'disabled'; disabled: boolean }
  | { kind: 'delete' }
  | { kind: 'addToGroup'; groupId: number }
  | { kind: 'owner'; ownerId: string | null };

/**
 * Applies one change to many devices in a single batch (one statement per device, so no
 * statement nears D1's bound-parameter limit). Returns the ids that matched a device.
 */
export async function bulkChangeDevices(db: D1Database, ids: string[], change: BulkDeviceChange): Promise<string[]> {
  const now = Date.now();
  const statement = (id: string): D1PreparedStatement => {
    switch (change.kind) {
      case 'disabled':
        return db
          .prepare('UPDATE devices SET disabled = ?, updated_at = ? WHERE id = ? RETURNING id')
          .bind(change.disabled ? DEVICE_DISABLED : 0, now, id);
      case 'delete':
        return db.prepare('DELETE FROM devices WHERE id = ? RETURNING id').bind(id);
      case 'addToGroup':
        // Only the existence check: the insert below skips devices that are already members.
        return db.prepare('SELECT id FROM devices WHERE id = ?').bind(id);
      case 'owner':
        return db
          .prepare('UPDATE devices SET owner_id = ?, updated_at = ? WHERE id = ? RETURNING id')
          .bind(change.ownerId, now, id);
    }
  };
  const unique = [...new Set(ids)];
  const statements = unique.map(statement);
  if (change.kind === 'addToGroup') {
    statements.push(
      ...unique.map((id) =>
        db
          .prepare(
            `INSERT OR IGNORE INTO device_groups (device_id, group_id)
             SELECT id, ? FROM devices WHERE id = ?`
          )
          .bind(change.groupId, id)
      )
    );
  }
  const results = await db.batch<{ id: string }>(statements);
  return results.slice(0, unique.length).flatMap((r) => r.results.map((row) => row.id));
}

/** A device's last_seen_at is rewritten at most this often, so inbox polling stays read-only. */
export const DEVICE_TOUCH_INTERVAL_MS = 3600_000;

/**
 * Records that the device itself contacted the server (it holds the device secret).
 * Skips the write while the stored value is younger than DEVICE_TOUCH_INTERVAL_MS.
 */
export async function touchDeviceActivity(db: D1Database, device: DeviceRow, now = Date.now()): Promise<void> {
  if (device.last_seen_at !== null && now - device.last_seen_at < DEVICE_TOUCH_INTERVAL_MS) return;
  await db
    .prepare('UPDATE devices SET last_seen_at = ? WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)')
    .bind(now, device.id, now - DEVICE_TOUCH_INTERVAL_MS)
    .run();
}

/**
 * Deletes devices with no activity since `before`. A row without last_seen_at falls back
 * to updated_at, then created_at, so a device is never judged on a missing value.
 */
export async function pruneInactiveDevices(db: D1Database, before: number): Promise<number> {
  // Counted with RETURNING: meta.changes would include the cascaded device_groups rows.
  const { results } = await db
    .prepare('DELETE FROM devices WHERE COALESCE(last_seen_at, updated_at, created_at) < ? RETURNING id')
    .bind(before)
    .all<{ id: string }>();
  return results.length;
}

// ---------------------------------------------------------------- device groups

/** The `default` group: always id 1 (see 0007_device_groups.sql). New devices join it; it can't be deleted. */
export const DEFAULT_GROUP_ID = 1;

export interface GroupWithCount extends GroupRow {
  device_count: number;
}

/** All groups with their member counts, `default` first, then by name. */
export async function listGroups(db: D1Database): Promise<GroupWithCount[]> {
  const { results } = await db
    .prepare(
      `SELECT g.id, g.name, g.created_at, COUNT(dg.device_id) AS device_count
       FROM groups g LEFT JOIN device_groups dg ON dg.group_id = g.id
       GROUP BY g.id ORDER BY g.id = ${DEFAULT_GROUP_ID} DESC, g.name ASC`
    )
    .all<GroupWithCount>();
  return results ?? [];
}

export function getGroupById(db: D1Database, id: number): Promise<GroupRow | null> {
  return db.prepare('SELECT id, name, created_at FROM groups WHERE id = ?').bind(id).first<GroupRow>();
}

export function getGroupByName(db: D1Database, name: string): Promise<GroupRow | null> {
  return db.prepare('SELECT id, name, created_at FROM groups WHERE name = ?').bind(name).first<GroupRow>();
}

/** Creates a group; null when the name is taken. */
export function createGroup(db: D1Database, name: string): Promise<GroupRow | null> {
  return db
    .prepare('INSERT INTO groups (name, created_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING RETURNING id, name, created_at')
    .bind(name, Date.now())
    .first<GroupRow>();
}

/** Renames a group; false when another group already has the name. */
export async function renameGroup(db: D1Database, id: number, name: string): Promise<boolean> {
  const res = await db
    .prepare('UPDATE groups SET name = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM groups WHERE name = ? AND id != ?)')
    .bind(name, id, name, id)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

/** Deletes a group and its memberships (by cascade); devices are never deleted. */
export async function deleteGroup(db: D1Database, id: number): Promise<number> {
  const res = await db.prepare('DELETE FROM groups WHERE id = ?').bind(id).run();
  return res.meta.changes ?? 0;
}

/** Group names per device id, sorted by name. Without `deviceId`, for every device. */
export async function deviceGroupNames(db: D1Database, deviceId?: string): Promise<Map<string, string[]>> {
  const { results } = await db
    .prepare(
      `SELECT dg.device_id, g.name FROM device_groups dg JOIN groups g ON g.id = dg.group_id
       ${deviceId ? 'WHERE dg.device_id = ?' : ''} ORDER BY g.name ASC`
    )
    .bind(...(deviceId ? [deviceId] : []))
    .all<{ device_id: string; name: string }>();
  const byDevice = new Map<string, string[]>();
  for (const row of results ?? []) {
    const names = byDevice.get(row.device_id);
    if (names) names.push(row.name);
    else byDevice.set(row.device_id, [row.name]);
  }
  return byDevice;
}

/** One device's group names, sorted by name. */
export async function groupsOfDevice(db: D1Database, deviceId: string): Promise<string[]> {
  return (await deviceGroupNames(db, deviceId)).get(deviceId) ?? [];
}

/** Puts a device in the `default` group. A no-op if it's already there. */
export async function joinDefaultGroup(db: D1Database, deviceId: string): Promise<void> {
  await db
    .prepare('INSERT OR IGNORE INTO device_groups (device_id, group_id) SELECT ?, id FROM groups WHERE id = ?')
    .bind(deviceId, DEFAULT_GROUP_ID)
    .run();
}

/** Replaces a device's memberships with exactly these groups. */
export async function setDeviceGroups(db: D1Database, deviceId: string, groupIds: number[]): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM device_groups WHERE device_id = ?').bind(deviceId),
    ...[...new Set(groupIds)].map((groupId) =>
      db.prepare('INSERT INTO device_groups (device_id, group_id) VALUES (?, ?)').bind(deviceId, groupId)
    ),
  ]);
}

// ---------------------------------------------------------------- messages

export async function insertMessage(db: D1Database, row: MessageRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO messages (id, notif_id, title, subtitle, body, body_type, url, group_name, icon, image,
         level, badge, copy_text, action, is_archive, encrypted, ciphertext, iv, ttl_seconds, created_at,
         expires_at, read, choices, deadline_at, asked_by, allow_text, passkey_choices, passkey_text,
         source, severity, fingerprint, data, event_owner, silenced)
       VALUES (${Array(34).fill('?').join(', ')})`
    )
    .bind(
      row.id,
      row.notif_id,
      row.title,
      row.subtitle,
      row.body,
      row.body_type,
      row.url,
      row.group_name,
      row.icon,
      row.image,
      row.level,
      row.badge,
      row.copy_text,
      row.action,
      row.is_archive,
      row.encrypted,
      row.ciphertext,
      row.iv,
      row.ttl_seconds,
      row.created_at,
      row.expires_at,
      row.read,
      row.choices,
      row.deadline_at,
      row.asked_by,
      row.allow_text,
      row.passkey_choices,
      row.passkey_text,
      row.source,
      row.severity,
      row.fingerprint,
      row.data,
      row.event_owner,
      row.silenced
    )
    .run();
}

/**
 * Deletes archived messages with this notification id. With `ownerScope`, only messages that
 * went to that account's devices and no one else's, so a personal token can't erase others' history.
 */
export async function deleteMessagesByNotifId(db: D1Database, notifId: string, ownerScope?: string): Promise<number> {
  if (!ownerScope) {
    const res = await db.prepare('DELETE FROM messages WHERE notif_id = ?').bind(notifId).run();
    return res.meta.changes ?? 0;
  }
  const res = await db
    .prepare(
      `DELETE FROM messages WHERE notif_id = ?
         AND EXISTS (SELECT 1 FROM push_logs l JOIN devices d ON d.id = l.device_id
                     WHERE l.message_id = messages.id AND d.owner_id = ?)
         AND NOT EXISTS (SELECT 1 FROM push_logs l LEFT JOIN devices d ON d.id = l.device_id
                         WHERE l.message_id = messages.id AND (d.owner_id IS NULL OR d.owner_id != ?))`
    )
    .bind(notifId, ownerScope, ownerScope)
    .run();
  return res.meta.changes ?? 0;
}

export function getMessage(db: D1Database, id: string): Promise<MessageRow | null> {
  return db.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first<MessageRow>();
}

export interface MessageListOptions {
  group?: string;
  limit?: number;
  /** Older than this `created_at` (ms). Kept for older clients; `cursor` does not skip timestamp ties. */
  before?: number;
  cursor?: Cursor | null;
  /** Case-insensitive substring of the title, subtitle or body. */
  q?: string;
  /** Inclusive lower bound on `created_at` (ms). */
  since?: number;
  /** Exclusive upper bound on `created_at` (ms). */
  until?: number;
  /** Only questions still waiting for an answer (device inbox). */
  open?: boolean;
}

export interface MessageListResult {
  messages: MessageRow[];
  /** Pass back as `cursor` (with the same filters) for the next, older page; null on the last page. */
  nextCursor: string | null;
  groups: string[];
  unread: number;
}

export async function listMessages(
  db: D1Database,
  options: MessageListOptions = {}
): Promise<MessageListResult> {
  const now = Date.now();
  const limit = pageSize(options.limit);
  const conditions = ['m.is_archive = 1', '(m.expires_at IS NULL OR m.expires_at > ?)'];
  const bindings: unknown[] = [now];
  if (options.group) {
    conditions.push('m.group_name = ?');
    bindings.push(options.group);
  }
  if (options.before) {
    conditions.push('m.created_at < ?');
    bindings.push(options.before);
  }
  if (options.since !== undefined) {
    conditions.push('m.created_at >= ?');
    bindings.push(options.since);
  }
  if (options.until !== undefined) {
    conditions.push('m.created_at < ?');
    bindings.push(options.until);
  }
  const q = options.q?.trim();
  if (q) {
    const pattern = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    conditions.push(
      "(m.title LIKE ? ESCAPE '\\' OR m.subtitle LIKE ? ESCAPE '\\' OR m.body LIKE ? ESCAPE '\\')"
    );
    bindings.push(pattern, pattern, pattern);
  }
  if (options.cursor) {
    const after = afterCursor(options.cursor, 'm');
    conditions.push(after.sql);
    bindings.push(...after.bindings);
  }
  const { results } = await db
    .prepare(
      `SELECT m.* FROM messages m WHERE ${conditions.join(' AND ')}
       ORDER BY m.created_at DESC, m.id DESC LIMIT ?`
    )
    .bind(...bindings, limit + 1)
    .all<MessageRow>();
  const page = toPage(results ?? [], limit);

  const { results: groupRows } = await db
    .prepare(
      'SELECT DISTINCT group_name FROM messages WHERE is_archive = 1 AND (expires_at IS NULL OR expires_at > ?) ORDER BY group_name'
    )
    .bind(now)
    .all<{ group_name: string }>();

  const unreadRow = await db
    .prepare(
      'SELECT COUNT(*) AS count FROM messages WHERE is_archive = 1 AND read = 0 AND (expires_at IS NULL OR expires_at > ?)'
    )
    .bind(now)
    .first<{ count: number }>();

  return {
    messages: page.items,
    nextCursor: page.nextCursor,
    groups: (groupRows ?? []).map((r) => r.group_name),
    unread: unreadRow?.count ?? 0,
  };
}

export async function countUnread(db: D1Database): Promise<number> {
  const row = await db
    .prepare(
      'SELECT COUNT(*) AS count FROM messages WHERE is_archive = 1 AND read = 0 AND (expires_at IS NULL OR expires_at > ?)'
    )
    .bind(Date.now())
    .first<{ count: number }>();
  return row?.count ?? 0;
}

// Reading a message acknowledges it: its re-alerts stop (here and in the device inbox below).

export async function markMessageRead(db: D1Database, id: string): Promise<void> {
  await db.batch([
    db.prepare('UPDATE messages SET read = 1 WHERE id = ?').bind(id),
    db.prepare('DELETE FROM realerts WHERE message_id = ?').bind(id),
  ]);
}

export async function markAllMessagesRead(db: D1Database): Promise<void> {
  await db.batch([db.prepare('UPDATE messages SET read = 1 WHERE read = 0'), db.prepare('DELETE FROM realerts')]);
}

export async function deleteMessage(db: D1Database, id: string): Promise<number> {
  const res = await db.prepare('DELETE FROM messages WHERE id = ?').bind(id).run();
  return res.meta.changes ?? 0;
}

export async function deleteExpiredMessages(db: D1Database): Promise<number> {
  const res = await db
    .prepare('DELETE FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?')
    .bind(Date.now())
    .run();
  return res.meta.changes ?? 0;
}

// ---------------------------------------------------------------- retention

/** Rows deleted per statement, and statements per run, so one cleanup stays well inside a cron's limits. */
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

/**
 * Retains sent and silenced inbox logs as long as their archived message remains.
 */
export function pruneDeliveryLogs(db: D1Database, before: number): Promise<number> {
  return pruneInBatches(
    db
      .prepare(
        `DELETE FROM push_logs WHERE id IN (
           SELECT l.id FROM push_logs l LEFT JOIN messages m ON m.id = l.message_id
           WHERE l.created_at < ?
             AND (NOT ${INBOX_DELIVERY_SQL} OR m.id IS NULL OR m.is_archive = 0
                  OR (m.expires_at IS NOT NULL AND m.expires_at <= ?))
           LIMIT ${PRUNE_BATCH})`
      )
      .bind(before, Date.now())
  );
}

/** Deletes finished scheduled pushes (sent, failed or canceled) from before `before`. */
export function pruneScheduled(db: D1Database, before: number): Promise<number> {
  return pruneInBatches(
    db
      .prepare(
        `DELETE FROM scheduled WHERE id IN (
           SELECT id FROM scheduled
           WHERE status IN ('sent', 'failed', 'canceled') AND COALESCE(sent_at, scheduled_at) < ?
           LIMIT ${PRUNE_BATCH})`
      )
      .bind(before)
  );
}

// ---------------------------------------------------------------- device inbox

// A device's inbox includes sent pushes and event silences, but not ordinary skips or re-alerts.
// `read` comes from the device's own log row, not the global messages.read flag.
export const INBOX_DELIVERY_SQL = `(l.status = 'sent' OR
  (l.status = 'skipped' AND m.silenced = 1 AND substr(COALESCE(l.error, ''), 1, 8) = 'silence:'))`;
const MESSAGE_FIELDS = `m.id, m.notif_id, m.title, m.subtitle, m.body, m.body_type, m.url, m.group_name,
  m.source, m.severity, m.fingerprint, m.data, m.event_owner, m.silenced,
  m.icon, m.image, m.level, m.badge, m.copy_text, m.action, m.is_archive, m.encrypted, m.ciphertext,
  m.iv, m.ttl_seconds, m.created_at, m.expires_at, m.choices, m.answer, m.answered_at, m.answered_by,
  m.deadline_at, m.allow_text, m.passkey_choices, m.passkey_text, m.answer_verified`;
const INBOX_FROM = `FROM push_logs l JOIN messages m ON m.id = l.message_id
  WHERE l.device_id = ? AND ${INBOX_DELIVERY_SQL} AND l.hidden = 0
    AND m.is_archive = 1 AND (m.expires_at IS NULL OR m.expires_at > ?)`;

export async function listDeviceMessages(
  db: D1Database,
  deviceId: string,
  options: MessageListOptions = {}
): Promise<MessageListResult> {
  const now = Date.now();
  const limit = pageSize(options.limit);
  const conditions: string[] = [];
  const bindings: unknown[] = [deviceId, now];
  if (options.group) {
    conditions.push('m.group_name = ?');
    bindings.push(options.group);
  }
  if (options.open) {
    conditions.push('m.choices IS NOT NULL AND m.answer IS NULL AND (m.deadline_at IS NULL OR m.deadline_at > ?)');
    bindings.push(now);
  }
  if (options.before) {
    conditions.push('m.created_at < ?');
    bindings.push(options.before);
  }
  if (options.cursor) {
    const after = afterCursor(options.cursor, 'm');
    conditions.push(after.sql);
    bindings.push(...after.bindings);
  }
  const extra = conditions.map((c) => ` AND ${c}`).join('');
  const { results } = await db
    .prepare(
      `SELECT ${MESSAGE_FIELDS}, CASE WHEN l.read_at IS NULL THEN 0 ELSE 1 END AS read
       ${INBOX_FROM}${extra} ORDER BY m.created_at DESC, m.id DESC LIMIT ?`
    )
    .bind(...bindings, limit + 1)
    .all<MessageRow>();
  const page = toPage(results ?? [], limit);

  const { results: groupRows } = await db
    .prepare(`SELECT DISTINCT m.group_name ${INBOX_FROM} ORDER BY m.group_name`)
    .bind(deviceId, now)
    .all<{ group_name: string }>();

  return {
    messages: page.items,
    nextCursor: page.nextCursor,
    groups: (groupRows ?? []).map((r) => r.group_name),
    unread: await countDeviceUnread(db, deviceId),
  };
}

export function getDeviceMessage(db: D1Database, deviceId: string, id: string): Promise<MessageRow | null> {
  return db
    .prepare(
      `SELECT ${MESSAGE_FIELDS}, CASE WHEN l.read_at IS NULL THEN 0 ELSE 1 END AS read
       ${INBOX_FROM} AND m.id = ? LIMIT 1`
    )
    .bind(deviceId, Date.now(), id)
    .first<MessageRow>();
}

export async function countDeviceUnread(db: D1Database, deviceId: string): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS count ${INBOX_FROM} AND l.read_at IS NULL`)
    .bind(deviceId, Date.now())
    .first<{ count: number }>();
  return row?.count ?? 0;
}

/** The caller checked that `id` is in this device's inbox. */
export async function markDeviceMessageRead(db: D1Database, deviceId: string, id: string): Promise<void> {
  await db.batch([
    db
      .prepare(
        `UPDATE push_logs AS l SET read_at = ?
         WHERE l.device_id = ? AND l.message_id = ? AND l.read_at IS NULL AND l.hidden = 0
           AND EXISTS (SELECT 1 FROM messages m WHERE m.id = l.message_id AND ${INBOX_DELIVERY_SQL})`
      )
      .bind(Date.now(), deviceId, id),
    db.prepare('DELETE FROM realerts WHERE message_id = ?').bind(id),
  ]);
}

export async function markDeviceMessageUnread(db: D1Database, deviceId: string, id: string): Promise<void> {
  await db
    .prepare(
      `UPDATE push_logs AS l SET read_at = NULL
       WHERE l.device_id = ? AND l.message_id = ? AND l.read_at IS NOT NULL AND l.hidden = 0
         AND EXISTS (SELECT 1 FROM messages m WHERE m.id = l.message_id AND ${INBOX_DELIVERY_SQL})`
    )
    .bind(deviceId, id)
    .run();
}

export async function markAllDeviceMessagesRead(db: D1Database, deviceId: string): Promise<void> {
  await db.batch([
    db
      .prepare(
        `DELETE FROM realerts WHERE message_id IN (
           SELECT l.message_id FROM push_logs l JOIN messages m ON m.id = l.message_id
           WHERE l.device_id = ? AND ${INBOX_DELIVERY_SQL} AND l.hidden = 0)`
      )
      .bind(deviceId),
    db
      .prepare(
        `UPDATE push_logs AS l SET read_at = ?
         WHERE l.device_id = ? AND l.hidden = 0 AND l.read_at IS NULL
           AND EXISTS (SELECT 1 FROM messages m WHERE m.id = l.message_id AND ${INBOX_DELIVERY_SQL})`
      )
      .bind(Date.now(), deviceId),
  ]);
}

/** Hides a message from one inbox and acknowledges its re-alert; the archive is kept. */
export async function hideDeviceMessage(db: D1Database, deviceId: string, id: string): Promise<number> {
  const [, hidden] = await db.batch([
    db.prepare(
      `DELETE FROM realerts WHERE message_id = ? AND EXISTS (
         SELECT 1 FROM push_logs l JOIN messages m ON m.id = l.message_id
         WHERE l.device_id = ? AND l.message_id = ? AND l.hidden = 0 AND ${INBOX_DELIVERY_SQL})`
    ).bind(id, deviceId, id),
    db.prepare(
        `UPDATE push_logs AS l SET hidden = 1
         WHERE l.device_id = ? AND l.message_id = ? AND l.hidden = 0
           AND EXISTS (SELECT 1 FROM messages m WHERE m.id = l.message_id AND ${INBOX_DELIVERY_SQL})`
      )
      .bind(deviceId, id),
  ]);
  return hidden.meta.changes ?? 0;
}

// ---------------------------------------------------------------- push logs

export function pushLogStatement(
  db: D1Database,
  log: Omit<PushLogRow, 'id' | 'read_at' | 'hidden'> & { device_version?: string; device_identity?: string }
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO push_logs (message_id, device_id, device_name, title, status, http_status, error, created_at, device_version, device_identity)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      log.message_id,
      log.device_id,
      log.device_name,
      log.title,
      log.status,
      log.http_status,
      log.error,
      log.created_at,
      log.device_version ?? null,
      log.device_identity ?? null
    );
}

export interface PushLogWithMessage extends PushLogRow {
  message_title: string | null;
  message_group: string | null;
}

/** `realert`: a critical message pushed again to a device that already has it in its inbox. */
export const PUSH_LOG_STATUSES = ['sent', 'failed', 'skipped', 'realert'] as const;
export type PushLogStatus = (typeof PUSH_LOG_STATUSES)[number];

export interface PushLogListOptions {
  limit?: number;
  cursor?: Cursor | null;
  status?: PushLogStatus;
  deviceId?: string;
  /** Inclusive lower bound on `created_at` (ms). */
  since?: number;
  /** Exclusive upper bound on `created_at` (ms). */
  until?: number;
}

export async function listPushLogs(
  db: D1Database,
  options: PushLogListOptions = {}
): Promise<Page<PushLogWithMessage>> {
  const limit = pageSize(options.limit);
  const conditions: string[] = [];
  const bindings: unknown[] = [];
  if (options.status) {
    conditions.push('l.status = ?');
    bindings.push(options.status);
  }
  if (options.deviceId) {
    conditions.push('l.device_id = ?');
    bindings.push(options.deviceId);
  }
  if (options.since !== undefined) {
    conditions.push('l.created_at >= ?');
    bindings.push(options.since);
  }
  if (options.until !== undefined) {
    conditions.push('l.created_at < ?');
    bindings.push(options.until);
  }
  if (options.cursor) {
    const after = afterCursor(options.cursor, 'l');
    conditions.push(after.sql);
    bindings.push(...after.bindings);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const { results } = await db
    .prepare(
      `SELECT l.*, m.title AS message_title, m.group_name AS message_group
       FROM push_logs l LEFT JOIN messages m ON m.id = l.message_id
       ${where} ORDER BY l.created_at DESC, l.id DESC LIMIT ?`
    )
    .bind(...bindings, limit + 1)
    .all<PushLogWithMessage>();
  return toPage(results ?? [], limit, (row) => row.created_at);
}

/** Delivery counts per status since `since`. */
export async function pushLogStats(db: D1Database, since: number): Promise<Record<string, number>> {
  const { results } = await db
    .prepare('SELECT status, COUNT(*) AS count FROM push_logs WHERE created_at >= ? GROUP BY status')
    .bind(since)
    .all<{ status: string; count: number }>();
  return Object.fromEntries((results ?? []).map((r) => [r.status, r.count]));
}

// ---------------------------------------------------------------- scheduled

export async function insertScheduled(
  db: D1Database,
  row: Pick<ScheduledRow, 'id' | 'payload' | 'scheduled_at' | 'created_at'>
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO scheduled (id, payload, scheduled_at, status, created_at) VALUES (?, ?, ?, 'pending', ?)`
    )
    .bind(row.id, row.payload, row.scheduled_at, row.created_at)
    .run();
}

export const SCHEDULED_STATUSES = ['pending', 'sending', 'sent', 'failed', 'canceled'] as const;
export type ScheduledStatus = (typeof SCHEDULED_STATUSES)[number];

export interface ScheduledListOptions {
  limit?: number;
  cursor?: Cursor | null;
  status?: ScheduledStatus;
}

/** Latest `scheduled_at` first; with `status`, served by idx_scheduled_pending. */
export async function listScheduled(
  db: D1Database,
  options: ScheduledListOptions = {}
): Promise<Page<ScheduledRow>> {
  const limit = pageSize(options.limit);
  const conditions: string[] = [];
  const bindings: unknown[] = [];
  if (options.status) {
    conditions.push('s.status = ?');
    bindings.push(options.status);
  }
  if (options.cursor) {
    const after = afterCursor(options.cursor, 's', 'scheduled_at');
    conditions.push(after.sql);
    bindings.push(...after.bindings);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const { results } = await db
    .prepare(`SELECT s.* FROM scheduled s ${where} ORDER BY s.scheduled_at DESC, s.id DESC LIMIT ?`)
    .bind(...bindings, limit + 1)
    .all<ScheduledRow>();
  return toPage(results ?? [], limit, (row) => row.scheduled_at);
}

export async function cancelScheduled(db: D1Database, id: string): Promise<number> {
  const res = await db
    .prepare(`UPDATE scheduled SET status = 'canceled' WHERE id = ? AND status = 'pending'`)
    .bind(id)
    .run();
  return res.meta.changes ?? 0;
}

export async function dueScheduled(db: D1Database, at: number, limit = 50): Promise<Pick<ScheduledRow, 'id'>[]> {
  const { results } = await db
    .prepare(
      `SELECT id FROM scheduled WHERE status = 'pending' AND scheduled_at <= ? ORDER BY scheduled_at ASC LIMIT ?`
    )
    .bind(at, limit)
    .all<Pick<ScheduledRow, 'id'>>();
  return results ?? [];
}

/**
 * Atomically moves a pending row to 'sending' and returns its payload, or null when another
 * run already claimed (or canceled) it. While 'sending', sent_at holds the claim time.
 */
export async function claimScheduled(db: D1Database, id: string, at: number): Promise<string | null> {
  const row = await db
    .prepare(
      `UPDATE scheduled SET status = 'sending', sent_at = ? WHERE id = ? AND status = 'pending' RETURNING payload`
    )
    .bind(at, id)
    .first<{ payload: string }>();
  return row?.payload ?? null;
}

/** Fails rows left in 'sending' by a crashed run. Not retried: they may already have gone out. */
export async function failStaleScheduled(db: D1Database, claimedBefore: number): Promise<number> {
  const res = await db
    .prepare(
      `UPDATE scheduled SET status = 'failed', error = 'interrupted while sending'
       WHERE status = 'sending' AND sent_at < ?`
    )
    .bind(claimedBefore)
    .run();
  return res.meta.changes ?? 0;
}

export async function completeScheduled(
  db: D1Database,
  id: string,
  status: 'sent' | 'failed',
  error?: string
): Promise<boolean> {
  // Cleanup may have failed this claim while delivery awaited the push service.
  const result = await db
    .prepare("UPDATE scheduled SET status = ?, sent_at = ?, error = ? WHERE id = ? AND status = 'sending'")
    .bind(status, Date.now(), error ?? null, id)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

// ---------------------------------------------------------------- re-alerts

export async function insertRealert(
  db: D1Database,
  row: { message_id: string; payload: string; retry_seconds: number; next_alert_at: number; expire_at: number }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO realerts (message_id, payload, retry_seconds, next_alert_at, expire_at) VALUES (?, ?, ?, ?, ?)`
    )
    .bind(row.message_id, row.payload, row.retry_seconds, row.next_alert_at, row.expire_at)
    .run();
}

/**
 * Drops re-alerts whose next one falls after `expire_at`, and those of questions past their
 * deadline (re-sending one would bring back a question nobody can answer), then lists those
 * due at `at`. A due re-alert still goes out when the cron runs a little after `expire_at`.
 */
export async function dueRealerts(
  db: D1Database,
  at: number,
  limit = 50
): Promise<{ message_id: string; next_alert_at: number; retry_seconds: number }[]> {
  await db
    .prepare(
      `DELETE FROM realerts WHERE next_alert_at > expire_at
         OR message_id IN (SELECT r.message_id FROM realerts r JOIN messages m ON m.id = r.message_id
                           WHERE m.deadline_at <= ?)`
    )
    .bind(at)
    .run();
  const { results } = await db
    .prepare(
      `SELECT message_id, next_alert_at, retry_seconds FROM realerts
       WHERE next_alert_at <= ? ORDER BY next_alert_at LIMIT ?`
    )
    .bind(at, limit)
    .all<{ message_id: string; next_alert_at: number; retry_seconds: number }>();
  return results ?? [];
}

/** Moves a due re-alert to `next`; its payload, or null when another run claimed it first. */
export async function claimRealert(db: D1Database, messageId: string, due: number, next: number): Promise<string | null> {
  const row = await db
    .prepare(
      `UPDATE realerts SET next_alert_at = ? WHERE message_id = ? AND next_alert_at = ? RETURNING payload`
    )
    .bind(next, messageId, due)
    .first<{ payload: string }>();
  return row?.payload ?? null;
}

/** Ends a message's re-alerts without it being read (its sender's account is gone). */
export async function ackRealert(db: D1Database, messageId: string): Promise<void> {
  await db.prepare('DELETE FROM realerts WHERE message_id = ?').bind(messageId).run();
}

/** Devices that already have `messageId` in their inbox. */
export async function devicesWithMessage(db: D1Database, messageId: string): Promise<Set<string>> {
  const { results } = await db
    .prepare(`SELECT DISTINCT device_id FROM push_logs WHERE message_id = ? AND status = 'sent'`)
    .bind(messageId)
    .all<{ device_id: string }>();
  return new Set((results ?? []).map((r) => r.device_id));
}

// ---------------------------------------------------------------- api tokens

const TOKEN_COLUMNS = 'id, name, token_hash, scopes, created_at, last_used_at, revoked_at, owner_id';

export async function insertApiToken(db: D1Database, row: ApiTokenRow): Promise<void> {
  await db
    .prepare(`INSERT INTO api_tokens (${TOKEN_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(row.id, row.name, row.token_hash, row.scopes, row.created_at, row.last_used_at, row.revoked_at, row.owner_id)
    .run();
}

export async function listApiTokens(db: D1Database): Promise<ApiTokenRow[]> {
  const res = await db
    .prepare(`SELECT ${TOKEN_COLUMNS} FROM api_tokens ORDER BY created_at DESC`)
    .all<ApiTokenRow>();
  return res.results ?? [];
}

/** Active (not revoked) token by the sha256 hex of its plain value. */
export function getActiveApiTokenByHash(db: D1Database, tokenHash: string): Promise<ApiTokenRow | null> {
  return db
    .prepare(`SELECT ${TOKEN_COLUMNS} FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL`)
    .bind(tokenHash)
    .first<ApiTokenRow>();
}

/** One account's personal tokens, newest first. */
export async function listApiTokensByOwner(db: D1Database, ownerId: string): Promise<ApiTokenRow[]> {
  const res = await db
    .prepare(`SELECT ${TOKEN_COLUMNS} FROM api_tokens WHERE owner_id = ? ORDER BY created_at DESC`)
    .bind(ownerId)
    .all<ApiTokenRow>();
  return res.results ?? [];
}

/**
 * Revokes an active token; returns 0 when it does not exist or is already revoked. With
 * `ownerId`, only that account's own token.
 */
export async function revokeApiToken(db: D1Database, id: string, ownerId?: string): Promise<number> {
  const res = await db
    .prepare(
      `UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL${ownerId ? ' AND owner_id = ?' : ''}`
    )
    .bind(Date.now(), id, ...(ownerId ? [ownerId] : []))
    .run();
  return res.meta.changes ?? 0;
}

/** Records use, but writes at most once per `minIntervalMs` per token. */
export async function touchApiToken(
  db: D1Database,
  id: string,
  now: number,
  minIntervalMs: number
): Promise<void> {
  await db
    .prepare(
      'UPDATE api_tokens SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)'
    )
    .bind(now, id, now - minIntervalMs)
    .run();
}

// ---------------------------------------------------------------- questions

const QUESTION_POLL_MS = 1500;

/** A question's state: its choices, the first answer if any, and its deadline. */
export interface QuestionState {
  id: string;
  title: string;
  group: string;
  choices: string[];
  /** Also takes a typed answer. */
  allowText: boolean;
  /** Choices that count only with a passkey; empty when none do. */
  passkeyChoices: string[];
  /** A typed answer needs a passkey. */
  passkeyText: boolean;
  /** The answer was confirmed with a passkey. */
  verified: boolean;
  answered: boolean;
  answer: string | null;
  answeredAt: number | null;
  answeredBy: string | null;
  deadlineAt: number | null;
  /** Unanswered and past its deadline: it can no longer be answered. */
  expired: boolean;
}

type QuestionRow = Pick<
  MessageRow,
  | 'id'
  | 'title'
  | 'group_name'
  | 'choices'
  | 'allow_text'
  | 'passkey_choices'
  | 'passkey_text'
  | 'answer'
  | 'answer_verified'
  | 'answered_at'
  | 'answered_by'
  | 'deadline_at'
>;

function toQuestion(row: QuestionRow, now = Date.now()): QuestionState {
  return {
    id: row.id,
    title: row.title,
    group: row.group_name,
    choices: parseJsonArray(row.choices),
    allowText: row.allow_text === 1,
    passkeyChoices: parseJsonArray(row.passkey_choices),
    passkeyText: row.passkey_text === 1,
    verified: row.answer_verified === 1,
    answered: row.answer !== null,
    answer: row.answer,
    answeredAt: row.answered_at,
    answeredBy: row.answered_by,
    deadlineAt: row.deadline_at,
    expired: row.answer === null && row.deadline_at !== null && row.deadline_at <= now,
  };
}

const QUESTION_FIELDS =
  'id, title, group_name, choices, allow_text, passkey_choices, passkey_text, answer, answer_verified, answered_at, answered_by, deadline_at';

/** Null when the message does not exist or is not a question. */
export async function getQuestion(db: D1Database, id: string): Promise<QuestionState | null> {
  const row = await db
    .prepare(`SELECT ${QUESTION_FIELDS} FROM messages WHERE id = ? AND choices IS NOT NULL`)
    .bind(id)
    .first<QuestionRow>();
  return row ? toQuestion(row) : null;
}

/** Who asked this question: undefined if there is no such question, null if it predates asked_by. */
export async function questionAsker(db: D1Database, id: string): Promise<string | null | undefined> {
  const row = await db
    .prepare('SELECT asked_by FROM messages WHERE id = ? AND choices IS NOT NULL')
    .bind(id)
    .first<{ asked_by: string | null }>();
  return row ? row.asked_by : undefined;
}

/**
 * Records the answer unless the question is already answered or past its deadline, and
 * marks it closed. `verified`: it was confirmed with a passkey. Returns whether this call recorded it.
 */
export async function answerQuestion(
  db: D1Database,
  id: string,
  answer: string,
  by: string,
  verified = false,
  excludeDeviceId?: string
): Promise<boolean> {
  const now = Date.now();
  const res = await db
    .prepare(
      `UPDATE messages SET answer = ?, answered_at = ?, answered_by = ?, closed_at = ?, answer_verified = ?,
         closed_exclude_device_id = ?
       WHERE id = ? AND choices IS NOT NULL AND closed_at IS NULL AND answer IS NULL
         AND (deadline_at IS NULL OR deadline_at > ?) AND (expires_at IS NULL OR expires_at > ?)
       RETURNING id`
    )
    .bind(answer, now, by, now, verified ? 1 : 0, excludeDeviceId ?? null, id, now, now)
    .first<{ id: string }>();
  return res !== null;
}

/**
 * Claims up to `limit` unanswered questions past their deadline by marking them closed,
 * so overlapping cron runs never close one twice.
 */
export async function claimExpiredQuestions(db: D1Database, now: number, limit = 50): Promise<QuestionState[]> {
  const { results } = await db
    .prepare(
      `UPDATE messages SET closed_at = ?
       WHERE id IN (SELECT id FROM messages
                    WHERE closed_at IS NULL AND deadline_at <= ? AND answer IS NULL LIMIT ?)
       RETURNING ${QUESTION_FIELDS}`
    )
    .bind(now, now, limit)
    .all<QuestionRow>();
  return (results ?? []).map((row) => toQuestion(row, now));
}

/**
 * Waits until the question is answered, expires, or `waitMs` passes, re-reading it from D1
 * after each `pause` (at most `pollMs`). Returns null for an unknown id. By default it sleeps
 * between reads; `answerPause` parks in the question's Durable Object, which an answer wakes.
 */
export async function waitForAnswer(
  db: D1Database,
  id: string,
  waitMs: number,
  { pause = sleepMs, pollMs = QUESTION_POLL_MS }: { pause?: (ms: number) => Promise<unknown>; pollMs?: number } = {}
): Promise<QuestionState | null> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const state = await getQuestion(db, id);
    if (!state || state.answered || state.expired || Date.now() >= deadline) return state;
    // Wake up at the question's own deadline if that comes first.
    const until = Math.min(deadline, state.deadlineAt ?? deadline);
    await pause(Math.min(pollMs, Math.max(0, until - Date.now())));
  }
}

const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
