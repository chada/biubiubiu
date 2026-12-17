import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../workers/app';
import { pruneDeliveryLogs } from '../workers/store';
import type { Env } from '../workers/types';
import { FIXTURES, MASTER_KEY } from './fixtures';

const admin = { Authorization: `Bearer ${MASTER_KEY}`, 'Content-Type': 'application/json' };
const realFetch = globalThis.fetch;
let pushCount = 0;

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://pwa.test${path}`, init) as unknown as Parameters<typeof worker.fetch>[0],
    env as unknown as Env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

async function json(path: string, method = 'GET', body?: unknown, headers = admin) {
  return call(path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

async function subscribe(name: string) {
  const response = await json('/api/subscribe', 'POST', {
    endpoint: `https://push.example.com/acceptance-${name}`,
    name,
    keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth },
  });
  expect(response.status).toBe(200);
  const data = await response.json() as { deviceSecret: string; deviceKey: string };
  return { ...data, headers: { Authorization: `Device ${data.deviceSecret}`, 'Content-Type': 'application/json' } };
}

beforeAll(() => {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://push.example.com/')) {
      pushCount++;
      return new Response(null, { status: 201 });
    }
    return realFetch(input as RequestInfo, init);
  });
});

afterAll(() => vi.unstubAllGlobals());

beforeEach(async () => {
  pushCount = 0;
  for (const table of ['event_silences', 'push_logs', 'messages', 'scheduled', 'devices', 'api_tokens']) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
});

