import { afterCursor, pageSize, toPage, type Cursor } from './pagination';
import type { MessageRow } from './types';
import { INBOX_DEVICE_SQL, inboxBindings, type InboxDevice, INBOX_DELIVERY_SQL, type MessageListResult } from './store';

export interface EventListOptions {
  group?: string;
  limit?: number;
  before?: number;
  cursor?: Cursor | null;
  q?: string;
  since?: number;
  until?: number;
  source?: string;
  severity?: string;
  fingerprint?: string;
  grouped?: boolean;
  silenced?: boolean;
  occurrencesOf?: string;
  /** Open questions pinned in the device inbox. */
  open?: boolean;
  /** Skip the groups/unread facet queries (they come back empty/0). */
  facets?: boolean;
}

export interface EventMessage extends MessageRow {
  aggregation?: { count: number; first_seen: number; last_seen: number };
}

interface EventListResult extends Omit<MessageListResult, 'messages'> {
  messages: EventMessage[];
}

// The candidate set is constructed before ranking. In particular, device visibility must
// precede aggregation or a device could see another device/owner's representative or count.
function visibleFrom(now: number, deviceId?: InboxDevice): { from: string; baseBindings: unknown[] } {
  const from = deviceId
    ? `FROM push_logs l JOIN messages m ON m.id = l.message_id
       WHERE ${INBOX_DEVICE_SQL} AND l.hidden = 0 AND ${INBOX_DELIVERY_SQL}
         AND m.is_archive = 1 AND (m.expires_at IS NULL OR m.expires_at > ?)`
    : `FROM messages m WHERE m.is_archive = 1 AND (m.expires_at IS NULL OR m.expires_at > ?)`;
  return { from, baseBindings: deviceId ? [...inboxBindings(deviceId), now] : [now] };
}

// Facets and unread are the complete visible inbox, not just the current page.
function facetStatements(db: D1Database, from: string, baseBindings: unknown[], deviceId?: InboxDevice): D1PreparedStatement[] {
  return [
    db.prepare(`SELECT DISTINCT m.group_name ${from} ORDER BY m.group_name`).bind(...baseBindings),
    db.prepare(`SELECT COUNT(*) AS count ${from} AND ${deviceId ? 'l.read_at IS NULL' : 'm.read = 0'}`).bind(...baseBindings),
  ];
}

function readFacets(
  groupRes: D1Result<{ group_name: string }>,
  unreadRes: D1Result<{ count: number }>
): { groups: string[]; unread: number } {
  return {
    groups: (groupRes.results ?? []).map((row) => row.group_name),
    unread: unreadRes.results?.[0]?.count ?? 0,
  };
}

/** Groups and unread count of a device's visible inbox, without fetching a page. */
export async function getDeviceInboxSummary(db: D1Database, deviceId: InboxDevice): Promise<{ groups: string[]; unread: number }> {
  const { from, baseBindings } = visibleFrom(Date.now(), deviceId);
  const [groupRes, unreadRes] = await db.batch(facetStatements(db, from, baseBindings, deviceId));
  return readFacets(
    groupRes as D1Result<{ group_name: string }>,
    unreadRes as D1Result<{ count: number }>
  );
}

