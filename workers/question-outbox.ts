import { LIVE_SESSION_SQL } from './store';
import { isAccountsMode } from './accounts';
import { sendQuestionClosure, type DeliverOptions } from './deliver';
import { getQuestion } from './store';
import type { DeviceRow, Env } from './types';
import { mapLimit } from './util';

export const CLOSURE_BATCH_SIZE = 50;
export const CLOSURE_LEASE_MS = 120_000;
export const CLOSURE_MAX_ATTEMPTS = 8;
export const CLOSURE_MAX_AGE_MS = 24 * 3600_000;
export const CLOSURE_RETENTION_MS = 7 * 24 * 3600_000;
export const CLOSURE_STATES = ['pending', 'leased', 'retry', 'delivered', 'permanent_failed', 'canceled'] as const;
export const CLOSURE_REASONS = [
  'accepted', 'transport', 'provider_5xx', 'rate_limited', 'provider_4xx', 'subscription_gone',
  'configuration', 'ineligible', 'no_recipients', 'attempts_exhausted', 'age_exhausted', 'retry_after_expiry',
] as const;
type Reason = (typeof CLOSURE_REASONS)[number];
type State = (typeof CLOSURE_STATES)[number];

export interface ClosureTask {
  message_id: string;
  device_id: string;
  device_version: string;
  state: State;
  reason: Reason | null;
  attempts: number;
  created_at: number;
  due_at: number;
  lease_token: string | null;
  lease_until: number | null;
  finished_at: number | null;
}

/** One atomic compare-and-set, shared by immediate processing and overlapping cron runs. */
export async function claimClosure(db: D1Database, task: Pick<ClosureTask, 'message_id' | 'device_id'>, now: number) {
  return db.prepare(`UPDATE question_closures
    SET state = 'leased', lease_token = ?, lease_until = ?, due_at = ?, attempts = attempts + 1
    WHERE message_id = ? AND device_id = ? AND state IN ('pending', 'retry', 'leased') AND due_at <= ?
      AND attempts < ? AND created_at > ?
    RETURNING *`).bind(crypto.randomUUID(), now + CLOSURE_LEASE_MS, now + CLOSURE_LEASE_MS,
      task.message_id, task.device_id, now, CLOSURE_MAX_ATTEMPTS, now - CLOSURE_MAX_AGE_MS).first<ClosureTask>();
}

const LEASE_GUARD = `message_id = ? AND device_id = ? AND state = 'leased' AND lease_token = ? AND lease_until > ?`;

/** Gone cleanup and completion share a transaction and both require the live lease. */
export async function finishClosure(
  db: D1Database, task: ClosureTask, state: 'retry' | 'delivered' | 'permanent_failed' | 'canceled',
  reason: Reason, now: number, due = now, gone = false
): Promise<boolean> {
  const guard = [task.message_id, task.device_id, task.lease_token, now];
  const statements: D1PreparedStatement[] = [];
  if (gone) statements.push(db.prepare(`DELETE FROM devices WHERE id = ? AND notification_version = ?
    AND EXISTS (SELECT 1 FROM question_closures WHERE ${LEASE_GUARD})`)
    .bind(task.device_id, task.device_version, ...guard));
  statements.push(db.prepare(`UPDATE question_closures SET state = ?, reason = ?, due_at = ?,
    lease_token = NULL, lease_until = NULL, finished_at = ? WHERE ${LEASE_GUARD} RETURNING message_id`)
    .bind(state, reason, due, state === 'retry' ? null : now, ...guard));
  const result = await db.batch(statements);
  return result[result.length - 1].results.length > 0;
}

