import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deliverMessage, realertMessage } from '../workers/deliver';
import { normalizeMessage } from '../workers/message';
import { answerQuestion, claimExpiredQuestions, claimRealert, countDeviceUnread, deleteExpiredMessages, deleteMessage, deleteMessagesByNotifId, getDeviceMessage, markDeviceMessageRead, hideDeviceMessage } from '../workers/store';
import { claimClosure, finishClosure, runQuestionClosures, pruneClosures, closureStats,
  CLOSURE_LEASE_MS, CLOSURE_MAX_AGE_MS, CLOSURE_RETENTION_MS, type ClosureTask } from '../workers/question-outbox';
import { closeExpiredQuestions } from '../workers/scheduled';
import worker from '../workers/app';
import type { Env } from '../workers/types';
import { FIXTURES, MASTER_KEY } from './fixtures';

const runtime = env as unknown as Env;
const accepted: typeof fetch = async () => new Response(null, { status: 201 });

async function device(id = 'phone') {
  await env.DB.prepare(`INSERT INTO devices (id, device_key, endpoint, p256dh, auth, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, 1)`).bind(id, id, `https://push.example.com/${id}`, FIXTURES.p256dh, FIXTURES.auth).run();
}

async function ask(extra: Record<string, unknown> = {}) {
  const input = normalizeMessage({ title: 'PRIVATE question', choices: ['yes', 'no'], ...extra });
  const keys = await env.DB.prepare("SELECT device_key FROM devices").all<{ device_key: string }>();
  const deviceKeys = keys.results.length ? keys.results.map(d => d.device_key) : ['missing'];
  const result = await deliverMessage(runtime, input, { deviceKeys, allowMultiple: true }, { fetchImpl: accepted });
  return result.messageId!;
}

async function tasks(id: string) {
  return (await env.DB.prepare('SELECT * FROM question_closures WHERE message_id = ? ORDER BY device_id').bind(id).all<ClosureTask>()).results;
}

beforeEach(async () => {
  await env.DB.exec('DELETE FROM delivery_budgets; DELETE FROM question_closures; DELETE FROM push_logs; DELETE FROM messages; DELETE FROM devices;');
});
afterEach(() => vi.restoreAllMocks());

async function closed(count = 1) {
  for (let i = 0; i < count; i++) await device(`d${i}`);
  const id = await ask();
  await answerQuestion(env.DB, id, 'PRIVATE answer', 'PRIVATE name');
  return id;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { resolve, promise };
}

async function reminderInput(id: string) {
  const raw = await env.DB.prepare('SELECT payload FROM realerts WHERE message_id = ?').bind(id).first<string>('payload');
  return JSON.parse(raw!).input;
}

