import { applyD1Migrations, env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { answerQuestion } from '../workers/store';

describe('0018 upgrade without historical resend', () => {
  it('preserves old data and 0017 triggers; does not guess old subscription ownership', async () => {
    const db = env.MIGRATION_DB;
    await applyD1Migrations(db, env.TEST_MIGRATIONS.filter(m => m.name < '0018'));
    await db.exec(`INSERT INTO devices (id, device_key, endpoint, p256dh, auth, created_at, updated_at)
      VALUES ('old', 'old-key', 'old-endpoint', 'key', 'auth', 1, 1);
      INSERT INTO messages (id, title, choices, created_at, closed_at, answer)
      VALUES ('closed', 'old closed', '["yes"]', 1, 2, 'yes'), ('open', 'old open', '["yes"]', 1, NULL, NULL);
      INSERT INTO push_logs (message_id, device_id, status, created_at) VALUES ('open', 'old', 'sent', 1);`.replace(/\n/g, ' '));
    await applyD1Migrations(db, env.TEST_MIGRATIONS);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM question_closures').first('n')).toBe(0);
    expect((await db.prepare('SELECT title, answer FROM messages ORDER BY id').all()).results).toEqual([
      { title: 'old closed', answer: 'yes' }, { title: 'old open', answer: null },
    ]);
    const version = await db.prepare('SELECT notification_version FROM devices').first('notification_version');
    expect(version).toMatch(/^[a-f0-9]{32}$/);
    const identity = await db.prepare('SELECT notification_identity FROM devices').first('notification_identity');
    expect(identity).toMatch(/^[a-f0-9]{32}$/);
    expect(await db.prepare('SELECT device_version FROM push_logs').first('device_version')).toBeNull();
    expect(await db.prepare('SELECT device_identity FROM push_logs').first('device_identity')).toBeNull();
    await answerQuestion(db, 'open', 'yes', 'Phone');
    expect((await db.prepare('SELECT device_id, state, reason FROM question_closures').all()).results).toEqual([
      { device_id: '', state: 'canceled', reason: 'no_recipients' },
    ]);
    await db.exec("UPDATE devices SET name = 'renamed', last_seen_at = 99;");
    expect(await db.prepare('SELECT notification_version FROM devices').first('notification_version')).toBe(version);
    expect(await db.prepare('SELECT notification_identity FROM devices').first('notification_identity')).toBe(identity);
    await db.exec('UPDATE devices SET disabled = 2; UPDATE devices SET disabled = 0;');
    expect(await db.prepare('SELECT notification_version FROM devices').first('notification_version')).not.toBe(version);
    expect(await db.prepare('SELECT notification_identity FROM devices').first('notification_identity')).not.toBe(identity);
    expect(await db.prepare('SELECT claim_version FROM devices').first('claim_version')).toBe(2);
    for (const column of ['endpoint', 'p256dh', 'auth', 'secret_hash']) {
      const before = await db.prepare('SELECT notification_version FROM devices').first('notification_version');
      const beforeIdentity = await db.prepare('SELECT notification_identity FROM devices').first('notification_identity');
      await db.prepare(`UPDATE devices SET ${column} = ?`).bind(`new-${column}`).run();
      expect(await db.prepare('SELECT notification_version FROM devices').first('notification_version')).not.toBe(before);
      const afterIdentity = await db.prepare('SELECT notification_identity FROM devices').first('notification_identity');
      if (column === 'secret_hash') expect(afterIdentity).not.toBe(beforeIdentity);
      else expect(afterIdentity).toBe(beforeIdentity);
    }
    expect(await db.prepare('SELECT claim_version FROM devices').first('claim_version')).toBe(3);
  });
});
