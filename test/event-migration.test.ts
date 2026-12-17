import { applyD1Migrations, env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { listDeviceEventMessages, listEventMessages } from '../workers/event-store';

describe('event metadata migration', () => {
  it('upgrades populated older databases without changing message or device read state', async () => {
    const db = env.MIGRATION_DB;
    await applyD1Migrations(db, env.TEST_MIGRATIONS.filter((migration) => migration.name < '0016'));
    await db.prepare(`INSERT INTO messages (id, title, body, created_at, choices, answer)
      VALUES ('old-message', 'Old notification', 'Keep this history', 10, NULL, NULL),
             ('old-question', 'Old question', 'Continue?', 20, '["Yes","No"]', 'No')`).run();
    await db.prepare(`INSERT INTO push_logs (message_id, device_id, status, created_at, read_at)
      VALUES ('old-message', 'old-device', 'sent', 10, 12),
             ('old-question', 'old-device', 'sent', 20, NULL)`).run();
    const scheduledPayload = '{"input":{"title":"Later","body":"Old format","isArchive":true},"target":{}}';
    await db.prepare('INSERT INTO scheduled (id,payload,scheduled_at,created_at) VALUES (?,?,?,?)')
      .bind('old-schedule', scheduledPayload, 30, 10).run();

    await applyD1Migrations(db, env.TEST_MIGRATIONS);
    const list = await listEventMessages(db);
    expect(list.messages).toHaveLength(2);
    expect(list.messages[0]).toMatchObject({ id: 'old-question', answer: 'No', source: null, severity: null,
      fingerprint: null, data: null, event_owner: '', silenced: 0 });
    const device = await listDeviceEventMessages(db, 'old-device');
    expect(device.unread).toBe(0);
    expect(device.messages).toEqual([]);
    expect(await db.prepare("SELECT read_at FROM push_logs WHERE message_id = 'old-message'").first('read_at')).toBe(12);
    const scheduled = await db.prepare('SELECT payload FROM scheduled WHERE id = ?').bind('old-schedule')
      .first<{ payload: string }>();
    expect(scheduled?.payload).toBe(scheduledPayload);
    expect((await db.prepare('SELECT * FROM event_silences').all()).results).toEqual([]);
  });
});