describe('B3-R1: inbox anchors and current successful re-alert receipts', () => {
  it.each(['answer', 'expire'] as const)('propagates %s after a real successful re-alert on a rotated subscription', async closure => {
    await device('answerer'); await device('rotated');
    const id = await ask({ level: 'critical', retry: 60, expire: 600 });
    await env.DB.prepare("UPDATE devices SET endpoint = 'https://push.example.com/current' WHERE id = 'rotated'").run();
    const reminders = vi.fn(accepted);
    expect((await realertMessage(runtime, id, await reminderInput(id), {}, { fetchImpl: reminders })).sent).toBe(2);
    expect(reminders).toHaveBeenCalledTimes(2);
    expect(await env.DB.prepare(`SELECT COUNT(*) AS n FROM push_logs l JOIN devices d ON d.id = l.device_id
      WHERE l.message_id = ? AND l.device_id = 'rotated' AND l.status = 'realert'
        AND l.device_version = d.notification_version`).bind(id).first('n')).toBe(1);
    const unread = await countDeviceUnread(env.DB, 'rotated');
    if (closure === 'answer') expect(await answerQuestion(env.DB, id, 'yes', 'Answerer', false, 'answerer')).toBe(true);
    else {
      await env.DB.prepare('UPDATE messages SET deadline_at = 1 WHERE id = ?').bind(id).run();
      expect(await claimExpiredQuestions(env.DB, Date.now())).toHaveLength(1);
    }
    const send = vi.fn(accepted); await runQuestionClosures(runtime, { fetchImpl: send }, id);
    expect(send).toHaveBeenCalledTimes(closure === 'answer' ? 1 : 2);
    expect(send.mock.calls.some(([url]) => String(url) === 'https://push.example.com/current')).toBe(true);
    expect(await tasks(id)).toContainEqual(expect.objectContaining({ device_id: 'rotated', state: 'delivered' }));
    if (closure === 'answer') expect((await tasks(id)).some(t => t.device_id === 'answerer')).toBe(false);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM push_logs WHERE message_id = ?').bind(id).first('n')).toBe(4);
    expect(await countDeviceUnread(env.DB, 'rotated')).toBe(unread);
  });

  it('enqueues a late current-subscription re-alert after closure without adding an inbox entry', async () => {
    await device('answerer'); await device('rotated');
    const id = await ask({ level: 'critical', retry: 60, expire: 600 });
    await env.DB.prepare("UPDATE devices SET endpoint = 'https://push.example.com/current' WHERE id = 'rotated'").run();
    const entered = deferred<void>(); const release = deferred<Response>();
    const sending = realertMessage(runtime, id, await reminderInput(id), { deviceKeys: ['rotated'] }, {
      fetchImpl: async () => { entered.resolve(); return release.promise; },
    });
    await entered.promise;
    await answerQuestion(env.DB, id, 'yes', 'Answerer', false, 'answerer');
    expect((await tasks(id)).some(t => t.device_id === 'rotated')).toBe(false);
    release.resolve(new Response(null, { status: 201 })); expect((await sending).sent).toBe(1);
    expect(await tasks(id)).toContainEqual(expect.objectContaining({ device_id: 'rotated', state: 'pending' }));
    const send = vi.fn(accepted); await runQuestionClosures(runtime, { fetchImpl: send }, id);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await countDeviceUnread(env.DB, 'rotated')).toBe(1);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM push_logs WHERE message_id = ? AND status = 'sent'").bind(id).first('n')).toBe(2);
  });

  it.each(['hidden_before_close', 'hidden_after_close', 'deleted_anchor'] as const)('a late in-flight re-alert cannot reauthorize %s', async removal => {
    await device('answerer'); await device('recipient');
    const id = await ask({ level: 'critical', retry: 60, expire: 600 });
    const entered = deferred<void>(); const release = deferred<Response>();
    const sending = realertMessage(runtime, id, await reminderInput(id), { deviceKeys: ['recipient'] }, {
      fetchImpl: async () => { entered.resolve(); return release.promise; },
    });
    await entered.promise;
    if (removal === 'hidden_before_close') await hideDeviceMessage(env.DB, 'recipient', id);
    await answerQuestion(env.DB, id, 'yes', 'Answerer', false, 'answerer');
    if (removal === 'hidden_after_close') await hideDeviceMessage(env.DB, 'recipient', id);
    if (removal === 'deleted_anchor') await env.DB.prepare("DELETE FROM push_logs WHERE device_id = 'recipient' AND message_id = ? AND status = 'sent'").bind(id).run();
    release.resolve(new Response(null, { status: 201 })); await sending;
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM push_logs WHERE device_id = 'recipient' AND message_id = ? AND status = 'realert' AND hidden = 0").bind(id).first('n')).toBe(1);
    const send = vi.fn(accepted); await runQuestionClosures(runtime, { fetchImpl: send }, id);
    expect(send).not.toHaveBeenCalled();
    expect(await getDeviceMessage(env.DB, 'recipient', id)).toBeNull();
    expect(await countDeviceUnread(env.DB, 'recipient')).toBe(0);
    expect((await tasks(id)).some(t => t.device_id === 'recipient' && t.state === 'delivered')).toBe(false);
  });

  it.each(['owner', 'secret', 'disabled_aba', 'recreated'] as const)('a fresh successful re-alert cannot borrow an old inbox identity after %s', async change => {
    await device('answerer'); await device('recipient');
    const id = await ask({ level: 'critical', retry: 60, expire: 600 });
    if (change === 'owner') await env.DB.exec("INSERT INTO users(id,name,email) VALUES ('r1-owner','N','r1@example.test'); UPDATE devices SET owner_id = 'r1-owner' WHERE id = 'recipient';");
    if (change === 'secret') await env.DB.exec("UPDATE devices SET secret_hash = 'changed' WHERE id = 'recipient'");
    if (change === 'disabled_aba') await env.DB.exec("UPDATE devices SET disabled = 2 WHERE id = 'recipient'; UPDATE devices SET disabled = 0 WHERE id = 'recipient';");
    if (change === 'recreated') { await env.DB.exec("DELETE FROM devices WHERE id = 'recipient'"); await device('recipient'); }
    const currentKey = await env.DB.prepare("SELECT device_key FROM devices WHERE id = 'recipient'").first<string>('device_key');
    expect((await realertMessage(runtime, id, await reminderInput(id), { deviceKeys: [currentKey!] }, { fetchImpl: accepted })).sent).toBe(1);
    await answerQuestion(env.DB, id, 'yes', 'Answerer', false, 'answerer');
    const send = vi.fn(accepted); await runQuestionClosures(runtime, { fetchImpl: send }, id);
    expect(send).not.toHaveBeenCalled();
    expect((await tasks(id)).some(t => t.device_id === 'recipient')).toBe(false);
  });

  it('does not use an old-subscription re-alert snapshot after another rotation', async () => {
    await device('answerer'); await device('recipient');
    const id = await ask({ level: 'critical', retry: 60, expire: 600 });
    await realertMessage(runtime, id, await reminderInput(id), { deviceKeys: ['recipient'] }, { fetchImpl: accepted });
    await env.DB.exec("UPDATE devices SET endpoint = 'https://push.example.com/newer' WHERE id = 'recipient'");
    await answerQuestion(env.DB, id, 'yes', 'Answerer', false, 'answerer');
    const send = vi.fn(accepted); await runQuestionClosures(runtime, { fetchImpl: send }, id);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('atomic question closure outbox', () => {
  it('persists one recipient task in the same logical closure, without another sent log', async () => {
    await device();
    const id = await ask();
    expect(await answerQuestion(env.DB, id, 'yes', 'Phone')).toBe(true);
    expect(await tasks(id)).toMatchObject([{ device_id: 'phone', state: 'pending', attempts: 0 }]);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM push_logs').first('n')).toBe(1);
  });

  it('rejects answering a logically closed question even if its deadline later moves', async () => {
    await device();
    const id = await ask();
    await env.DB.prepare('UPDATE messages SET deadline_at = 1 WHERE id = ?').bind(id).run();
    expect(await claimExpiredQuestions(env.DB, Date.now())).toHaveLength(1);
    await env.DB.prepare('UPDATE messages SET deadline_at = NULL WHERE id = ?').bind(id).run();
    expect(await answerQuestion(env.DB, id, 'yes', 'Phone')).toBe(false);
  });

  it('deduplicates concurrent answer winners and repeated expiration claims', async () => {
    await device();
    const id = await ask();
    const wins = await Promise.all([answerQuestion(env.DB, id, 'yes', 'A'), answerQuestion(env.DB, id, 'no', 'B')]);
    expect(wins.filter(Boolean)).toHaveLength(1);
    expect(await tasks(id)).toHaveLength(1);
    expect(await claimExpiredQuestions(env.DB, Date.now() + 86_400_000)).toHaveLength(0);
  });

  it.each(['answer', 'expire'] as const)('rolls back %s and all recipients on a mid-trigger SQL failure', async (kind) => {
    await device('a'); await device('b');
    const id = await ask({ retry: 60, expire: 600, level: 'critical' });
    if (kind === 'expire') await env.DB.prepare('UPDATE messages SET deadline_at = 1 WHERE id = ?').bind(id).run();
    await env.DB.prepare(`CREATE TRIGGER fail_closure BEFORE INSERT ON question_closures
      WHEN (SELECT COUNT(*) FROM question_closures) > 0 BEGIN SELECT RAISE(ABORT, 'injected'); END;`).run();
    try {
      await expect(kind === 'answer' ? answerQuestion(env.DB, id, 'yes', 'A') : claimExpiredQuestions(env.DB, Date.now())).rejects.toThrow();
      expect(await tasks(id)).toEqual([]);
      expect(await env.DB.prepare('SELECT answer, closed_at FROM messages WHERE id = ?').bind(id).first()).toEqual({ answer: null, closed_at: null });
      expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM realerts WHERE message_id = ?').bind(id).first('n')).toBe(1);
    } finally { await env.DB.exec('DROP TRIGGER fail_closure'); }
    if (kind === 'answer') expect(await answerQuestion(env.DB, id, 'yes', 'A')).toBe(true);
    else expect(await claimExpiredQuestions(env.DB, Date.now())).toHaveLength(1);
    expect(await tasks(id)).toHaveLength(2);
  });

  it('expires once under overlapping cron, rejects an answer exactly at the deadline', async () => {
    await device(); const id = await ask();
    const now = Date.now();
    await env.DB.prepare('UPDATE messages SET deadline_at = ? WHERE id = ?').bind(now, id).run();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const [a, b, answer] = await Promise.all([
      claimExpiredQuestions(env.DB, now), claimExpiredQuestions(env.DB, now), answerQuestion(env.DB, id, 'yes', 'Phone'),
    ]);
    expect(a.length + b.length).toBe(1); expect(answer).toBe(false);
    expect(await tasks(id)).toHaveLength(1);
  });

  it('allows only one logical winner when answer and expiration contend with different time snapshots', async () => {
    await device(); const id = await ask(); const deadline = Date.now() + 5000;
    await env.DB.prepare('UPDATE messages SET deadline_at = ? WHERE id = ?').bind(deadline, id).run();
    const [answer, expired] = await Promise.all([
      answerQuestion(env.DB, id, 'yes', 'Phone'), claimExpiredQuestions(env.DB, deadline),
    ]);
    expect(Number(answer) + expired.length).toBe(1);
    expect(await tasks(id)).toHaveLength(1);
    expect(await env.DB.prepare('SELECT answer FROM messages WHERE id = ?').bind(id).first('answer')).toBe(answer ? 'yes' : null);
  });

  it('excludes the answering device atomically and deduplicates duplicate receipts', async () => {
    await device('a'); await device('b'); const id = await ask();
    await env.DB.prepare(`INSERT INTO push_logs (message_id, device_id, status, created_at, device_version)
      SELECT message_id, device_id, status, created_at, device_version FROM push_logs WHERE device_id = 'b'`).run();
    await answerQuestion(env.DB, id, 'yes', 'A', false, 'a');
    expect(await tasks(id)).toMatchObject([{ device_id: 'b' }]);
  });

  it('records no recipients without manufacturing sent logs', async () => {
    const id = await ask();
    await answerQuestion(env.DB, id, 'yes', 'A');
    expect(await tasks(id)).toMatchObject([{ state: 'canceled', reason: 'no_recipients' }]);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM push_logs').first('n')).toBe(0);
  });

  it('atomically captures a late sent receipt without duplicating an existing task', async () => {
    await device(); const id = await ask();
    await env.DB.exec('DELETE FROM push_logs');
    await answerQuestion(env.DB, id, 'yes', 'A');
    const insert = () => env.DB.prepare(`INSERT INTO push_logs (message_id, device_id, status, created_at, device_version, device_identity)
      SELECT ?, id, 'sent', ?, notification_version, notification_identity FROM devices`).bind(id, Date.now()).run();
    await insert(); await insert();
    expect((await tasks(id)).filter(t => t.device_id)).toMatchObject([{ device_id: 'phone', state: 'pending' }]);
  });
});

describe('durable attempts and bounded retry policy', () => {
  it('retries only the failed recipient; each durable attempt makes exactly one HTTP request', async () => {
    const id = await closed(2);
    let now = Date.now();
    const failOne = vi.fn<typeof fetch>(async url => new Response(null, { status: String(url).endsWith('/d0') ? 503 : 201 }));
    const sleep = vi.fn(async () => {});
    await runQuestionClosures(runtime, { fetchImpl: failOne, sleep }, undefined, () => now);
    expect(failOne).toHaveBeenCalledTimes(2); expect(sleep).not.toHaveBeenCalled();
    expect(await tasks(id)).toMatchObject([{ state: 'retry', attempts: 1, reason: 'provider_5xx' }, { state: 'delivered', attempts: 1 }]);
    const recover = vi.fn(accepted);
    await runQuestionClosures(runtime, { fetchImpl: recover }, undefined, () => now);
    expect(recover).not.toHaveBeenCalled();
    now += 30_000;
    await runQuestionClosures(runtime, { fetchImpl: recover }, undefined, () => now);
    expect(recover).toHaveBeenCalledTimes(1);
    expect(await tasks(id)).toMatchObject([{ state: 'delivered', attempts: 2 }, { state: 'delivered', attempts: 1 }]);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM push_logs').first('n')).toBe(2);
  });

  it.each([
    ['short', '1', 30_000, 'retry', 'rate_limited'],
    ['long', '7200', 7_200_000, 'retry', 'rate_limited'],
    ['past lifetime', '90000', 0, 'permanent_failed', 'retry_after_expiry'],
    ['overflow', '9'.repeat(400), 0, 'permanent_failed', 'retry_after_expiry'],
  ])('honors 429 Retry-After: %s', async (_label, header, delay, state, reason) => {
    const id = await closed(); const now = Date.now();
    const send = vi.fn<typeof fetch>(async () => new Response('PRIVATE provider body', { status: 429, headers: { 'Retry-After': String(header) } }));
    await runQuestionClosures(runtime, { fetchImpl: send }, undefined, () => now);
    expect(send).toHaveBeenCalledTimes(1);
    const [task] = await tasks(id);
    expect(task).toMatchObject({ state, reason, attempts: 1, due_at: now + Number(delay) });
    expect(JSON.stringify(task)).not.toContain('PRIVATE');
  });

  it('uses the HTTP-date Retry-After, not the short inline retry budget', async () => {
    const id = await closed(); const now = Date.now();
    const next = new Date(now + 120_000).toUTCString();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    await runQuestionClosures(runtime, { fetchImpl: async () => new Response(null, { status: 429, headers: { 'Retry-After': next } }) }, undefined, () => now);
    expect((await tasks(id))[0].due_at).toBe(Date.parse(next));
  });

  it('classifies configuration failure safely and recovers after configuration is repaired', async () => {
    const id = await closed(); let now = Date.now();
    await runQuestionClosures({ ...runtime, VAPID_PRIVATE_KEY: 'invalid private key' }, { fetchImpl: accepted }, id, () => now);
    expect(await tasks(id)).toMatchObject([{ state: 'retry', reason: 'configuration', attempts: 1 }]);
    now += 30_000;
    await runQuestionClosures(runtime, { fetchImpl: accepted }, id, () => now);
    expect(await tasks(id)).toMatchObject([{ state: 'delivered', attempts: 2 }]);
  });

  it.each([400, 403, 404, 410, 413])('terminal HTTP %s does not retry', async status => {
    const id = await closed();
    const send = vi.fn<typeof fetch>(async () => new Response(null, { status }));
    await runQuestionClosures(runtime, { fetchImpl: send });
    await runQuestionClosures(runtime, { fetchImpl: send });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await tasks(id)).toMatchObject([{ state: 'permanent_failed', reason: status === 404 || status === 410 ? 'subscription_gone' : 'provider_4xx' }]);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM devices').first('n')).toBe(status === 404 || status === 410 ? 0 : 1);
  });

  it('exhausts eight persistent transport attempts with bounded backoff and no inline retry', async () => {
    const id = await closed(); let now = Date.now();
    const send = vi.fn<typeof fetch>(async () => { throw new Error('PRIVATE credentials and SQL binds'); });
    for (let n = 1; n <= 8; n++) {
      await runQuestionClosures(runtime, { fetchImpl: send }, undefined, () => now);
      const [row] = await tasks(id);
      expect(row.attempts).toBe(n);
      if (n < 8) { expect(row.due_at - now).toBe(Math.min(30_000 * 2 ** (n - 1), 3600_000)); now = row.due_at; }
    }
    expect(send).toHaveBeenCalledTimes(8);
    expect(await tasks(id)).toMatchObject([{ state: 'permanent_failed', reason: 'attempts_exhausted' }]);
    await runQuestionClosures(runtime, { fetchImpl: send }, undefined, () => now + 3600_000);
    expect(send).toHaveBeenCalledTimes(8);
  });

  it.each(['age', 'attempts'] as const)('retires %s-exhausted tasks without a send', async kind => {
    const id = await closed(); const [row] = await tasks(id);
    if (kind === 'attempts') await env.DB.prepare('UPDATE question_closures SET attempts = 8').run();
    const send = vi.fn(accepted);
    await runQuestionClosures(runtime, { fetchImpl: send }, undefined, () => row.created_at + (kind === 'age' ? CLOSURE_MAX_AGE_MS : 0));
    expect(send).not.toHaveBeenCalled();
    expect(await tasks(id)).toMatchObject([{ state: 'permanent_failed', reason: `${kind}_exhausted` }]);
  });
});

describe('leases and crash windows', () => {
  it('coordinates overlapping cron and duplicate immediate processing through the same lease', async () => {
    const id = await closed(); const entered = deferred<void>(); const release = deferred<Response>();
    const send = vi.fn<typeof fetch>(async () => { entered.resolve(); return release.promise; });
    const first = runQuestionClosures(runtime, { fetchImpl: send }, id);
    await entered.promise;
    await Promise.all([runQuestionClosures(runtime, { fetchImpl: send }), runQuestionClosures(runtime, { fetchImpl: send }, id)]);
    expect(send).toHaveBeenCalledTimes(1);
    release.resolve(new Response(null, { status: 201 })); await first;
    expect(await tasks(id)).toMatchObject([{ state: 'delivered', attempts: 1 }]);
  });

  it('recovers a claim abandoned before sending only after lease expiry', async () => {
    const id = await closed(); const now = Date.now(); const [row] = await tasks(id);
    const old = await claimClosure(env.DB, row, now); expect(old).not.toBeNull();
    expect(await claimClosure(env.DB, row, now + CLOSURE_LEASE_MS - 1)).toBeNull();
    const fresh = await claimClosure(env.DB, row, now + CLOSURE_LEASE_MS);
    expect(fresh?.lease_token).not.toBe(old?.lease_token); expect(fresh?.attempts).toBe(2);
    expect(await finishClosure(env.DB, old!, 'delivered', 'accepted', now + CLOSURE_LEASE_MS)).toBe(false);
    expect(await finishClosure(env.DB, old!, 'permanent_failed', 'subscription_gone', now + CLOSURE_LEASE_MS, now, true)).toBe(false);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM devices').first('n')).toBe(1);
    expect(await finishClosure(env.DB, fresh!, 'delivered', 'accepted', now + CLOSURE_LEASE_MS)).toBe(true);
  });

  it('rejects an expired executor ack even before another executor reclaims it', async () => {
    const id = await closed(); const now = Date.now();
    const task = (await claimClosure(env.DB, (await tasks(id))[0], now))!;
    expect(await finishClosure(env.DB, task, 'delivered', 'accepted', now + CLOSURE_LEASE_MS)).toBe(false);
    expect(await tasks(id)).toMatchObject([{ state: 'leased', attempts: 1 }]);
  });

  it.each([201, 410, 503])('late in-flight HTTP %s cannot overwrite a newer execution or delete its subscription', async status => {
    const id = await closed(); let now = Date.now(); const entered = deferred<void>(); const release = deferred<Response>();
    const old = runQuestionClosures(runtime, { fetchImpl: async () => { entered.resolve(); return release.promise; } }, id, () => now);
    await entered.promise; now += CLOSURE_LEASE_MS;
    await runQuestionClosures(runtime, { fetchImpl: accepted }, id, () => now);
    release.resolve(new Response(null, { status }));
    expect((await old).stale).toBe(1);
    expect(await tasks(id)).toMatchObject([{ state: 'delivered', attempts: 2, reason: 'accepted' }]);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM devices').first('n')).toBe(1);
  });

  it('safely replays an accepted push after a real SQL ack failure without new inbox/unread rows', async () => {
    const id = await closed(); let now = Date.now(); const send = vi.fn(accepted);
    await env.DB.prepare(`CREATE TRIGGER fail_ack BEFORE UPDATE OF state ON question_closures
      WHEN NEW.state = 'delivered' BEGIN SELECT RAISE(ABORT, 'ack lost'); END;`).run();
    try {
      expect((await runQuestionClosures(runtime, { fetchImpl: send }, id, () => now)).errors).toBe(1);
      expect(await tasks(id)).toMatchObject([{ state: 'leased' }]);
    } finally { await env.DB.exec('DROP TRIGGER fail_ack'); }
    now += CLOSURE_LEASE_MS;
    await runQuestionClosures(runtime, { fetchImpl: send }, id, () => now);
    expect(send).toHaveBeenCalledTimes(2);
    expect(await tasks(id)).toMatchObject([{ state: 'delivered', attempts: 2 }]);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM push_logs WHERE read_at IS NULL AND hidden = 0').first('n')).toBe(1);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM messages').first('n')).toBe(1);
    const topics = send.mock.calls.map(([, init]) => new Headers(init?.headers).get('Topic'));
    expect(topics[0]).toBeTruthy(); expect(topics[1]).toBe(topics[0]);
  });
});