describe('integrated event inbox acceptance', () => {
  it('keeps silenced events visible only to intended devices and supports read, hide and detail', async () => {
    const recipient = await subscribe('recipient');
    const other = await subscribe('other');
    expect((await json('/api/silences', 'POST', { field: 'source', value: 'ci' })).status).toBe(201);

    const send = await json('/api/send', 'POST', {
      title: 'Build failed', body: 'Investigate this failure', source: 'ci', severity: 'error',
      fingerprint: 'build-error', data: { token: 'must-not-survive', build: 42 },
      deviceKeys: [recipient.deviceKey],
    });
    expect(send.status).toBe(200);
    const delivery = await send.json() as { messageId: string; sent: number; skipped: number };
    expect(delivery).toMatchObject({ sent: 0, skipped: 1 });
    expect(pushCount).toBe(0);

    const ownInbox = await (await json('/api/me/messages', 'GET', undefined, recipient.headers)).json() as {
      messages: { id: string; silenced: number; data: string }[]; unread: number;
    };
    expect(ownInbox.messages).toHaveLength(1);
    expect(ownInbox.messages[0]).toMatchObject({ id: delivery.messageId, silenced: 1 });
    expect(JSON.parse(ownInbox.messages[0].data)).toEqual({ token: '[REDACTED]', build: 42 });
    expect(ownInbox.unread).toBe(1);
    const otherInbox = await (await json('/api/me/messages?grouped=true', 'GET', undefined, other.headers)).json() as {
      messages: unknown[]; unread: number; groups: string[];
    };
    expect(otherInbox).toMatchObject({ messages: [], unread: 0, groups: [] });
    const messagePath = `/api/me/messages/${delivery.messageId}`;
    expect((await json(messagePath, 'GET', undefined, recipient.headers)).status).toBe(200);
    expect((await json(messagePath, 'GET', undefined, other.headers)).status).toBe(404);

    const read = await json(`${messagePath}/read`, 'POST', {}, recipient.headers);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ unread: 0 });
    const unread = await json(`${messagePath}/unread`, 'POST', {}, recipient.headers);
    expect(unread.status).toBe(200);
    expect(await unread.json()).toMatchObject({ unread: 1 });
    expect((await json(messagePath, 'DELETE', undefined, recipient.headers)).status).toBe(200);
    expect((await json(messagePath, 'GET', undefined, recipient.headers)).status).toBe(404);
    const hidden = await (await json('/api/me/messages?grouped=true', 'GET', undefined, recipient.headers)).json();
    expect(hidden).toMatchObject({ messages: [], unread: 0 });
    expect((await json(`/api/messages/${delivery.messageId}`)).status).toBe(200);
  });

  it('does not make existing muted-group skips visible as event silences', async () => {
    const recipient = await subscribe('muted');
    await json('/api/me', 'PATCH', { mutedGroups: ['noise'] }, recipient.headers);
    const response = await json('/api/send', 'POST', { body: 'Muted', group: 'noise', fingerprint: 'repeat' });
    const sent = await response.json() as { messageId: string; skipped: number };
    expect(sent.skipped).toBe(1);
    expect(pushCount).toBe(0);
    expect(await (await json('/api/me/messages?grouped=true', 'GET', undefined, recipient.headers)).json())
      .toMatchObject({ messages: [], unread: 0 });
    expect((await json(`/api/me/messages/${sent.messageId}`, 'GET', undefined, recipient.headers)).status).toBe(404);

    await json('/api/silences', 'POST', { field: 'fingerprint', value: 'repeat' });
    await json('/api/send', 'POST', { body: 'Also silenced', group: 'noise', fingerprint: 'repeat' });
    expect(await (await json('/api/me/messages?grouped=true', 'GET', undefined, recipient.headers)).json())
      .toMatchObject({ messages: [], unread: 0 });
  });

  it('retains silenced inbox entries through log cleanup and supports marking all read', async () => {
    const recipient = await subscribe('retention');
    await json('/api/silences', 'POST', { field: 'source', value: 'ci' });
    for (let i = 0; i < 2; i++) {
      await json('/api/send', 'POST', { body: `Event ${i}`, source: 'ci' });
    }
    await env.DB.prepare('UPDATE push_logs SET created_at = 1').run();
    expect(await pruneDeliveryLogs(env.DB, Date.now())).toBe(0);
    expect(await (await json('/api/me/messages', 'GET', undefined, recipient.headers)).json())
      .toMatchObject({ unread: 2 });
    expect((await json('/api/me/messages/read-all', 'POST', {}, recipient.headers)).status).toBe(200);
    const list = await (await json('/api/me/messages', 'GET', undefined, recipient.headers)).json() as {
      unread: number; messages: { read: number }[];
    };
    expect(list.unread).toBe(0);
    expect(list.messages).toHaveLength(2);
    expect(list.messages.every((message) => message.read === 1)).toBe(true);
    await env.DB.prepare('DELETE FROM messages').run();
    expect(await pruneDeliveryLogs(env.DB, Date.now())).toBe(2);
  });

  it('does not silence or aggregate questions even when their source and fingerprint match', async () => {
    const approver = await subscribe('question');
    await json('/api/silences', 'POST', { field: 'source', value: 'agent' });
    for (let i = 0; i < 2; i++) {
      const response = await json('/api/send', 'POST', {
        deviceKeys: [approver.deviceKey], body: 'Approve the next step?', source: 'agent', fingerprint: 'approval', choices: ['Hold', 'Approve'],
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ sent: 1, skipped: 0 });
    }
    expect(pushCount).toBe(2);
    const list = await (await json('/api/messages?grouped=true')).json() as { messages: unknown[] };
    expect(list.messages).toHaveLength(2);
  });

  it('drops encrypted event metadata from scheduled storage before it can be searched', async () => {
    const response = await json('/api/schedule', 'POST', {
      ciphertext: 'c2VjcmV0', iv: '1234567890123456', source: 'secret-source',
      severity: 'critical', fingerprint: 'secret-fingerprint', data: { note: 'secret-context' },
      scheduledAt: Date.now() + 3600_000,
    });
    expect(response.status).toBe(200);
    const result = await response.json() as { id: string };
    const row = await env.DB.prepare('SELECT payload FROM scheduled WHERE id = ?').bind(result.id).first<{ payload: string }>();
    expect(row).not.toBeNull();
    expect(row!.payload).not.toContain('secret-source');
    expect(row!.payload).not.toContain('secret-fingerprint');
    expect(row!.payload).not.toContain('secret-context');
    expect(row!.payload).not.toContain('critical');
  });

  it('returns a Bark-shaped validation error for invalid event severity', async () => {
    const recipient = await subscribe('bark');
    const response = await call(`/${recipient.deviceKey}/Hello?severity=bogus`);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 400 });
    expect(pushCount).toBe(0);
  });
});
