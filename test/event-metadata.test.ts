import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { deliverMessage, realertMessage } from '../workers/deliver';
import { runDueRealerts } from '../workers/scheduled';
import { InvalidMetadataError } from '../workers/event-metadata';
import { listDeviceEventMessages } from '../workers/event-store';
import { normalizeMessage } from '../workers/message';
import { countDeviceUnread, getDeviceMessage, hideDeviceMessage, markDeviceMessageRead, pruneDeliveryLogs } from '../workers/store';
import type { Env } from '../workers/types';
import { FIXTURES } from './fixtures';

const db = env.DB;
const workerEnv = env as unknown as Env;

beforeEach(async () => {
  await db.prepare('DELETE FROM realerts').run();
  await db.prepare('DELETE FROM push_logs').run();
  await db.prepare('DELETE FROM messages').run();
  await db.prepare('DELETE FROM devices').run();
  await db.prepare('DELETE FROM event_silences').run();
});

describe('event metadata', () => {
  it('trims bounded fields, keeps level distinct, and redacts nested secret keys', () => {
    const input = normalizeMessage({
      source: '  ci  ', severity: 'critical', fingerprint: '  deploy  ', level: 'passive',
      data: JSON.parse('{"list":[{"Access-Token":"abc","nested":{"private_key":"secret","safe":"ok"}}],"__proto__":{"token":"secret"}}'),
    });
    expect(input).toMatchObject({ source: 'ci', severity: 'critical', fingerprint: 'deploy', level: 'passive' });
    expect(JSON.parse(input.data!)).toEqual(JSON.parse('{"list":[{"Access-Token":"[REDACTED]","nested":{"private_key":"[REDACTED]","safe":"ok"}}],"__proto__":{"token":"[REDACTED]"}}'));
    expect(({} as Record<string, unknown>).token).toBeUndefined();
  });

  it('rejects invalid shape, enum, code point length, and UTF-8 byte size', () => {
    for (const params of [
      { source: 1 }, { source: 'a'.repeat(101) }, { fingerprint: '🍀'.repeat(201) },
      { severity: 'urgent' }, { data: ['not an object'] }, { data: 'x' },
      { data: { note: '🍀'.repeat(5000) } },
    ]) {
      expect(() => normalizeMessage(params)).toThrow(InvalidMetadataError);
    }
    expect(normalizeMessage({ source: '🍀'.repeat(100) }).source).toHaveLength(200);
  });

  it('strips all metadata for ciphertext before scheduled serialization', () => {
    const input = normalizeMessage({ ciphertext: 'opaque', source: 'ci', severity: 'critical', fingerprint: 'f', data: { token: 'a' } });
    expect(input).not.toHaveProperty('source');
    expect(input).not.toHaveProperty('severity');
    expect(input).not.toHaveProperty('fingerprint');
    expect(input).not.toHaveProperty('data');
    expect(JSON.stringify({ input })).not.toContain('token');
  });
});