async function retireClosure(db: D1Database, task: ClosureTask, now: number) {
  const result = await db.prepare(`UPDATE question_closures SET state = 'permanent_failed', reason = ?,
    finished_at = ?, lease_token = NULL, lease_until = NULL
    WHERE message_id = ? AND device_id = ? AND state IN ('pending', 'retry', 'leased') AND due_at <= ?
      AND (attempts >= ? OR created_at <= ?) RETURNING message_id`)
    .bind(task.created_at + CLOSURE_MAX_AGE_MS <= now ? 'age_exhausted' : 'attempts_exhausted', now,
      task.message_id, task.device_id, now, CLOSURE_MAX_ATTEMPTS, now - CLOSURE_MAX_AGE_MS).first();
  return result !== null;
}

export async function pruneClosures(db: D1Database, now = Date.now()): Promise<number> {
  const result = await db.prepare(`DELETE FROM question_closures WHERE (message_id, device_id) IN
    (SELECT message_id, device_id FROM question_closures WHERE finished_at <= ? ORDER BY finished_at LIMIT 200)
    RETURNING message_id`).bind(now - CLOSURE_RETENTION_MS).all();
  return result.results.length;
}

/** No raw exceptions, provider bodies, payloads or identifiers enter diagnostics. */
export function reportClosureFailure(): void {
  console.warn(JSON.stringify({ event: 'question_closure_processor', result: 'storage_or_processing_failure' }));
}

export async function runQuestionClosures(
  env: Env, options: DeliverOptions = {}, messageId?: string,
  clock: () => number = Date.now
) {
  const now = clock();
  const rows = await env.DB.prepare(`SELECT * FROM question_closures
    WHERE state IN ('pending', 'retry', 'leased') AND due_at <= ?
      ${messageId ? 'AND message_id = ?' : ''} ORDER BY due_at LIMIT ?`)
    .bind(...(messageId ? [now, messageId, CLOSURE_BATCH_SIZE] : [now, CLOSURE_BATCH_SIZE])).all<ClosureTask>();
  const counts = { claimed: 0, delivered: 0, retry: 0, permanent_failed: 0, canceled: 0, stale: 0, errors: 0 };
  await mapLimit(rows.results, 6, async (candidate) => {
    try {
      if (await retireClosure(env.DB, candidate, clock())) { counts.permanent_failed++; return; }
      const task = await claimClosure(env.DB, candidate, clock());
      if (!task) return;
      counts.claimed++;
      // The original sent row owns inbox visibility/identity. A successful re-alert may
      // prove delivery on a rotated subscription, but never independently restores access.
      const currentDevice = () => env.DB.prepare(`SELECT d.* FROM devices d
        WHERE d.id = ? AND d.notification_version = ? AND d.disabled = 0
          AND (? = 0 OR ${LIVE_SESSION_SQL})
          AND EXISTS (SELECT 1 FROM messages m WHERE m.id = ? AND m.closed_at = ?
            AND (m.expires_at IS NULL OR m.expires_at > ?))
          AND EXISTS (SELECT 1 FROM push_logs inbox WHERE inbox.message_id = ? AND inbox.device_id = d.id
            AND inbox.status = 'sent' AND inbox.hidden = 0 AND inbox.device_identity = d.notification_identity AND inbox.recipient_owner IS d.owner_id)
          AND EXISTS (SELECT 1 FROM push_logs delivery WHERE delivery.message_id = ? AND delivery.device_id = d.id
            AND delivery.status IN ('sent', 'realert') AND delivery.hidden = 0
            AND delivery.device_version = d.notification_version AND delivery.device_identity = d.notification_identity AND delivery.recipient_owner IS d.owner_id)
          AND EXISTS (SELECT 1 FROM question_closures WHERE ${LEASE_GUARD} AND created_at > ?)`)
        .bind(task.device_id, task.device_version, isAccountsMode(env) ? 1 : 0,
          task.message_id, task.created_at, clock(), task.message_id, task.message_id,
          task.message_id, task.device_id, task.lease_token, clock(), clock() - CLOSURE_MAX_AGE_MS).first<DeviceRow>();
      const device = await currentDevice();
      const question = device ? await getQuestion(env.DB, task.message_id) : null;
      if (!device || !question) {
        if (await finishClosure(env.DB, task, 'canceled', 'ineligible', clock())) counts.canceled++;
        else counts.stale++;
        return;
      }
      let outcome;
      try {
        outcome = await sendQuestionClosure(env, question, device, options, async () => Boolean(await currentDevice()));
      } catch {
        // E.g. VAPID configuration unavailable; bounded retries allow an operator to repair it.
        outcome = null;
      }
      const done = clock();
      let state: 'retry' | 'delivered' | 'permanent_failed' | 'canceled' = outcome?.canceled ? 'canceled' : outcome?.ok ? 'delivered' :
        outcome?.permanent ? 'permanent_failed' : 'retry';
      let reason: Reason = outcome?.canceled ? 'ineligible' : outcome?.ok ? 'accepted' : outcome?.gone ? 'subscription_gone' :
        !outcome ? 'configuration' : outcome.status === 429 ? 'rate_limited' :
        outcome.status === null ? 'transport' : outcome.status >= 500 ? 'provider_5xx' : 'provider_4xx';
      const delay = Math.max(Math.min(30_000 * 2 ** (task.attempts - 1), 3600_000), outcome?.retryAfterMs ?? 0);
      const due = done + delay;
      if (state === 'retry') {
        if (task.attempts >= CLOSURE_MAX_ATTEMPTS) { state = 'permanent_failed'; reason = 'attempts_exhausted'; }
        else if (done >= task.created_at + CLOSURE_MAX_AGE_MS) { state = 'permanent_failed'; reason = 'age_exhausted'; }
        else if (due >= task.created_at + CLOSURE_MAX_AGE_MS) { state = 'permanent_failed'; reason = 'retry_after_expiry'; }
      }
      if (await finishClosure(env.DB, task, state, reason, done, state === 'retry' ? due : done, outcome?.gone)) counts[state]++;
      else counts.stale++;
    } catch {
      // Failed ack leaves the lease intact; another run recovers it, possibly replaying an accepted push.
      counts.errors++;
    }
  });
  if (!messageId) await pruneClosures(env.DB, clock());
  if (Object.values(counts).some(Boolean)) console.info(JSON.stringify({ event: 'question_closures', ...counts }));
  return counts;
}

