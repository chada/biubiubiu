import { isAccountsMode } from './accounts';
import { cleanupAccounts } from './account-store';
import { isActiveUser } from './auth';
import { deliverMessage, type DeliverOptions } from './deliver';
import {
  claimScheduled,
  completeScheduled,
  deleteExpiredMessages,
  dueScheduled,
  failStaleScheduled,
} from './store';
import type { Env, MessageInput, SendTarget } from './types';

export interface ScheduledPayload {
  input: MessageInput;
  target: SendTarget;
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
        failed++;
        await completeScheduled(env.DB, row.id, 'failed', 'account no longer active');
        continue;
      }
      const result = await deliverMessage(env, payload.input, payload.target, options);
      if (result.total === 0) {
        failed++;
        await completeScheduled(env.DB, row.id, 'failed', 'no matching devices');
      } else if (result.failed > 0 && result.sent === 0 && result.skipped === 0) {
        failed++;
        await completeScheduled(env.DB, row.id, 'failed', `${result.failed} device(s) failed`);
      } else {
        sent++;
        await completeScheduled(env.DB, row.id, 'sent');
      }
    } catch (err) {
      failed++;
      await completeScheduled(env.DB, row.id, 'failed', err instanceof Error ? err.message : String(err));
    }
  }
  return { sent, failed };
}

/** Hourly maintenance: drop expired messages and, in accounts mode, stale sessions and invites. */
export async function runCleanup(env: Env): Promise<{ messages: number }> {
  const messages = await deleteExpiredMessages(env.DB);
  if (isAccountsMode(env)) await cleanupAccounts(env.DB, Date.now());
  return { messages };
}
