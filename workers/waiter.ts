import { DurableObject } from 'cloudflare:workers';
import type { Env } from './types';

/** Waiters are re-checked against D1 at least this often, in case a wake-up is lost. */
export const WAKE_POLL_MS = 30_000;
/** How long a question's "answered" flag is kept for a waiter that arrives just after. */
const ANSWERED_TTL_MS = 3600_000;

/**
 * One per question (named by its id). Calls waiting for the answer park in `wait`; the answer
 * endpoint calls `notify`, which wakes them all at once instead of each polling D1.
 */
export class QuestionWaiter extends DurableObject<Env> {
  #wakers = new Set<() => void>();

  /** Resolves true when notified (or already answered), false after `ms`. */
  async wait(ms: number): Promise<boolean> {
    if (await this.ctx.storage.get<boolean>('answered')) return true;
    return new Promise<boolean>((resolve) => {
      const done = (woken: boolean) => {
        clearTimeout(timer);
        this.#wakers.delete(wake);
        resolve(woken);
      };
      const wake = () => done(true);
      const timer = setTimeout(() => done(false), ms);
      this.#wakers.add(wake);
    });
  }

  /** Wakes every waiter and remembers the answer for a while, for a waiter that was just about to park. */
  async notify(): Promise<void> {
    await this.ctx.storage.put('answered', true);
    await this.ctx.storage.setAlarm(Date.now() + ANSWERED_TTL_MS);
    for (const wake of [...this.#wakers]) wake();
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}

/**
 * How `waitForAnswer` pauses between D1 checks for this question: parked in its QuestionWaiter
 * when the binding exists, so an answer wakes it at once. Undefined without the binding, which
 * leaves the plain polling in place.
 */
export function answerPause(env: Pick<Env, 'QUESTION_WAITER'>, id: string) {
  const namespace = env.QUESTION_WAITER;
  if (!namespace) return undefined;
  const stub = namespace.get(namespace.idFromName(id));
  return {
    pollMs: WAKE_POLL_MS,
    pause: async (ms: number) => {
      try {
        await stub.wait(ms);
      } catch {
        // The Durable Object is unreachable: fall back to a short sleep, then D1 again.
        await new Promise((r) => setTimeout(r, Math.min(ms, 1500)));
      }
    },
  };
}

/** Wakes the calls waiting on this question. Best effort: waiters re-check D1 regardless. */
export async function wakeAnswerWaiters(env: Pick<Env, 'QUESTION_WAITER'>, id: string): Promise<void> {
  const namespace = env.QUESTION_WAITER;
  if (!namespace) return;
  try {
    await namespace.get(namespace.idFromName(id)).notify();
  } catch {
    /* waiters fall back to their poll interval */
  }
}
