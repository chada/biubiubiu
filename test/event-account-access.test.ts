import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { ORIGIN, bootstrap, call, member, post, resetAccounts } from './account-helpers';
import { FIXTURES, MASTER_KEY } from './fixtures';

beforeEach(async () => {
  await resetAccounts();
  await env.DB.prepare('DELETE FROM event_silences').run();
});

describe('silenced event account access', () => {
  it('keeps owner gates on lists, occurrences, details and actions, including after transfer', async () => {
    const admin = await bootstrap();
    const alice = await member(admin, 'alice-events@example.com');
    const bob = await member(admin, 'bob-events@example.com');
    const subscription = await post('/api/subscribe', {
      endpoint: 'https://push.example.com/account-events',
      keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth },
    }, alice);
    expect(subscription.status).toBe(200);
    const device = await subscription.json() as { deviceSecret: string };
    const tokenResponse = await post('/api/account/tokens', { name: 'event acceptance' }, alice);
    expect(tokenResponse.status).toBe(200);
    const { token } = await tokenResponse.json() as { token: string };
    expect((await post('/api/silences', { field: 'source', value: 'private-ci' }, admin)).status).toBe(201);
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const response = await call('/api/send', {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Private build', source: 'private-ci', fingerprint: 'build', body: 'Failed' }),
      });
      expect(response.status).toBe(200);
      const delivery = await response.json() as { messageId: string; skipped: number };
      expect(delivery.skipped).toBe(1);
      ids.push(delivery.messageId);
    }
    const asDevice = (path: string, cookie: string, method = 'GET') => call(path, {
      method, headers: { Authorization: `Device ${device.deviceSecret}`, Origin: ORIGIN, Cookie: cookie },
    });
    const list = `/api/me/messages?grouped=true`;
    expect((await asDevice(list, '')).status).toBe(401);
    expect((await asDevice(list, bob)).status).toBe(403);
    for (const path of [`/api/me/messages?occurrencesOf=${ids[0]}`, `/api/me/messages/${ids[0]}`]) {
      expect((await asDevice(path, bob)).status).toBe(403);
    }
    expect((await asDevice(`/api/me/messages/${ids[0]}/read`, bob, 'POST')).status).toBe(403);
    expect((await asDevice(`/api/me/messages/${ids[0]}`, bob, 'DELETE')).status).toBe(403);
    const own = await (await asDevice(list, alice)).json() as { messages: { aggregation: { count: number } }[] };
    expect(own.messages).toHaveLength(1);
    expect(own.messages[0].aggregation.count).toBe(2);
    expect((await call('/api/messages', { headers: { Authorization: `Bearer ${token}` } })).status).toBe(403);

    const confirmed = await (await asDevice('/api/me', bob)).json() as {
      device: { id: string; claimVersion: number; account: { userId: string } };
    };
    const transfer = await call('/api/account/devices/claim', {
      method: 'POST', headers: { Authorization: `Device ${device.deviceSecret}`, Origin: ORIGIN,
        Cookie: bob, 'Content-Type': 'application/json' },
      body: JSON.stringify({ transfer: true, expectedAccountId: confirmed.device.account.userId,
        expectedDeviceId: confirmed.device.id, expectedClaimVersion: confirmed.device.claimVersion }),
    });
    expect(transfer.status).toBe(200);
    expect((await asDevice(list, alice)).status).toBe(403);
    expect((await asDevice(`/api/me/messages/${ids[0]}`, alice)).status).toBe(403);
    // Explicit device transfers keep device history, as before; only its current owner can read it.
    expect((await asDevice(list, bob)).status).toBe(200);
    expect((await call('/api/messages', { headers: { Authorization: `Bearer ${MASTER_KEY}` } })).status).toBe(200);
  });
});