export async function closureStats(db: D1Database, now = Date.now()) {
  const states = Object.fromEntries(CLOSURE_STATES.map(s => [s, 0]));
  const reasons = Object.fromEntries(CLOSURE_REASONS.map(s => [s, 0]));
  const [groups, pendingRes] = await db.batch([
    db.prepare('SELECT state, reason, COUNT(*) AS n FROM question_closures GROUP BY state, reason'),
    db.prepare(`SELECT COUNT(*) AS due, MIN(created_at) AS oldest
      FROM question_closures WHERE state IN ('pending', 'retry', 'leased') AND due_at <= ?`).bind(now),
  ]);
  for (const row of (groups as D1Result<{ state: string; reason: string | null; n: number }>).results) {
    if (CLOSURE_STATES.includes(row.state as State)) states[row.state] += row.n;
    if (row.reason && CLOSURE_REASONS.includes(row.reason as Reason)) reasons[row.reason] += row.n;
  }
  const pending = (pendingRes as D1Result<{ due: number; oldest: number | null }>).results[0];
  return { states, reasons, due: pending?.due ?? 0,
    oldestDueAgeSeconds: pending?.oldest == null ? null : Math.max(0, Math.floor((now - pending.oldest) / 1000)),
    maxAttempts: CLOSURE_MAX_ATTEMPTS, maxAgeSeconds: CLOSURE_MAX_AGE_MS / 1000,
    leaseSeconds: CLOSURE_LEASE_MS / 1000, retentionSeconds: CLOSURE_RETENTION_MS / 1000 };
}
