import { applyD1Migrations, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("claim version migration", () => {
  it("preserves old approval encodings and invalidates only security-relevant snapshots", async () => {
    const db = env.MIGRATION_DB;
    await applyD1Migrations(db, env.TEST_MIGRATIONS.filter(m => m.name < "0017"));
    for (const disabled of [0, 1, 2]) {
      await db.prepare(`INSERT INTO devices (id, device_key, endpoint, p256dh, auth, disabled, created_at, updated_at)
        VALUES (?, ?, ?, 'key', 'auth', ?, 1, 1)`).bind(`d${disabled}`, `k${disabled}`, `e${disabled}`, disabled).run();
    }
    await applyD1Migrations(db, env.TEST_MIGRATIONS);
    expect((await db.prepare("SELECT disabled, claim_version FROM devices ORDER BY disabled").all()).results).toEqual([
      { disabled: 0, claim_version: 0 }, { disabled: 1, claim_version: 0 }, { disabled: 2, claim_version: 0 },
    ]);
    await db.prepare("UPDATE devices SET name = 'new', updated_at = 2, last_seen_at = 2 WHERE id = 'd0'").run();
    expect(await db.prepare("SELECT claim_version FROM devices WHERE id = 'd0'").first("claim_version")).toBe(0);
    await db.prepare("UPDATE devices SET disabled = 2 WHERE id = 'd0'").run();
    await db.prepare("UPDATE devices SET disabled = 0 WHERE id = 'd0'").run();
    expect(await db.prepare("SELECT claim_version FROM devices WHERE id = 'd0'").first("claim_version")).toBe(2);
    await db.prepare("UPDATE devices SET secret_hash = 'rotated' WHERE id = 'd0'").run();
    expect(await db.prepare("SELECT claim_version FROM devices WHERE id = 'd0'").first("claim_version")).toBe(3);
    await db.prepare("UPDATE devices SET secret_hash = 'rotated' WHERE id = 'd0'").run();
    expect(await db.prepare("SELECT claim_version FROM devices WHERE id = 'd0'").first("claim_version")).toBe(3);
  });
});
