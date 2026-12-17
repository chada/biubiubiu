import { isAccountsMode } from './accounts';
import { cleanupAccounts } from './account-store';
import { isActiveUser, overSendLimit } from './auth';
import { deliverMessage, realertMessage, type DeliverOptions } from './deliver';
import { reportClosureFailure, runQuestionClosures } from './question-outbox';
import { deleteExpiredChallenges } from './passkeys';
import {
  ackRealert,
  claimExpiredQuestions,
  claimRealert,
  claimScheduled,
  completeScheduled,
  deleteExpiredMessages,
  pruneDeliveryLogs,
  pruneInactiveDevices,
  pruneScheduled,
  dueRealerts,
  dueScheduled,
  failStaleScheduled,
} from './store';
import type { Env, MessageInput, SendTarget } from './types';
import { toInt } from './util';

export interface ScheduledPayload {
  input: MessageInput;
  target: SendTarget;
}

async function authorizedTarget(db: D1Database, target: SendTarget) {
  if (!Array.isArray(target.identities)) return false;
  if (target.sender === 'master') return true;
  if (target.sender === 'device') return target.deviceKeys?.length === 1;
  if (target.sender?.startsWith('user:')) {
    return Boolean(await db.prepare("SELECT 1 FROM users WHERE id = ? AND role = 'admin' AND coalesce(banned,0) = 0")
      .bind(target.sender.slice(5)).first());
  }
  if (!target.sender?.startsWith('token:')) return false;
  return Boolean(await db.prepare(`SELECT 1 FROM api_tokens WHERE id = ? AND revoked_at IS NULL
    AND (expires_at IS NULL OR expires_at > ?) AND owner_id IS ?`)
    .bind(target.sender.slice(6), Date.now(), target.ownerScope ?? null).first());
}

/** A row still 'sending' after this long belongs to a crashed run. */
export const STALE_SENDING_MS = 10 * 60_000;

/**
 * Delivers every scheduled push that is due. Called by the every-minute cron.
 * Each row is claimed (pending -> sending) before delivery, so overlapping runs never
 * send it twice. Rows stuck in 'sending' are marked failed rather than retried, since
 * they may already have been delivered.
 */
export async function runDueScheduled(
  env: Env,
  at = Date.now(),
  options: DeliverOptions = {}
): Promise<{ sent: number; failed: number }> {
  await failStaleScheduled(env.DB, Date.now() - STALE_SENDING_MS);
  const due = await dueScheduled(env.DB, at);
  let sent = 0;
  let failed = 0;
  for (const row of due) {
    const raw = await claimScheduled(env.DB, row.id, Date.now());
    if (raw === null) continue;
    try {
      const payload = JSON.parse(raw) as ScheduledPayload;
      // A personal token's push goes out only while its account is still active.
      if (payload.target.ownerScope && !(await isActiveUser(env, payload.target.ownerScope))) {
        if (await completeScheduled(env.DB, row.id, 'failed', 'account no longer active')) failed++;
        continue;
      }
      if (!await authorizedTarget(env.DB, payload.target)) {
        if (await completeScheduled(env.DB, row.id, 'failed', 'missing recipient snapshot or inactive sender')) failed++;
        continue;
      }
      const result = await deliverMessage(env, payload.input, payload.target, options);
      if (result.total === 0) {
        if (await completeScheduled(env.DB, row.id, 'failed', 'no matching devices')) failed++;
      } else if (result.failed > 0 && result.sent === 0 && result.skipped === 0) {
        if (await completeScheduled(env.DB, row.id, 'failed', `${result.failed} device(s) failed`)) failed++;
      } else {
        if (await completeScheduled(env.DB, row.id, 'sent')) sent++;
      }
    } catch (err) {
      if (await completeScheduled(env.DB, row.id, 'failed', err instanceof Error ? err.message : String(err))) failed++;
    }
  }
  return { sent, failed };
}

/**
 * Pushes every unacknowledged critical message whose next re-alert is due. Every-minute cron.
 * Each row is claimed by moving its next_alert_at, so overlapping runs never send it twice.
 * A re-alert counts against its sender's send limit; when that is exhausted it is skipped.
 */
