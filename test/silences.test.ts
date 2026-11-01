import { createExecutionContext, env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createSessionValue } from '../workers/auth';
import { silenceApi } from '../workers/silence-api';
import { matchingSilence } from '../workers/silences';
import type { Env } from '../workers/types';
import { sha256Hex } from '../workers/util';
import { MASTER_KEY } from './fixtures';

const ORIGIN = 'https://pwa.test';
const adminHeaders = { Authorization: `Bearer ${MASTER_KEY}`, 'Content-Type': 'application/json' };

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  return silenceApi.fetch(new Request(`${ORIGIN}${path}`, init), env as unknown as Env, createExecutionContext());
}

function post(body: unknown, headers: Record<string, string> = adminHeaders): Promise<Response> {
  return call('/api/silences', { method: 'POST', headers, body: JSON.stringify(body) });
}

async function rule(body: unknown): Promise<{ id: string; field: string; value: string; source: string | null }> {
  const response = await post(body);
  expect(response.status).toBe(201);
  return ((await response.json()) as { rule: { id: string; field: string; value: string; source: string | null } }).rule;
}

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM event_silences').run();
  await env.DB.prepare('DELETE FROM api_tokens').run();
});

describe('admin silence rules', () => {
  it('requires admin scope on all methods, including reads, and rejects cross-origin cookie mutations', async () => {
    const token = 'bb_readonly-silence-test';
    await env.DB.prepare(
      `INSERT INTO api_tokens (id,name,token_hash,scopes,created_at) VALUES (?,?,?,?,?)`
    ).bind('silence-readonly', 'readonly', await sha256Hex(token), '["read"]', Date.now()).run();
    for (const init of [
      { method: 'GET' },
      { method: 'POST', body: '{}' },
      { method: 'DELETE' },
    ]) {
      const path = init.method === 'DELETE' ? '/api/silences/unknown' : '/api/silences';
      expect((await call(path, { ...init, headers: { Authorization: `Bearer ${token}` } })).status).toBe(403);
    }
    expect((await call('/api/silences')).status).toBe(401);

    const cookie = `bb_admin=${await createSessionValue(MASTER_KEY)}`;
    expect((await post({ field: 'source', value: 'CI' }, { Cookie: cookie, 'Content-Type': 'application/json' })).status).toBe(403);
    expect((await post({ field: 'source', value: 'CI' }, {
      Cookie: cookie, Origin: ORIGIN, 'Content-Type': 'application/json',
    })).status).toBe(201);
    expect((await call('/api/silences', { headers: { Cookie: cookie } })).status).toBe(200);
    expect((await call('/api/silences/nonexistent', { method: 'DELETE', headers: { Cookie: cookie } })).status).toBe(403);
  });

  it('trims exact values, validates bounds, deduplicates, and caps rules at 100', async () => {
    const first = await rule({ field: 'fingerprint', value: '  build.failed  ', source: '  CI  ' });
    expect(first).toMatchObject({ value: 'build.failed', source: 'CI' });
    expect((await post({ field: 'fingerprint', value: 'build.failed', source: 'CI' })).status).toBe(409);
    expect((await post({ field: 'fingerprint', value: 'build.failed' })).status).toBe(201);
    expect((await post({ field: 'fingerprint', value: 'Build.failed', source: 'CI' })).status).toBe(201);

    for (const body of [
      { field: 'invalid', value: 'x' },
      { field: 'source', value: ' ' },
      { field: 'source', value: 'x'.repeat(101) },
      { field: 'fingerprint', value: 'x'.repeat(201) },
      { field: 'severity', value: 'urgent' },
      { field: 'severity', value: 'ERROR' },
      { field: 'severity', value: 'error', source: '' },
      { field: 'severity', value: 'error', source: 'x'.repeat(101) },
      { field: 'severity', value: 1 },
    ]) {
      expect((await post(body)).status).toBe(400);
    }
    expect((await post({ field: 'severity', value: 'critical' })).status).toBe(201);
    expect((await post({ field: 'severity', value: 'success' })).status).toBe(201);
    for (let i = 0; i < 95; i++) {
      await env.DB.prepare(
        'INSERT INTO event_silences (id,field,value,source,created_at) VALUES (?, ?, ?, NULL, ?)'
      ).bind(`filler-${i}`, 'source', `source-${i}`, i).run();
    }
    const list = await call('/api/silences', { headers: adminHeaders });
    expect(((await list.json()) as { rules: unknown[] }).rules).toHaveLength(100);
    expect((await post({ field: 'severity', value: 'warning' })).status).toBe(422);
    expect((await post({ field: 'fingerprint', value: 'build.failed', source: 'CI' })).status).toBe(409);
    expect((await call(`/api/silences/${first.id}`, { method: 'DELETE', headers: adminHeaders })).status).toBe(200);
    expect((await call(`/api/silences/${first.id}`, { method: 'DELETE', headers: adminHeaders })).status).toBe(404);
    expect((await post({ field: 'severity', value: 'warning' })).status).toBe(201);
  });

  it('matches exact source/fingerprint/severity and source scopes, but bypasses questions and ciphertext', async () => {
    const scoped = await rule({ field: 'fingerprint', value: 'disk-full', source: 'monitor' });
    const severity = await rule({ field: 'severity', value: 'critical' });
    const source = await rule({ field: 'source', value: 'CI', source: 'CI' });
    expect(await matchingSilence(env.DB, { source: ' monitor ', fingerprint: ' disk-full ' })).toBe(scoped.id);
    expect(await matchingSilence(env.DB, { source: 'Monitor', fingerprint: 'disk-full' })).toBeNull();
    expect(await matchingSilence(env.DB, { source: 'other', severity: 'critical' })).toBe(severity.id);
    expect(await matchingSilence(env.DB, { source: 'other', severity: 'Critical' })).toBeNull();
    expect(await matchingSilence(env.DB, { source: 'CI' })).toBe(source.id);
    expect(await matchingSilence(env.DB, { source: 'CI', ciphertext: 'encrypted' })).toBeNull();
    expect(await matchingSilence(env.DB, { source: 'CI', choices: ['Yes', 'No'] })).toBeNull();
    expect(await matchingSilence(env.DB, { source: 'CI', choices: [], allowText: true })).toBeNull();
    expect(await matchingSilence(env.DB, { source: 'CI', choices: [] })).toBeNull();
  });

  it('keeps concurrent duplicate submissions to one rule', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () =>
      post({ field: 'fingerprint', value: 'same-event' })));
    expect(results.filter((response) => response.status === 201)).toHaveLength(1);
    expect(results.filter((response) => response.status === 409)).toHaveLength(7);
    const row = await env.DB.prepare('SELECT COUNT(*) AS total FROM event_silences').first<{ total: number }>();
    expect(row?.total).toBe(1);
  });

  it('does not rewrite already stored messages on rule changes', async () => {
    await env.DB.prepare("INSERT INTO messages (id, title, created_at) VALUES ('old-event', 'Past event', ?)")
      .bind(Date.now() - 1000).run();
    const before = await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind('old-event').first();
    const created = await rule({ field: 'source', value: 'CI' });
    const afterCreate = await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind('old-event').first();
    expect(afterCreate).toEqual(before);
    expect(await matchingSilence(env.DB, { source: 'CI' })).toBe(created.id);
    await call(`/api/silences/${created.id}`, { method: 'DELETE', headers: adminHeaders });
    expect(await matchingSilence(env.DB, { source: 'CI' })).toBeNull();
    expect(await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind('old-event').first()).toEqual(before);
    await env.DB.prepare('DELETE FROM messages WHERE id = ?').bind('old-event').run();
  });
});