async function listEvents(db: D1Database, options: EventListOptions, deviceId?: InboxDevice): Promise<EventListResult> {
  const now = Date.now();
  const limit = pageSize(options.limit);
  const { from, baseBindings } = visibleFrom(now, deviceId);
  const fields = deviceId
    ? `m.id, m.notif_id, m.title, m.subtitle, m.body, m.body_type, m.url, m.group_name,
       m.icon, m.image, m.level, m.badge, m.copy_text, m.action, m.is_archive, m.encrypted,
       m.ciphertext, m.iv, m.ttl_seconds, m.created_at, m.expires_at, m.choices, m.answer,
       m.answered_at, m.answered_by, m.deadline_at, m.closed_at,
       m.allow_text, m.passkey_choices, m.passkey_text, m.answer_verified,
       m.source, m.severity, m.fingerprint, m.data, m.event_owner, m.silenced,
       CASE WHEN l.read_at IS NULL THEN 0 ELSE 1 END AS read`
    : 'm.*';
  const base = `SELECT ${fields} ${from}`;
  const filters: string[] = [];
  const filterBindings: unknown[] = [];
  const add = (sql: string, value: unknown) => { filters.push(sql); filterBindings.push(value); };
  if (options.group) add('m.group_name = ?', options.group);
  if (options.open && deviceId) {
    filters.push('(m.choices IS NOT NULL OR m.allow_text = 1) AND m.answer IS NULL AND (m.deadline_at IS NULL OR m.deadline_at > ?)');
    filterBindings.push(now);
  }
  if (options.before !== undefined) add('m.created_at < ?', options.before);
  if (options.since !== undefined) add('m.created_at >= ?', options.since);
  if (options.until !== undefined) add('m.created_at < ?', options.until);
  if (options.source !== undefined) add('m.source = ?', options.source);
  if (options.severity !== undefined) add('m.severity = ?', options.severity);
  if (options.fingerprint !== undefined) add('m.fingerprint = ?', options.fingerprint);
  if (options.silenced !== undefined) add('m.silenced = ?', options.silenced ? 1 : 0);
  const q = options.q?.trim();
  if (q) {
    if (Array.from(q).length >= 3) {
      filters.push(`m.rowid IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)`);
      filterBindings.push(`"${q.replace(/"/g, '""')}"`);
    }
    const pattern = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    filters.push(`(m.title LIKE ? ESCAPE '\\' OR m.subtitle LIKE ? ESCAPE '\\' OR
      m.body LIKE ? ESCAPE '\\' OR m.source LIKE ? ESCAPE '\\' OR
      m.fingerprint LIKE ? ESCAPE '\\' OR m.data LIKE ? ESCAPE '\\')`);
    filterBindings.push(pattern, pattern, pattern, pattern, pattern, pattern);
  }
  const filtered = `${base}${filters.map((f) => ` AND ${f}`).join('')}`;
  const groupable = `f.fingerprint IS NOT NULL AND f.fingerprint != '' AND f.encrypted = 0 AND f.choices IS NULL AND f.allow_text = 0`;
  const anchor = options.occurrencesOf;
  const occurrenceSql = anchor
    ? `, anchor AS (SELECT event_owner, COALESCE(source, '') AS source, fingerprint FROM filtered
           WHERE id = ? AND fingerprint IS NOT NULL AND fingerprint != '' AND encrypted = 0 AND choices IS NULL AND allow_text = 0),
         candidates AS (SELECT f.* FROM filtered f JOIN anchor a ON
           f.event_owner = a.event_owner AND COALESCE(f.source, '') = a.source AND f.fingerprint = a.fingerprint
           WHERE ${groupable})`
    : ', candidates AS (SELECT * FROM filtered)';
  // Partition singletons by id (in a distinct bucket); null/empty source is one namespace.
  const partition = `CASE WHEN ${groupable} THEN 1 ELSE 0 END,
    CASE WHEN ${groupable} THEN f.event_owner ELSE f.id END,
    CASE WHEN ${groupable} THEN COALESCE(f.source, '') ELSE '' END,
    CASE WHEN ${groupable} THEN f.fingerprint ELSE '' END`;
  const ranked = options.grouped && !anchor
    ? `, ranked AS (SELECT f.*, ROW_NUMBER() OVER (PARTITION BY ${partition} ORDER BY f.created_at DESC, f.id DESC) AS rn,
         COUNT(*) OVER (PARTITION BY ${partition}) AS count,
         MIN(f.created_at) OVER (PARTITION BY ${partition}) AS first_seen,
         MAX(f.created_at) OVER (PARTITION BY ${partition}) AS last_seen FROM candidates f)`
    : '';
  const table = ranked ? 'ranked' : 'candidates';
  const extra = ranked ? 'WHERE rn = 1' : '';
  const after = options.cursor ? afterCursor(options.cursor, 'p') : null;
  const mainStmt = db.prepare(
    `WITH filtered AS (${filtered})${occurrenceSql}${ranked}
     SELECT p.* FROM ${table} p ${extra} ${after ? `${extra ? 'AND' : 'WHERE'} ${after.sql}` : ''}
     ORDER BY p.created_at DESC, p.id DESC LIMIT ?`
  ).bind(...baseBindings, ...filterBindings, ...(anchor ? [anchor] : []), ...(after?.bindings ?? []), limit + 1);

  type RawEventRow = EventMessage & { rn?: number; count?: number; first_seen?: number; last_seen?: number };
  let results: RawEventRow[] | undefined;
  let facets: { groups: string[]; unread: number };
  if (options.facets === false) {
    results = (await mainStmt.all<RawEventRow>()).results;
    facets = { groups: [], unread: 0 };
  } else {
    const [mainRes, groupRes, unreadRes] = await db.batch([mainStmt, ...facetStatements(db, from, baseBindings, deviceId)]);
    results = (mainRes as D1Result<RawEventRow>).results;
    facets = readFacets(
      groupRes as D1Result<{ group_name: string }>,
      unreadRes as D1Result<{ count: number }>
    );
  }
  const messages = (results ?? []).map(({ rn, count, first_seen, last_seen, ...message }) => ({
    ...message,
    ...(ranked && message.fingerprint && !message.encrypted && message.choices === null && !message.allow_text
      ? { aggregation: { count: count!, first_seen: first_seen!, last_seen: last_seen! } } : {}),
  }));
  const page = toPage(messages, limit);

  return {
    messages: page.items,
    nextCursor: page.nextCursor,
    groups: facets.groups,
    unread: facets.unread,
  };
}

export function listEventMessages(db: D1Database, options: EventListOptions = {}): Promise<EventListResult> {
  return listEvents(db, options);
}

export function listDeviceEventMessages(
  db: D1Database, deviceId: InboxDevice, options: EventListOptions = {}
): Promise<EventListResult> {
  return listEvents(db, options, deviceId);
}