describe('silenced delivery', () => {
  it('archives ephemeral events, logs every targeted device, and never fetches push', async () => {
    const now = Date.now();
    await db.prepare(`INSERT INTO event_silences (id, field, value, source, created_at) VALUES ('rule-1', 'fingerprint', 'deploy', NULL, ?)`).bind(now).run();
    await db.prepare(`INSERT INTO devices (id, device_key, name, endpoint, p256dh, auth, created_at, updated_at)
      VALUES ('d-1', 'key-1', 'Phone', 'https://push.test/d-1', ?, ?, ?, ?),
             ('d-2', 'key-2', 'Tablet', 'https://push.test/d-2', ?, ?, ?, ?)`)
      .bind(FIXTURES.p256dh, FIXTURES.auth, now, now, FIXTURES.p256dh, FIXTURES.auth, now, now).run();
    const push = async () => { throw new Error('push should not run'); };
    const input = normalizeMessage({ title: 'Deploy', body: 'Done', source: 'ci', severity: 'success', fingerprint: 'deploy', data: { api_key: 'hidden' }, isArchive: false });
    const result = await deliverMessage(workerEnv, input, {}, { fetchImpl: push as typeof fetch });
    expect(result).toMatchObject({ total: 2, sent: 0, failed: 0, skipped: 2 });
    expect(result.messageId).toBeTruthy();
    const row = await db.prepare('SELECT source, severity, fingerprint, data, event_owner, silenced FROM messages WHERE id = ?')
      .bind(result.messageId).first<{ source: string; severity: string; fingerprint: string; data: string; event_owner: string; silenced: number }>();
    expect(row).toEqual({ source: 'ci', severity: 'success', fingerprint: 'deploy', data: '{"api_key":"[REDACTED]"}', event_owner: '', silenced: 1 });
    const logs = await db.prepare('SELECT status, error FROM push_logs WHERE message_id = ? ORDER BY device_id').bind(result.messageId).all<{ status: string; error: string }>();
    expect(logs.results).toEqual([{ status: 'skipped', error: 'silence:rule-1' }, { status: 'skipped', error: 'silence:rule-1' }]);
  });

  it('does not silence questions and never stores plaintext ciphertext metadata', async () => {
    await db.prepare(`INSERT INTO event_silences (id, field, value, created_at) VALUES ('rule-1', 'source', 'ci', ?)`).bind(Date.now()).run();
    const noPush = async () => { throw new Error('no devices to push'); };
    const question = await deliverMessage(workerEnv, normalizeMessage({ source: 'ci', choices: ['Yes'] }), { deviceKeys: ['phone'] }, { fetchImpl: noPush as typeof fetch });
    expect(question.skipped).toBe(0);
    expect((await db.prepare('SELECT silenced FROM messages WHERE id = ?').bind(question.messageId).first<{ silenced: number }>())?.silenced).toBe(0);
    const ciphertext = await deliverMessage(workerEnv, { ...normalizeMessage({ ciphertext: 'opaque', iv: 'nonce' }), source: 'ci', data: '{"token":"oops"}' }, {});
    expect((await db.prepare('SELECT silenced, source, data FROM messages WHERE id = ?').bind(ciphertext.messageId).first())).toEqual({ silenced: 0, source: null, data: null });
    const textOnly = await deliverMessage(workerEnv, normalizeMessage({ source: 'ci', title: 'Tell me', allowText: true }), { deviceKeys: ['phone'] });
    expect((await db.prepare('SELECT silenced, choices, allow_text FROM messages WHERE id = ?').bind(textOnly.messageId).first()))
      .toEqual({ silenced: 0, choices: '[]', allow_text: 1 });
  });

  it('keeps device group mutes hidden even when a global silence matches', async () => {
    const now = Date.now();
    await db.prepare(`INSERT INTO event_silences (id, field, value, created_at) VALUES ('rule-1', 'severity', 'error', ?)`).bind(now).run();
    await db.prepare(`INSERT INTO devices (id, device_key, endpoint, p256dh, auth, muted_groups, created_at, updated_at)
      VALUES ('muted', 'muted-key', 'https://push.test/muted', ?, ?, '["default"]', ?, ?),
             ('normal', 'normal-key', 'https://push.test/normal', ?, ?, '[]', ?, ?)`)
      .bind(FIXTURES.p256dh, FIXTURES.auth, now, now, FIXTURES.p256dh, FIXTURES.auth, now, now).run();
    const result = await deliverMessage(workerEnv, normalizeMessage({ severity: 'error', body: 'failed' }), {});
    expect(result).toMatchObject({ skipped: 2, total: 2, sent: 0 });
    const logs = await db.prepare('SELECT device_id, error FROM push_logs WHERE message_id = ? ORDER BY device_id')
      .bind(result.messageId).all<{ device_id: string; error: string }>();
    expect(logs.results).toEqual([
      { device_id: 'muted', error: 'muted group "default"' },
      { device_id: 'normal', error: 'silence:rule-1' },
    ]);
  });

  it('sets an immutable owner namespace and retains Bark id replacement', async () => {
    const scoped = await deliverMessage(workerEnv, normalizeMessage({ source: 'ci', fingerprint: 'deploy', event_owner: 'spoof' }), { ownerScope: 'account-a' });
    expect((await db.prepare('SELECT event_owner FROM messages WHERE id = ?').bind(scoped.messageId).first<{ event_owner: string }>())?.event_owner).toBe('account-a');
    const input = normalizeMessage({ id: 'release', fingerprint: 'deploy' });
    const first = await deliverMessage(workerEnv, input, {});
    const second = await deliverMessage(workerEnv, input, {});
    expect(second.messageId).not.toBe(first.messageId);
    const rows = await db.prepare('SELECT id, event_owner FROM messages WHERE notif_id = ?').bind('release').all<{ id: string; event_owner: string }>();
    expect(rows.results).toEqual([{ id: second.messageId, event_owner: '' }]);
  });

  it('shows only silence skips in device inbox and preserves them through retention/read/hide', async () => {
    const now = Date.now();
    await db.prepare(`INSERT INTO messages (id, title, created_at, silenced) VALUES ('silenced', 'S', ?, 1), ('ordinary', 'O', ?, 0)`)
      .bind(now - 1000, now - 2000).run();
    await db.prepare(`INSERT INTO push_logs (message_id, device_id, status, error, created_at)
      VALUES ('silenced', 'phone', 'skipped', 'silence:rule-1', ?),
             ('ordinary', 'phone', 'skipped', 'muted group "default"', ?),
             ('silenced', 'other', 'skipped', 'silence:rule-1', ?),
             ('ordinary', 'phone', 'realert', NULL, ?)`)
      .bind(now - 1000, now - 2000, now - 1000, now - 2000).run();
    for (const id of ['phone', 'other']) {
      await db.prepare('INSERT INTO devices (id,device_key,endpoint,p256dh,auth,created_at,updated_at) VALUES (?,?,?,?,?,1,1)').bind(id,id,id,'p','a').run();
    }
    await db.prepare('UPDATE push_logs SET device_identity = (SELECT notification_identity FROM devices WHERE id = push_logs.device_id)').run();
    expect((await listDeviceEventMessages(db, 'phone')).messages.map((m) => m.id)).toEqual(['silenced']);
    expect(await countDeviceUnread(db, 'phone')).toBe(1);
    expect((await getDeviceMessage(db, 'phone', 'ordinary'))).toBeNull();
    await markDeviceMessageRead(db, 'phone', 'silenced');
    expect(await countDeviceUnread(db, 'phone')).toBe(0);
    expect((await getDeviceMessage(db, 'other', 'silenced'))?.read).toBe(0);
    expect(await pruneDeliveryLogs(db, now + 1)).toBe(2);
    expect((await getDeviceMessage(db, 'phone', 'silenced'))?.id).toBe('silenced');
    expect(await hideDeviceMessage(db, 'phone', 'silenced')).toBe(1);
    expect((await listDeviceEventMessages(db, 'phone')).messages).toHaveLength(0);
    expect((await listDeviceEventMessages(db, 'other')).messages).toHaveLength(1);
  });

  it('does not schedule silenced critical re-alerts, and cancels existing ones when a rule appears', async () => {
    const now = Date.now();
    await db.prepare(`INSERT INTO devices (id, device_key, endpoint, p256dh, auth, created_at, updated_at)
      VALUES ('phone', 'key-phone', 'https://push.test/phone', ?, ?, ?, ?)`)
      .bind(FIXTURES.p256dh, FIXTURES.auth, now, now).run();
    const noPush = async () => new Response(null, { status: 201 });
    await db.prepare(`INSERT INTO event_silences (id, field, value, created_at) VALUES ('rule-1', 'source', 'ci', ?)`).bind(now).run();
    const critical = normalizeMessage({ body: 'Failure', level: 'critical', retry: 60, source: 'ci' });
    const silenced = await deliverMessage(workerEnv, critical, { sender: "master" }, { fetchImpl: noPush as typeof fetch });
    expect(silenced).toMatchObject({ sent: 0, skipped: 1 });
    expect((await db.prepare('SELECT * FROM realerts WHERE message_id = ?').bind(silenced.messageId).first())).toBeNull();
    await db.prepare('DELETE FROM event_silences').run();
    const initial = await deliverMessage(workerEnv, critical, { sender: "master" }, { fetchImpl: noPush as typeof fetch });
    expect(initial.sent).toBe(1);
    expect((await db.prepare('SELECT * FROM realerts WHERE message_id = ?').bind(initial.messageId).first())).toBeTruthy();
    await db.prepare(`INSERT INTO event_silences (id, field, value, created_at) VALUES ('rule-2', 'source', 'ci', ?)`).bind(now).run();
    const failPush = async () => { throw new Error('re-alert should not push'); };
    expect(await runDueRealerts(workerEnv, Date.now() + 61_000, { fetchImpl: failPush as typeof fetch }))
      .toEqual({ sent: 0, skipped: 1 });
    expect((await db.prepare('SELECT * FROM realerts WHERE message_id = ?').bind(initial.messageId).first())).toBeNull();
    expect((await db.prepare('SELECT silenced FROM messages WHERE id = ?').bind(initial.messageId).first<{ silenced: number }>())?.silenced).toBe(0);
  });

  it('reports actual silenced re-alert recipient counts, including no remaining devices', async () => {
    const now = Date.now();
    await db.prepare(`INSERT INTO devices (id, device_key, endpoint, p256dh, auth, created_at, updated_at)
      VALUES ('a', 'key-a', 'https://push.test/a', ?, ?, ?, ?),
             ('b', 'key-b', 'https://push.test/b', ?, ?, ?, ?)`)
      .bind(FIXTURES.p256dh, FIXTURES.auth, now, now, FIXTURES.p256dh, FIXTURES.auth, now, now).run();
    await db.prepare(`INSERT INTO event_silences (id, field, value, created_at)
      VALUES ('rule-counts', 'source', 'ci', ?)`).bind(now).run();
    const input = normalizeMessage({ body: 'Failure', source: 'ci', level: 'critical', retry: 60 });
    const failPush = async () => { throw new Error('silenced re-alert must not push'); };
    expect(await realertMessage(workerEnv, 'count-test', input, {}, { fetchImpl: failPush as typeof fetch }))
      .toMatchObject({ sent: 0, skipped: 2, total: 2, silenced: true });
    await db.prepare('DELETE FROM devices').run();
    expect(await realertMessage(workerEnv, 'count-test', input, {}, { fetchImpl: failPush as typeof fetch }))
      .toMatchObject({ sent: 0, skipped: 0, total: 0, silenced: true });
  });

  it('acknowledges a re-alert only when a recipient actually hides its inbox entry', async () => {
    const now = Date.now();
    await db.prepare(`INSERT INTO devices (id, device_key, endpoint, p256dh, auth, created_at, updated_at)
      VALUES ('recipient', 'key-recipient', 'https://push.test/recipient', ?, ?, ?, ?)`)
      .bind(FIXTURES.p256dh, FIXTURES.auth, now, now).run();
    const input = normalizeMessage({ title: 'Alert', body: 'Needs attention', level: 'critical', retry: 60 });
    const sent = await deliverMessage(workerEnv, input, {}, {
      fetchImpl: (async () => new Response(null, { status: 201 })) as typeof fetch,
    });
    const id = sent.messageId!;
    expect(await hideDeviceMessage(db, 'unrelated-device', id)).toBe(0);
    expect(await db.prepare('SELECT * FROM realerts WHERE message_id = ?').bind(id).first()).not.toBeNull();
    expect(await hideDeviceMessage(db, 'recipient', id)).toBe(1);
    expect(await db.prepare('SELECT * FROM realerts WHERE message_id = ?').bind(id).first()).toBeNull();
    expect(await db.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first()).not.toBeNull();
    expect(await runDueRealerts(workerEnv, now + 61_000, {
      fetchImpl: (async () => { throw new Error('hidden alert must not reappear'); }) as typeof fetch,
    })).toEqual({ sent: 0, skipped: 0 });
  });
});
