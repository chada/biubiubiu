import type { DeviceRow, MessageRow, PushLogRow, ScheduledRow, SendTarget } from './types';

const DEVICE_COLUMNS = `id, device_key, name, endpoint, p256dh, auth, group_name, tags, muted_groups,
  user_id, platform, disabled, created_at, updated_at, last_seen_at, secret_hash`;

// ---------------------------------------------------------------- devices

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

export async function countDevices(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS count FROM devices').first<{ count: number }>();
  return row?.count ?? 0;
}

export function getDeviceByUserId(db: D1Database, userId: string): Promise<DeviceRow | null> {
  return db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE user_id = ? ORDER BY updated_at DESC`)
    .bind(userId)
    .first<DeviceRow>();
}

export async function upsertDevice(db: D1Database, row: DeviceRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO devices (${DEVICE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         device_key = excluded.device_key,
         name = excluded.name,
         endpoint = excluded.endpoint,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         group_name = excluded.group_name,
         tags = excluded.tags,
         muted_groups = excluded.muted_groups,
         user_id = excluded.user_id,
         platform = excluded.platform,
         disabled = excluded.disabled,
         updated_at = excluded.updated_at,
         last_seen_at = excluded.last_seen_at,
         secret_hash = excluded.secret_hash`
    )
    .bind(
      row.id,
      row.device_key,
      row.name,
      row.endpoint,
      row.p256dh,
      row.auth,
      row.group_name,
      row.tags,
      row.muted_groups,
      row.user_id,
      row.platform,
      row.disabled,
      row.created_at,
      row.updated_at,
      row.last_seen_at,
      row.secret_hash
    )
    .run();
}