export async function runDueRealerts(
  env: Env,
  at = Date.now(),
  options: DeliverOptions = {}
): Promise<{ sent: number; skipped: number }> {
  let sent = 0;
  let skipped = 0;
  for (const row of await dueRealerts(env.DB, at)) {
    const raw = await claimRealert(env.DB, row.message_id, row.next_alert_at, at + row.retry_seconds * 1000);
    if (raw === null) continue;
    try {
      const { input, target } = JSON.parse(raw) as ScheduledPayload;
      if (!await authorizedTarget(env.DB, target) || (target.ownerScope && !(await isActiveUser(env, target.ownerScope)))) {
        await ackRealert(env.DB, row.message_id);
        continue;
      }
      if (input.rateKey && (await overSendLimit(env, input.rateKey))) {
        skipped++;
        continue;
      }
      const result = await realertMessage(env, row.message_id, input, target, options);
      // Silenced, already closed/expired, or every send canceled: nothing was pushed.
      if (result.silenced || result.closed || result.sent + result.failed === 0) skipped++;
      else sent++;
    } catch {
      /* best effort: the next re-alert tries again */
    }
  }
  return { sent, skipped };
}

/** Tells recipients of questions that passed their deadline unanswered. Every-minute cron. */
export async function closeExpiredQuestions(env: Env, at = Date.now(), options: DeliverOptions = {}): Promise<number> {
  let expired;
  try {
    expired = await claimExpiredQuestions(env.DB, at);
  } catch {
    reportClosureFailure();
    // A failed closure transaction must not prevent recovery of previously committed tasks.
    await runQuestionClosures(env, options).catch(reportClosureFailure);
    return 0;
  }
  // Also retries older closures when this run did not expire any new questions.
  await runQuestionClosures(env, options).catch(reportClosureFailure);
  return expired.length;
}

export const DEFAULT_RETENTION_DAYS = 30;

/** RETENTION_DAYS as days, or null to keep everything ("0"); unset or invalid means the default. */
export function retentionDays(env: Pick<Env, 'RETENTION_DAYS'>): number | null {
  const days = toInt(env.RETENTION_DAYS);
  if (days === undefined || days < 0) return DEFAULT_RETENTION_DAYS;
  return days === 0 ? null : days;
}

export const DEFAULT_DEVICE_INACTIVE_DAYS = 30;

/** DEVICE_INACTIVE_DAYS as days, or null to never prune devices ("0"); unset or invalid means the default. */
export function deviceInactiveDays(env: Pick<Env, 'DEVICE_INACTIVE_DAYS'>): number | null {
  const days = toInt(env.DEVICE_INACTIVE_DAYS);
  if (days === undefined || days < 0) return DEFAULT_DEVICE_INACTIVE_DAYS;
  return days === 0 ? null : days;
}

/**
 * Hourly maintenance: drop expired messages, delivery logs and finished scheduled pushes
 * past the retention window, devices silent for DEVICE_INACTIVE_DAYS and, in accounts mode,
 * stale sessions and invites.
 */
export async function runCleanup(
  env: Env
): Promise<{ messages: number; logs: number; scheduled: number; devices: number }> {
  await env.DB.prepare('DELETE FROM delivery_budgets WHERE minute < ?').bind(Math.floor(Date.now()/60000) - 1).run();
  const messages = await deleteExpiredMessages(env.DB);
  const days = retentionDays(env);
  let logs = 0;
  let scheduled = 0;
  if (days !== null) {
    const before = Date.now() - days * 24 * 3600_000;
    await env.DB.prepare('DELETE FROM approval_audit WHERE created_at < ?').bind(before).run();
    logs = await pruneDeliveryLogs(env.DB, before);
    scheduled = await pruneScheduled(env.DB, before);
  }
  // A push service accepting pushes is not activity (see touchDeviceActivity), so a deleted
  // Home Screen app stops being seen and is removed here.
  const inactiveDays = deviceInactiveDays(env);
  const devices =
    inactiveDays === null ? 0 : await pruneInactiveDevices(env.DB, Date.now() - inactiveDays * 24 * 3600_000);
  if (isAccountsMode(env)) await cleanupAccounts(env.DB, Date.now());
  await deleteExpiredChallenges(env.DB);
  return { messages, logs, scheduled, devices };
}
