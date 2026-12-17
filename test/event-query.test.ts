import { env, createExecutionContext } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../workers/app';
import { listDeviceEventMessages, listEventMessages } from '../workers/event-store';
import { decodeCursor } from '../workers/pagination';
import type { Env } from '../workers/types';
import { sha256Hex } from '../workers/util';
import { MASTER_KEY } from './fixtures';

const db = env.DB;
const now = Date.now();

async function message(id: string, at: number, props: {
  owner?: string; source?: string | null; fingerprint?: string | null; severity?: string | null;
  group?: string; silenced?: number; encrypted?: number; choices?: string; archive?: number; expires?: number;
  read?: number; body?: string; data?: string; allowText?: number; passkeyText?: number;
} = {}) {
  await db.prepare(`INSERT INTO messages (id,title,body,created_at,event_owner,source,fingerprint,severity,
    group_name,silenced,encrypted,choices,is_archive,expires_at,read,data,allow_text,passkey_text)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
    id, id, props.body ?? id, at, props.owner ?? '', props.source ?? null,
    props.fingerprint ?? null, props.severity ?? null, props.group ?? 'default',
    props.silenced ?? 0, props.encrypted ?? 0, props.choices ?? null,
    props.archive ?? 1, props.expires ?? null, props.read ?? 0, props.data ?? null,
    props.allowText ?? 0, props.passkeyText ?? 0
  ).run();
}

async function device(id: string) {
  await db.prepare(`INSERT INTO devices (id,device_key,endpoint,p256dh,auth,created_at,updated_at,secret_hash)
    VALUES (?,?,?,?,?,?,?,?)`).bind(id, id, `https://push.example/${id}`, 'key', 'auth', now, now, await sha256Hex('secret')).run();
}

async function log(id: string, deviceId: string, status = 'sent', error: string | null = null, hidden = 0) {
  await db.prepare(`INSERT INTO push_logs (message_id,device_id,status,error,created_at,hidden,device_identity)
    VALUES (?,?,?,?,?,?,(SELECT notification_identity FROM devices WHERE id = ?))`).bind(id, deviceId, status, error, now, hidden, deviceId).run();
}

async function request(path: string, credential = path.startsWith('/api/me/') ? 'Device secret' : `Bearer ${MASTER_KEY}`) {
  return worker.fetch(new Request(`https://pwa.test${path}`, {
    headers: { Authorization: credential },
  }) as unknown as Parameters<typeof worker.fetch>[0], env as unknown as Env, createExecutionContext());
}

beforeEach(async () => {
  for (const table of ['push_logs', 'messages', 'devices', 'api_tokens', 'event_silences']) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
});

describe('event listings', () => {
  it('groups only after visibility and filters, partitions by owner and source, then cursors representatives', async () => {
    await message('a1', now - 100, { owner: 'a', source: 'ci', fingerprint: 'failed', severity: 'error' });
    await message('a2', now - 90, { owner: 'a', source: 'ci', fingerprint: 'failed', severity: 'warning' });
    await message('b1', now - 80, { owner: 'b', source: 'ci', fingerprint: 'failed' });
    await message('a3', now - 70, { owner: 'a', source: 'logs', fingerprint: 'failed' });
    await message('x1', now - 60, { owner: 'a', source: 'ci', fingerprint: 'other' });
    await message('x2', now - 60, { owner: 'a', source: 'ci', fingerprint: 'other' });
    await message('hidden', now - 50, { owner: 'a', source: 'ci', fingerprint: 'failed', archive: 0 });
    await message('expired', now - 40, { owner: 'a', source: 'ci', fingerprint: 'failed', expires: now - 1 });
    await message('question', now - 30, { fingerprint: 'failed', choices: '["Yes","No"]' });
    await message('encrypted', now - 20, { fingerprint: 'failed', encrypted: 1 });
    const all = await listEventMessages(db, { grouped: true });
    expect(all.messages.map((m) => m.id)).toEqual(['encrypted', 'question', 'x2', 'a3', 'b1', 'a2']);
    expect(all.messages.find((m) => m.id === 'a2')).toMatchObject({ aggregation: { count: 2, first_seen: now - 100, last_seen: now - 90 } });
    expect(all.messages.find((m) => m.id === 'x2')).toMatchObject({ aggregation: { count: 2 } });
    expect(all.messages.find((m) => m.id === 'question')).not.toHaveProperty('aggregation');
    expect(all.messages.find((m) => m.id === 'encrypted')).not.toHaveProperty('aggregation');
    expect(all.messages[0]).not.toHaveProperty('rn');
    const filtered = await listEventMessages(db, { grouped: true, severity: 'error' });
    expect(filtered.messages.map((m) => m.id)).toEqual(['a1']);
    expect(filtered.messages[0].aggregation?.count).toBe(1);

    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await listEventMessages(db, { grouped: true, limit: 2, cursor: decodeCursor(cursor ?? undefined) });
      ids.push(...page.messages.map((m) => m.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(ids).toEqual(all.messages.map((m) => m.id));
  });

  it('restricts occurrences to a visible group and preserves ungrouped pagination', async () => {
    await message('a1', now - 5, { owner: 'a', source: 'ci', fingerprint: 'err' });
    await message('a2', now - 4, { owner: 'a', source: 'ci', fingerprint: 'err' });
    await message('a3', now - 3, { owner: 'a', source: 'ci', fingerprint: 'err' });
    await message('other-source', now - 2, { owner: 'a', source: 'log', fingerprint: 'err' });
    await message('other-owner', now - 1, { owner: 'b', source: 'ci', fingerprint: 'err' });
    const page = await listEventMessages(db, { occurrencesOf: 'a1', grouped: true, limit: 2 });
    expect(page.messages.map((m) => m.id)).toEqual(['a3', 'a2']);
    const next = await listEventMessages(db, { occurrencesOf: 'a1', cursor: { at: now - 4, id: 'a2' } });
    expect(next.messages.map((m) => m.id)).toEqual(['a1']);
    expect((await listEventMessages(db, { occurrencesOf: 'missing' })).messages).toEqual([]);
    await message('question', now, { fingerprint: 'err', choices: '["a","b"]' });
    expect((await listEventMessages(db, { occurrencesOf: 'question' })).messages).toEqual([]);
  });

  it('keeps only sent and silence-skipped visible device rows, with matching facets/unread', async () => {
    await device('d1'); await device('d2');
    await message('one', now - 5, { fingerprint: 'err', source: 'ci', group: 'visible' });
    await message('two', now - 4, { fingerprint: 'err', source: 'ci', group: 'visible', silenced: 1 });
    await message('three', now - 3, { fingerprint: 'err', source: 'ci', group: 'secret' });
    await message('four', now - 2, { fingerprint: 'err', source: 'ci', group: 'secret', silenced: 1 });
    await log('one', 'd1');
    await log('two', 'd1', 'skipped', 'silence:rule');
    await log('three', 'd1', 'skipped', 'muted');
    await log('four', 'd2', 'skipped', 'silence:rule');
    const result = await listDeviceEventMessages(db, 'd1', { grouped: true });
    expect(result.messages.map((m) => m.id)).toEqual(['two']);
    expect(result.messages[0]).toMatchObject({ aggregation: { count: 2 } });
    expect(result.groups).toEqual(['visible']);
    expect(result.unread).toBe(2);
    expect((await listDeviceEventMessages(db, 'd2', { occurrencesOf: 'one' })).messages).toEqual([]);
  });

  it('keeps open typed-only questions visible ahead of a full page of ordinary events', async () => {
    await device('d1');
    await message('typed-question', now - 200, {
      choices: '[]', allowText: 1, passkeyText: 1, fingerprint: 'same-event',
    });
    await log('typed-question', 'd1');
    for (let i = 0; i < 110; i++) {
      const id = `ordinary-${i}`;
      await message(id, now - i, { fingerprint: 'same-event' });
      await log(id, 'd1');
    }
    const open = await request('/api/me/messages?open=1&grouped=true&limit=10');
    expect(open.status).toBe(200);
    const payload = await open.json() as { messages: Array<Record<string, unknown>> };
    expect(payload.messages).toHaveLength(1);
    expect(payload.messages[0]).toMatchObject({
      id: 'typed-question', choices: '[]', allow_text: 1, passkey_text: 1,
    });
    expect(payload.messages[0]).not.toHaveProperty('aggregation');
    const grouped = await listDeviceEventMessages(db, 'd1', { grouped: true });
    expect(grouped.messages.map((m) => m.id)).toContain('typed-question');
    expect(grouped.messages.find((m) => m.id === 'typed-question')).not.toHaveProperty('aggregation');
  });

  it('rejects malformed list parameters on both endpoints', async () => {
    await device('d1');
    for (const path of ['/api/messages', '/api/me/messages']) {
      for (const query of ['cursor=broken', 'since=abc', 'since=', 'until=1.2', 'severity=urgent', 'grouped=maybe', 'silenced=0']) {
        const res = await request(`${path}?${query}`);
        expect(res.status, `${path}?${query}`).toBe(400);
      }
    }
  });

  it('searches event context including source, fingerprint, and serialized data', async () => {
    await message('source', now - 2, { source: 'build-system', body: 'plain' });
    await message('fingerprint', now - 1, { fingerprint: 'database-outage', body: 'plain' });
    await message('data', now, { data: '{"trace":"customer-xyz"}', body: 'plain' });
    expect((await listEventMessages(db, { q: 'build-system' })).messages.map((m) => m.id)).toEqual(['source']);
    expect((await listEventMessages(db, { q: 'database-outage' })).messages.map((m) => m.id)).toEqual(['fingerprint']);
    expect((await listEventMessages(db, { q: 'customer-xyz' })).messages.map((m) => m.id)).toEqual(['data']);
    expect((await listEventMessages(db, { q: '%_' })).messages).toEqual([]);
  });

  it('exposes the existing API response shape with nested aggregation and safe occurrence anchors', async () => {
    await message('a', now - 2, { owner: 'account-a', source: 'ci', fingerprint: 'failure' });
    await message('b', now - 1, { owner: 'account-a', source: 'ci', fingerprint: 'failure' });
    const list = await request('/api/messages?grouped=true');
    expect(list.status).toBe(200);
    const payload = await list.json() as { success: boolean; messages: Array<Record<string, unknown>>; groups: string[]; unread: number; nextCursor: string | null };
    expect(payload).toMatchObject({ success: true, groups: ['default'], unread: 2, nextCursor: null });
    expect(payload.messages).toHaveLength(1);
    expect(payload.messages[0].aggregation).toMatchObject({ count: 2, first_seen: now - 2, last_seen: now - 1 });
    expect(payload.messages[0]).not.toHaveProperty('count');
    const occurrences = await request('/api/messages?occurrencesOf=b');
    expect((await occurrences.json() as { messages: Array<{ id: string }> }).messages.map((m) => m.id)).toEqual(['b', 'a']);
    const invalid = await request('/api/messages?occurrencesOf=missing');
    expect((await invalid.json() as { messages: unknown[] }).messages).toEqual([]);
  });
});