export async function listDevices(db: D1Database): Promise<DeviceRow[]> {
  const { results } = await db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices ORDER BY created_at ASC`)
    .all<DeviceRow>();
  return results ?? [];
}

export async function listDevicesForTarget(db: D1Database, target: SendTarget): Promise<DeviceRow[]> {
  if (target.deviceKeys && target.deviceKeys.length > 0) {
    const placeholders = target.deviceKeys.map(() => '?').join(',');
    const { results } = await db
      .prepare(
        `SELECT ${DEVICE_COLUMNS} FROM devices WHERE disabled = 0 AND device_key IN (${placeholders})`
      )
      .bind(...target.deviceKeys)
      .all<DeviceRow>();
    return results ?? [];
  }
  if (target.userId) {
    const { results } = await db
      .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE disabled = 0 AND user_id = ?`)
      .bind(target.userId)
      .all<DeviceRow>();
    return results ?? [];
  }
  if (target.toGroup) {
    const like = `%"${target.toGroup.replace(/[%_\\]/g, (m) => `\\${m}`)}"%`;
    const { results } = await db
      .prepare(
        `SELECT ${DEVICE_COLUMNS} FROM devices
         WHERE disabled = 0 AND (group_name = ? OR tags LIKE ? ESCAPE '\\')`
      )
      .bind(target.toGroup, like)
      .all<DeviceRow>();
    return results ?? [];
  }
  const { results } = await db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE disabled = 0`)
    .all<DeviceRow>();
  return results ?? [];
}

export async function updateDeviceFields(
  db: D1Database,
  id: string,
  fields: Partial<Pick<DeviceRow, 'name' | 'group_name' | 'muted_groups' | 'tags' | 'disabled'>>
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

export async function deleteDevice(db: D1Database, id: string): Promise<void> {
  await deleteDeviceStatement(db, id).run();
}

export function deleteDeviceStatement(db: D1Database, id: string): D1PreparedStatement {
  return db.prepare('DELETE FROM devices WHERE id = ?').bind(id);
}

export function touchDeviceStatement(db: D1Database, id: string, at: number): D1PreparedStatement {
  return db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').bind(at, id);
}

// ---------------------------------------------------------------- messages

export async function insertMessage(db: D1Database, row: MessageRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO messages (id, notif_id, title, subtitle, body, body_type, url, group_name, icon, image,
         level, badge, copy_text, action, is_archive, encrypted, ciphertext, iv, ttl_seconds, created_at,
         expires_at, read)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
      row.read
    )
    .run();
}

export async function deleteMessagesByNotifId(db: D1Database, notifId: string): Promise<number> {
  const res = await db.prepare('DELETE FROM messages WHERE notif_id = ?').bind(notifId).run();
  return res.meta.changes ?? 0;
}

export function getMessage(db: D1Database, id: string): Promise<MessageRow | null> {
  return db.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first<MessageRow>();
}

export interface MessageListOptions {
  group?: string;
  limit?: number;
  before?: number;
}

export interface MessageListResult {
  messages: MessageRow[];
  groups: string[];
  unread: number;
}

export async function listMessages(
  db: D1Database,
  options: MessageListOptions = {}
): Promise<MessageListResult> {
  const now = Date.now();
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
  const conditions = ["is_archive = 1", '(expires_at IS NULL OR expires_at > ?)'];
  const bindings: unknown[] = [now];
  if (options.group) {
    conditions.push('group_name = ?');
    bindings.push(options.group);
  }
  if (options.before) {
    conditions.push('created_at < ?');
    bindings.push(options.before);
  }
  const { results } = await db
    .prepare(
      `SELECT * FROM messages WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC LIMIT ?`
    )
    .bind(...bindings, limit)
    .all<MessageRow>();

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
    messages: results ?? [],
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

export async function markMessageRead(db: D1Database, id: string): Promise<void> {
  await db.prepare('UPDATE messages SET read = 1 WHERE id = ?').bind(id).run();
}

export async function markAllMessagesRead(db: D1Database): Promise<void> {
  await db.prepare('UPDATE messages SET read = 1 WHERE read = 0').run();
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

// ---------------------------------------------------------------- push logs

export function pushLogStatement(db: D1Database, log: Omit<PushLogRow, 'id'>): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO push_logs (message_id, device_id, device_name, status, http_status, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      log.message_id,
      log.device_id,
      log.device_name,
      log.status,
      log.http_status,
      log.error,
      log.created_at
    );
}

export interface PushLogWithMessage extends PushLogRow {
  message_title: string | null;
  message_group: string | null;
}

export async function listPushLogs(db: D1Database, limit = 100): Promise<PushLogWithMessage[]> {
  const { results } = await db
    .prepare(
      `SELECT l.*, m.title AS message_title, m.group_name AS message_group
       FROM push_logs l LEFT JOIN messages m ON m.id = l.message_id
       ORDER BY l.created_at DESC LIMIT ?`
    )
    .bind(Math.min(Math.max(limit, 1), 500))
    .all<PushLogWithMessage>();
  return results ?? [];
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

export async function listScheduled(db: D1Database, limit = 100): Promise<ScheduledRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM scheduled ORDER BY scheduled_at DESC LIMIT ?')
    .bind(Math.min(Math.max(limit, 1), 500))
    .all<ScheduledRow>();
  return results ?? [];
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
): Promise<void> {
  await db
    .prepare('UPDATE scheduled SET status = ?, sent_at = ?, error = ? WHERE id = ?')
    .bind(status, Date.now(), error ?? null, id)
    .run();
}

// ---------------------------------------------------------------- rate limits

export async function bumpRateLimit(
  db: D1Database,
  credentialHash: string,
  windowStart: number
): Promise<number> {
  await db
    .prepare(
      `INSERT INTO rate_limits (credential, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(credential, window_start) DO UPDATE SET count = count + 1`
    )
    .bind(credentialHash, windowStart)
    .run();
  const row = await db
    .prepare('SELECT count FROM rate_limits WHERE credential = ? AND window_start = ?')
    .bind(credentialHash, windowStart)
    .first<{ count: number }>();
  return row?.count ?? 1;
}

export async function cleanupRateLimits(db: D1Database, before: number): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(before).run();
}
