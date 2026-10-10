import { deliverMessage } from './deliver';
import { cleanupRateLimits, completeScheduled, deleteExpiredMessages, dueScheduled } from './store';
import type { Env, MessageInput, SendTarget } from './types';

export interface ScheduledPayload {
  input: MessageInput;
  target: SendTarget;
}

/** Delivers every scheduled push that is due. Called by the every-minute cron. */
export async function runDueScheduled(env: Env, at = Date.now()): Promise<{ sent: number; failed: number }> {
  const due = await dueScheduled(env.DB, at);
  let sent = 0;
  let failed = 0;
  for (const row of due) {
    try {
      const payload = JSON.parse(row.payload) as ScheduledPayload;
      const result = await deliverMessage(env, payload.input, payload.target);
      if (result.failed > 0 && result.sent === 0 && result.skipped === 0) {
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

/** Hourly maintenance: drop expired messages and old rate-limit windows. */
export async function runCleanup(env: Env): Promise<{ messages: number }> {
  const messages = await deleteExpiredMessages(env.DB);
  await cleanupRateLimits(env.DB, Date.now() - 3600_000);
  return { messages };
}
