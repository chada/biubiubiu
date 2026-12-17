import { applyD1Migrations, env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticateBearer, createSessionValue, newApiToken, verifySessionValue } from "../workers/auth";
import { getDeviceInboxSummary, listEventMessages } from "../workers/event-store";
import { deleteMessage, insertApiToken, insertMessage, insertMessageStatement } from "../workers/store";
import type { Env, MessageRow } from "../workers/types";
import { sha256Hex } from "../workers/util";
import { getVapidKeys } from "../workers/vapid";
import { FIXTURES, MASTER_KEY } from "./fixtures";
import { callWorker, PUSH_HOST, resetTables, stubPushFetch, subscribeTestDevice } from "./worker-helpers";

function makeMessage(overrides: Partial<MessageRow> & { id: string }): MessageRow {
  return {
    notif_id: null,
    title: "Routine notification",
    subtitle: "",
    body: "Standard payload body for benchmark verification.",
    body_type: "text",
    url: null,
    group_name: "default",
    icon: null,
    image: null,
    level: "active",
    badge: null,
    copy_text: null,
    action: null,
    is_archive: 1,
    encrypted: 0,
    ciphertext: null,
    iv: null,
    ttl_seconds: 86400,
    created_at: Date.now(),
    expires_at: null,
    read: 0,
    choices: null,
    answer: null,
    answered_at: null,
    answered_by: null,
    deadline_at: null,
    closed_at: null,
    asked_by: null,
    allow_text: 0,
    passkey_choices: null,
    passkey_text: 0,
    answer_verified: 0,
    source: "ci",
    severity: "info",
    fingerprint: null,
    data: null,
    event_owner: "",
    silenced: 0,
    ...overrides,
  };
}

function trackDb(db: D1Database) {
  const queries: string[] = [];
  let batches = 0;

  const proxy = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (sql: string) => {
          const stmt = target.prepare(sql);
          return new Proxy(stmt, {
            get(sTarget, sProp) {
              if (sProp === "bind") {
                return (...values: unknown[]) => {
                  const bound = sTarget.bind(...values);
                  return new Proxy(bound, {
                    get(bTarget, bProp) {
                      if (bProp === "first" || bProp === "all" || bProp === "run" || bProp === "raw") {
                        return (...args: unknown[]) => {
                          queries.push(sql);
                          return (bTarget[bProp] as (...a: unknown[]) => unknown)(...args);
                        };
                      }
                      const val = Reflect.get(bTarget, bProp, bTarget);
                      return typeof val === "function" ? val.bind(bTarget) : val;
                    },
                  });
                };
              }
              if (sProp === "first" || sProp === "all" || sProp === "run" || sProp === "raw") {
                return (...args: unknown[]) => {
                  queries.push(sql);
                  return (sTarget[sProp] as (...a: unknown[]) => unknown)(...args);
                };
              }
              const val = Reflect.get(sTarget, sProp, sTarget);
              return typeof val === "function" ? val.bind(sTarget) : val;
            },
          });
        };
      }
      if (prop === "batch") {
        return <T = unknown>(stmts: D1PreparedStatement[]) => {
          batches += 1;
          return target.batch<T>(stmts);
        };
      }
      const val = Reflect.get(target, prop, receiver);
      return typeof val === "function" ? val.bind(target) : val;
    },
  });

  return {
    db: proxy as D1Database,
    queries,
    get batches() {
      return batches;
    },
    reset() {
      queries.length = 0;
      batches = 0;
    },
  };
}