describe('lifecycle and bounded maintenance', () => {
  it.each(['delete', 'replace', 'ttl', 'disabled', 'secret', 'subscription', 'recreate', 'hide'] as const)('cancels a closure after %s', async kind => {
    const id = await closed();
    if (kind === 'delete') await deleteMessage(env.DB, id);
    if (kind === 'replace') {
      await env.DB.prepare("UPDATE messages SET notif_id = 'replace' WHERE id = ?").bind(id).run();
      await deleteMessagesByNotifId(env.DB, 'replace', 'unrelated');
      expect(await env.DB.prepare('SELECT id FROM messages WHERE id = ?').bind(id).first()).toBeTruthy();
      await deleteMessage(env.DB, id);
    }
    if (kind === 'ttl') { await env.DB.prepare('UPDATE messages SET expires_at = 1 WHERE id = ?').bind(id).run(); await deleteExpiredMessages(env.DB); }
    if (kind === 'disabled') await env.DB.exec('UPDATE devices SET disabled = 2');
    if (kind === 'secret') await env.DB.exec("UPDATE devices SET secret_hash = 'new secret hash'");
    if (kind === 'subscription') await env.DB.exec("UPDATE devices SET endpoint = 'https://push.example.com/new'");
    if (kind === 'recreate') { await env.DB.exec('DELETE FROM devices'); await device('d0'); }
    if (kind === 'hide') await hideDeviceMessage(env.DB, 'd0', id);
    const send = vi.fn(accepted); await runQuestionClosures(runtime, { fetchImpl: send });
    expect(send).not.toHaveBeenCalled();
    expect(await tasks(id)).toMatchObject([{ state: 'canceled', reason: 'ineligible' }]);
  });

  it('does not snapshot an already transferred recipient from an old sent receipt', async () => {
    await device(); const id = await ask();
    await env.DB.exec("INSERT INTO users(id, name, email) VALUES ('new-owner', 'N', 'n@example.test'); UPDATE devices SET owner_id = 'new-owner';");
    await answerQuestion(env.DB, id, 'yes', 'A');
    expect(await tasks(id)).toMatchObject([{ device_id: '', state: 'canceled', reason: 'no_recipients' }]);
  });

  it('invalidates closures on first claim and prevents ownership rollback', async () => {
    const id = await closed();
    await env.DB.exec("INSERT INTO users(id, name, email) VALUES ('owner', 'N', 'owner@example.test'); UPDATE devices SET owner_id = 'owner';");
    await expect(env.DB.exec("UPDATE devices SET owner_id = NULL;")).rejects.toThrow(/immutable/);
    const send = vi.fn(accepted); await runQuestionClosures(runtime, { fetchImpl: send });
    expect(send).not.toHaveBeenCalled();
    expect(await tasks(id)).toMatchObject([{ state: 'canceled' }]);
    expect(await env.DB.prepare('SELECT claim_version FROM devices').first('claim_version')).toBe(1);
  });

  it('checks eligibility after claiming, not merely when listing due work', async () => {
    const id = await closed();
    await env.DB.prepare(`CREATE TRIGGER disable_after_claim AFTER UPDATE OF state ON question_closures
      WHEN NEW.state = 'leased' BEGIN UPDATE devices SET disabled = 2 WHERE id = NEW.device_id; END;`).run();
    try {
      const send = vi.fn(accepted); await runQuestionClosures(runtime, { fetchImpl: send });
      expect(send).not.toHaveBeenCalled(); expect(await tasks(id)).toMatchObject([{ state: 'canceled' }]);
    } finally { await env.DB.exec('DROP TRIGGER disable_after_claim'); }
  });

  it('does not send a closed answer to a now-banned account', async () => {
    await device('d0');
    await env.DB.exec("INSERT INTO users(id, name, email, banned) VALUES ('banned-owner', 'N', 'ban@example.test', 0); UPDATE devices SET owner_id = 'banned-owner';");
    const id = await ask(); await answerQuestion(env.DB, id, 'yes', 'A');
    await env.DB.exec("UPDATE users SET banned = 1 WHERE id = 'banned-owner'");
    const send = vi.fn(accepted);
    await runQuestionClosures({ ...runtime, AUTH_MODE: 'accounts' }, { fetchImpl: send });
    expect(send).not.toHaveBeenCalled(); expect(await tasks(id)).toMatchObject([{ state: 'canceled', reason: 'ineligible' }]);
  });

  it('does not let an old 410 delete a newly registered subscription', async () => {
    const id = await closed();
    await runQuestionClosures(runtime, { fetchImpl: async () => {
      await env.DB.exec("UPDATE devices SET endpoint = 'https://push.example.com/rotated', auth = 'new auth'");
      return new Response(null, { status: 410 });
    } });
    expect(await tasks(id)).toMatchObject([{ state: 'permanent_failed', reason: 'subscription_gone' }]);
    expect(await env.DB.prepare('SELECT endpoint FROM devices').first('endpoint')).toBe('https://push.example.com/rotated');
  });

  it('also snapshot-guards 410 cleanup in the ordinary send path', async () => {
    await device();
    await deliverMessage(runtime, normalizeMessage({ title: 'test' }), {}, { fetchImpl: async () => {
      await env.DB.exec("UPDATE devices SET endpoint = 'https://push.example.com/rotated'");
      return new Response(null, { status: 410 });
    } });
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM devices').first('n')).toBe(1);
  });

  it('terminates re-alerts on answer and rejects a stale already-claimed re-alert before sending', async () => {
    await device(); const id = await ask({ level: 'critical', retry: 60, expire: 600 });
    const row = await env.DB.prepare('SELECT * FROM realerts WHERE message_id = ?').bind(id).first<{ next_alert_at: number }>();
    const raw = await claimRealert(env.DB, id, row!.next_alert_at, Date.now() + 120_000);
    await answerQuestion(env.DB, id, 'yes', 'A');
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM realerts').first('n')).toBe(0);
    const { input, target } = JSON.parse(raw!); const send = vi.fn(accepted);
    expect((await realertMessage(runtime, id, input, target, { fetchImpl: send })).sent).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('does not retry an in-flight re-alert as an answerable prompt once the question closes', async () => {
    await device(); const id = await ask({ level: 'critical', retry: 60, expire: 600 });
    const raw = await env.DB.prepare('SELECT payload FROM realerts WHERE message_id = ?').bind(id).first<string>('payload');
    const { input, target } = JSON.parse(raw!);
    const send = vi.fn<typeof fetch>(async () => {
      await answerQuestion(env.DB, id, 'yes', 'Phone');
      return new Response(null, { status: 503 });
    });
    const result = await realertMessage(runtime, id, input, target, { fetchImpl: send, sleep: async () => {} });
    expect(send).toHaveBeenCalledTimes(1); expect(result.skipped).toBe(1);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM push_logs').first('n')).toBe(1);
  });

  it('keeps read/hide stopping re-alerts, while the closure remains a passive replacement', async () => {
    await device(); const id = await ask({ level: 'critical', retry: 60, expire: 600 });
    await markDeviceMessageRead(env.DB, 'phone', id);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM realerts').first('n')).toBe(0);
    await answerQuestion(env.DB, id, 'yes', 'A');
    const send = vi.fn(accepted); await runQuestionClosures(runtime, { fetchImpl: send });
    expect(send).toHaveBeenCalledTimes(1);
    expect(new Headers(send.mock.calls[0][1]?.headers).get('Urgency')).toBe('low');
  });

  it('cron recovers an older retry even with no new expiration', async () => {
    const id = await closed();
    await runQuestionClosures(runtime, { fetchImpl: async () => new Response(null, { status: 503 }) });
    await env.DB.exec('UPDATE question_closures SET due_at = 0');
    const send = vi.fn(accepted);
    expect(await closeExpiredQuestions(runtime, Date.now(), { fetchImpl: send })).toBe(0);
    expect(await tasks(id)).toMatchObject([{ state: 'delivered', attempts: 2 }]);
  });

  it('bounds each batch and active network concurrency', async () => {
    const id = await closed(55); let active = 0; let maximum = 0;
    const send = vi.fn<typeof fetch>(async () => {
      active++; maximum = Math.max(maximum, active);
      await new Promise(r => setTimeout(r, 1)); active--;
      return new Response(null, { status: 201 });
    });
    expect((await runQuestionClosures(runtime, { fetchImpl: send })).claimed).toBe(50);
    expect(send).toHaveBeenCalledTimes(50); expect(maximum).toBeLessThanOrEqual(6);
    expect((await tasks(id)).filter(r => r.state === 'pending')).toHaveLength(5);
    await runQuestionClosures(runtime, { fetchImpl: send }); expect(send).toHaveBeenCalledTimes(55);
  });

  it('uses an ordered active-task index rather than sorting the entire due backlog each cron', async () => {
    const plan = await env.DB.prepare(`EXPLAIN QUERY PLAN SELECT * FROM question_closures
      WHERE state IN ('pending', 'retry', 'leased') AND due_at <= ? ORDER BY due_at LIMIT 50`)
      .bind(Date.now()).all<{ detail: string }>();
    const details = plan.results.map(row => row.detail).join('\n');
    expect(details).toContain('idx_question_closures_due');
    expect(details).not.toContain('TEMP B-TREE');
  });

  it('retains terminal outcomes seven days and prunes at most 200 without deleting active work', async () => {
    const id = await closed(); const now = Date.now();
    await env.DB.prepare(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<205)
      INSERT INTO question_closures (message_id, device_id, device_version, state, created_at, due_at, finished_at)
      SELECT 'terminal-' || x, '', '', 'delivered', 1, 1, ? FROM n`).bind(now).run();
    expect(await pruneClosures(env.DB, now + CLOSURE_RETENTION_MS - 1)).toBe(0);
    expect(await pruneClosures(env.DB, now + CLOSURE_RETENTION_MS)).toBe(200);
    expect(await pruneClosures(env.DB, now + CLOSURE_RETENTION_MS)).toBe(5);
    expect(await tasks(id)).toMatchObject([{ state: 'pending' }]);
  });

  it('emits safe aggregate diagnostics only on work, never payloads, secrets or raw errors', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const id = await closed();
    await runQuestionClosures(runtime, { fetchImpl: async () => { throw new Error('PRIVATE secret password email SQL'); } });
    expect(info).toHaveBeenCalledTimes(1);
    const log = JSON.parse(info.mock.calls[0][0] as string);
    expect(log).toMatchObject({ event: 'question_closures', claimed: 1, retry: 1 });
    await runQuestionClosures(runtime, { fetchImpl: accepted }); expect(info).toHaveBeenCalledTimes(1);
    const stats = await closureStats(env.DB);
    expect(stats.states.retry).toBe(1); expect(stats.reasons.transport).toBe(1);
    const text = JSON.stringify([info.mock.calls, stats, await tasks(id)]);
    for (const secret of ['PRIVATE', FIXTURES.auth, FIXTURES.p256dh, 'push.example.com']) expect(text).not.toContain(secret);
  });

  it('exposes only aggregate closure diagnostics through the existing read-protected stats route', async () => {
    const id = await closed();
    const call = async (path: string, init: RequestInit = {}) => {
      const ctx = createExecutionContext();
      const request = new Request(`https://pwa.test${path}`, init) as Parameters<typeof worker.fetch>[0];
      const response = await worker.fetch(request, runtime, ctx);
      await waitOnExecutionContext(ctx); return response;
    };
    expect((await call('/api/admin/stats')).status).toBe(401);
    const admin = { Authorization: `Bearer ${MASTER_KEY}`, 'Content-Type': 'application/json' };
    const token = await (await call('/api/admin/tokens', { method: 'POST', headers: admin,
      body: JSON.stringify({ name: 'send only', scopes: ['send'] }) })).json() as { token: string };
    expect((await call('/api/admin/stats', { headers: { Authorization: `Bearer ${token.token}` } })).status).toBe(403);
    const response = await call('/api/admin/stats', { headers: admin }); expect(response.status).toBe(200);
    const body = await response.json() as { questionClosures: { states: { pending: number }; due: number } };
    expect(body.questionClosures.states.pending).toBe(1); expect(body.questionClosures.due).toBe(1);
    const serialized = JSON.stringify(body);
    for (const value of [id, 'PRIVATE', FIXTURES.auth, MASTER_KEY, 'device_version', 'lease_token']) expect(serialized).not.toContain(value);
    expect((await call('/api/question-closures')).status).toBe(404);
  });
});