describe("performance optimizations & FTS5 migration", () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetTables(["push_logs", "messages", "devices", "api_tokens", "users", "settings"]);
  });

  it("0019 backfills ASCII + CJK + data rows, keeps FTS triggers in sync, and preserves deleteMessage counts", async () => {
    const db = env.MIGRATION_DB;
    await applyD1Migrations(db, env.TEST_MIGRATIONS.filter((m) => m.name < "0019"));

    await db.prepare(`INSERT INTO messages(id,title,body,subtitle,data,created_at) VALUES
      ('pre-ascii','Deploy API gateway','Healthy canary','','{"sha":"deadbeef"}',?),
      ('pre-cjk','生产环境部署完成','无报错','网关切流',NULL,?)`).bind(Date.now(), Date.now()+1).run();

    await applyD1Migrations(db, env.TEST_MIGRATIONS);

    const ascii = await listEventMessages(db, { q: "deadbeef", facets: false });
    expect(ascii.messages.map((m) => m.id)).toEqual(["pre-ascii"]);

    const cjk = await listEventMessages(db, { q: "部署完成", facets: false });
    expect(cjk.messages.map((m) => m.id)).toEqual(["pre-cjk"]);

    // Live INSERT -> UPDATE -> DELETE trigger parity + RETURNING id exactness.
    await insertMessage(db, makeMessage({ id: "live-1", title: "Initial title", body: "live body", created_at: Date.now() + 2 }));
    expect((await listEventMessages(db, { q: "Initial title", facets: false })).messages.map((m) => m.id)).toEqual(["live-1"]);

    await db.prepare("UPDATE messages SET title = ? WHERE id = ?").bind("Rotated credential notice", "live-1").run();
    expect((await listEventMessages(db, { q: "Initial title", facets: false })).messages).toHaveLength(0);
    expect((await listEventMessages(db, { q: "Rotated credential", facets: false })).messages.map((m) => m.id)).toEqual(["live-1"]);

    expect(await deleteMessage(db, "live-1")).toBe(1);
    expect(await deleteMessage(db, "live-1")).toBe(0);
    expect((await listEventMessages(db, { q: "Rotated credential", facets: false })).messages).toHaveLength(0);
  });

  it("matches full LIKE search results on 2,000 rows while measuring FTS5 trigram vs unindexed LIKE", async () => {
    const baseTime = 1_700_000_000_000;
    const rows: MessageRow[] = [];
    for (let i = 0; i < 2000; i++) {
      const isNeedle = i === 1950 || i === 420;
      const isCjk = i === 1888;
      rows.push(
        makeMessage({
          id: `bench-${String(i).padStart(4, "0")}`,
          title: isCjk ? "生产环境部署完成通知" : `Worker build #${i} completed`,
          body: isNeedle ? `Diagnostic marker needle-1950 on shard ${i}` : `Routine output chunk ${i} status nominal across cluster nodes.`,
          data: isNeedle ? '{"tag":"needle-1950"}' : '{"tag":"routine"}',
          created_at: baseTime + i,
        })
      );
    }

    for (let offset = 0; offset < rows.length; offset += 100) {
      await env.DB.batch(rows.slice(offset, offset + 100).map((r) => insertMessageStatement(env.DB, r)));
    }

    const likeFallback = async (term: string) => {
      const p = `%${term}%`;
      const res = await env.DB.prepare(
        `SELECT id FROM messages WHERE is_archive = 1 AND (expires_at IS NULL OR expires_at > ?)
         AND (title LIKE ? OR subtitle LIKE ? OR body LIKE ? OR source LIKE ? OR fingerprint LIKE ? OR data LIKE ?)
         ORDER BY created_at DESC, id DESC LIMIT 50`
      ).bind(Date.now(), p, p, p, p, p, p).all<{ id: string }>();
      return res.results.map((r) => r.id);
    };

    const runTimed = async <T>(fn: () => Promise<T>) => {
      const t0 = performance.now();
      const result = await fn();
      return { ms: performance.now() - t0, result };
    };

    const asciiFts = await runTimed(() => listEventMessages(env.DB, { q: "needle-1950", facets: false }));
    const asciiLike = await runTimed(() => likeFallback("needle-1950"));
    expect(asciiFts.result.messages.map((m) => m.id)).toEqual(asciiLike.result);
    expect(asciiFts.result.messages.map((m) => m.id)).toEqual(["bench-1950", "bench-0420"]);

    const cjkFts = await runTimed(() => listEventMessages(env.DB, { q: "部署完成", facets: false }));
    const cjkLike = await runTimed(() => likeFallback("部署完成"));
    expect(cjkFts.result.messages.map((m) => m.id)).toEqual(cjkLike.result);
    expect(cjkFts.result.messages.map((m) => m.id)).toEqual(["bench-1888"]);

    console.info(
      `[perf-benchmark] 2000 rows ASCII: FTS5=${asciiFts.ms.toFixed(2)}ms vs LIKE=${asciiLike.ms.toFixed(2)}ms; ` +
        `CJK: FTS5=${cjkFts.ms.toFixed(2)}ms vs LIKE=${cjkLike.ms.toFixed(2)}ms`
    );
  });

  it("batches list/summary queries, avoids extra device/user lookups, and hits isolate caches", async () => {
    stubPushFetch();
    const { deviceKey } = await subscribeTestDevice(`${PUSH_HOST}/perf-dev-1`, { name: "PerfPhone" });
    await env.DB.prepare("INSERT INTO users (id, name, email) VALUES (?, ?, ?)").bind("u-1", "Ada", "ada@example.com").run();

    const token = newApiToken();
    await insertApiToken(env.DB, {
      id: "tok-1",
      name: "personal",
      token_hash: await sha256Hex(token),
      scopes: '["send"]',
      created_at: Date.now(),
      last_used_at: Date.now(),
      revoked_at: null,
      owner_id: "u-1",
    });

    const tracker = trackDb(env.DB);
    const envWithTrackedDb = { ...(env as unknown as Env), DB: tracker.db };

    // 1. listEventMessages with facets batches main query + 2 facet queries into 1 db.batch()
    tracker.reset();
    await listEventMessages(tracker.db, { grouped: true, facets: true });
    expect(tracker.batches).toBe(1);
    expect(tracker.queries).toHaveLength(0);

    // 2. getDeviceInboxSummary batches groups + unread into 1 db.batch()
    tracker.reset();
    await getDeviceInboxSummary(tracker.db, "dev-missing");
    expect(tracker.batches).toBe(1);
    expect(tracker.queries).toHaveLength(0);

    // 3. authenticateBearer with fresh personal token runs 1 joined SELECT query (no separate users lookup)
    tracker.reset();
    const principal = await authenticateBearer(token, envWithTrackedDb);
    expect(principal).toMatchObject({ kind: "token", ownerScope: "u-1", scopes: ["send"] });
    expect(tracker.queries).toHaveLength(1);
    expect(tracker.queries[0]).toContain("LEFT JOIN users");

    // 4. Bark single-device push uses resolvedDevices fast path (one resolution and one pre-send version check)
    tracker.reset();
    const res = await callWorker(`/${deviceKey}/Hello%20world`, { method: "GET" }, { DB: tracker.db }, true);
    expect(res.status).toBe(200);
    const deviceSelects = tracker.queries.filter((q) => /FROM\s+devices\b/i.test(q));
    expect(deviceSelects).toHaveLength(2);
    expect(deviceSelects[1]).toContain("notification_version");

    // 5. Isolate caches for VAPID keys, master key, and session HMAC key
    const k1 = await getVapidKeys({ DB: env.DB, VAPID_PRIVATE_KEY: FIXTURES.vapidPrivateKey, VAPID_PUBLIC_KEY: FIXTURES.vapidPublicKey });
    const k2 = await getVapidKeys({ DB: env.DB, VAPID_PRIVATE_KEY: FIXTURES.vapidPrivateKey, VAPID_PUBLIC_KEY: FIXTURES.vapidPublicKey });
    expect(k2).toBe(k1);

    const altPair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const altPriv = JSON.stringify(await crypto.subtle.exportKey("jwk", altPair.privateKey));
    const k3 = await getVapidKeys({ DB: env.DB, VAPID_PRIVATE_KEY: altPriv, VAPID_PUBLIC_KEY: "" });
    expect(k3).not.toBe(k1);
    expect(k3.publicKey).not.toBe(k1.publicKey);

    expect((await authenticateBearer(MASTER_KEY, env as unknown as Env))?.kind).toBe("master");
    expect(await authenticateBearer(MASTER_KEY, { ...(env as unknown as Env), MASTER_KEY: "rotated-master-key" })).toBeNull();

    const sessionVal = await createSessionValue(MASTER_KEY);
    expect(await verifySessionValue(sessionVal, MASTER_KEY)).toBe(true);
    expect(await verifySessionValue(sessionVal, "rotated-master-key")).toBe(false);
  });
});
