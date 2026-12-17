import { env } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildPayload } from "../workers/deliver";
import { normalizeMessage, normalizeRealert } from "../workers/message";
import { runDueRealerts, runDueScheduled } from "../workers/scheduled";
import type { Env } from "../workers/types";
import { sha256Hex } from "../workers/util";
import { MASTER_KEY } from "./fixtures";
import { PUSH_HOST, authHeaders, callWorker, deviceHeaders, jsonCall, resetTables, stubPushFetch, subscribeTestDevice } from "./worker-helpers";

let pushed: string[] = [];
const admin = authHeaders();
const call = (path: string, init: RequestInit = {}) => callWorker(path, init, {}, true);
const json = <T>(path: string, init: RequestInit = {}) => jsonCall<T>(path, init, {}, true);
const subscribe = (name: string) => subscribeTestDevice(`${PUSH_HOST}/${name}`, { name }).then((d) => ({ key: d.deviceKey, secret: d.deviceSecret! }));
const send = async (params: Record<string, unknown>) => {
  const { status, body } = await json<{ messageId: string }>("/api/send", { method: "POST", headers: admin, body: JSON.stringify({ title: "Prod down", body: "api p99 > 5s", ...params }) });
  expect(status).toBe(200);
  return body.messageId;
};
interface RealertRow { message_id: string; payload: string; retry_seconds: number; next_alert_at: number; expire_at: number; }
const realert = (id: string) => env.DB.prepare("SELECT * FROM realerts WHERE message_id = ?").bind(id).first<RealertRow>();
const logStatuses = async (id: string) => (await env.DB.prepare("SELECT status FROM push_logs WHERE message_id = ? ORDER BY id").bind(id).all<{ status: string }>()).results.map((r) => r.status);
const cron = (seconds: number, overrides: Partial<Env> = {}) => runDueRealerts({ ...(env as unknown as Env), ...overrides }, Date.now() + seconds * 1000);

beforeAll(() => stubPushFetch((url) => { pushed.push(url); return new Response(null, { status: 201 }); }));
afterAll(() => vi.unstubAllGlobals());
beforeEach(async () => { pushed = []; await resetTables(["realerts", "devices", "messages", "push_logs", "scheduled"]); });

describe("retry and expire", () => {
  it("normalizes retry/expire, forces archiving, and sets ack flag on payload", () => {
    expect(normalizeRealert("critical", 10, undefined)).toEqual({ retry: 60, expire: 3600 });
    expect(normalizeRealert("critical", "120", "600")).toEqual({ retry: 120, expire: 600 });
    expect(normalizeRealert("critical", 300, 100)).toEqual({ retry: 300, expire: 300 });
    expect(normalizeRealert("critical", 60, 99_999)).toEqual({ retry: 60, expire: 10_800 });
    expect(normalizeRealert("critical", 99_999, undefined)).toEqual({ retry: 10_800, expire: 10_800 });
    for (const [lvl, r] of [["timeSensitive", 120], ["critical", 0], ["critical", "nope"], ["critical", undefined]] as const) {
      expect(normalizeRealert(lvl, r, 600)).toEqual({});
    }
    expect(normalizeMessage({ body: "x", level: "critical", retry: 60, isArchive: false }).isArchive).toBe(true);
    expect(normalizeMessage({ body: "x", level: "critical", isArchive: false }).isArchive).toBe(false);
    expect(buildPayload(normalizeMessage({ body: "x", level: "critical", retry: 60 }), "m1").ack).toBe(true);
    expect(buildPayload(normalizeMessage({ ciphertext: "abc", iv: "def", level: "critical", retry: 60 }), "m1")).toMatchObject({ ciphertext: "abc", ack: true });
    expect(buildPayload(normalizeMessage({ body: "x", level: "critical" }), "m1").ack).toBeUndefined();
  });
});

describe("re-alerts", () => {
  it("re-sends on schedule, logs realert, keeps sender id, and excludes late devices", async () => {
    const phone = await subscribe("phone");
    await subscribe("laptop");
    const id = await send({ level: "critical", retry: 120, expire: 3600 });
    expect(pushed).toHaveLength(2);
    const row = await realert(id);
    expect(row?.retry_seconds).toBe(120);
    expect(JSON.parse(row!.payload).input.notifId).toBe(id);
    expect(await env.DB.prepare("SELECT notif_id FROM messages WHERE id = ?").bind(id).first("notif_id")).toBeNull();
    expect(await cron(60)).toEqual({ sent: 0, skipped: 0 });
    expect(await cron(121)).toEqual({ sent: 1, skipped: 0 });
    expect(await cron(122)).toEqual({ sent: 0, skipped: 0 });
    expect(await logStatuses(id)).toEqual(["sent", "sent", "realert", "realert"]);
    const inbox = await json<{ messages: { id: string }[]; unread: number }>("/api/me/messages", { headers: deviceHeaders(phone.secret) });
    expect(inbox.body.messages.map((m) => m.id)).toEqual([id]);
    expect(inbox.body.unread).toBe(1);
    expect((await json<{ logs: { status: string }[] }>("/api/logs?status=realert", { headers: admin })).body.logs).toHaveLength(2);

    const custom = await send({ level: "critical", retry: 60, id: "prod-down" });
    expect(JSON.parse((await realert(custom))!.payload).input.notifId).toBe("prod-down");
    const late = await subscribe("late");
    await cron(61);
    expect(await logStatuses(custom)).toEqual(["sent", "sent", "realert", "realert"]);
    expect((await json<{ messages: { id: string }[] }>("/api/me/messages", { headers: deviceHeaders(late.secret) })).body.messages.map((m) => m.id)).toEqual([]);
  });

  it("stops on device read, read-all, admin read/read-all, question answer/expiry, delete/replace", async () => {
    const phone = await subscribe("phone");
    await subscribe("laptop");
    const id1 = await send({ level: "critical", retry: 60 });
    expect((await call(`/api/me/messages/${id1}/read`, { method: "POST", headers: deviceHeaders(phone.secret) })).status).toBe(200);
    expect(await realert(id1)).toBeNull();
    pushed = [];
    expect(await cron(61)).toEqual({ sent: 0, skipped: 0 });
    expect(pushed).toHaveLength(0);

    const id2 = await send({ level: "critical", retry: 60 });
    await call("/api/me/messages/read-all", { method: "POST", headers: deviceHeaders(phone.secret) });
    expect(await realert(id2)).toBeNull();

    const one = await send({ level: "critical", retry: 60 });
    const two = await send({ level: "critical", retry: 60 });
    await call(`/api/messages/${one}/read`, { method: "POST", headers: admin });
    expect(await realert(one)).toBeNull();
    expect(await realert(two)).not.toBeNull();
    await call("/api/messages/read-all", { method: "POST", headers: admin });
    expect(await realert(two)).toBeNull();

    const q1 = await send({ level: "critical", retry: 60, toGroup: "default", allowMultiple: true, choices: ["Ack", "Escalate"] });
    expect((await call(`/api/me/messages/${q1}/answer`, { method: "POST", headers: deviceHeaders(phone.secret), body: JSON.stringify({ choice: "Ack" }) })).status).toBe(200);
    expect(await realert(q1)).toBeNull();

    const q2 = await send({ level: "critical", retry: 60, expire: 3600, toGroup: "default", allowMultiple: true, choices: ["Ack"], answerWithin: 120 });
    expect(await cron(61)).toEqual({ sent: 1, skipped: 0 });
    expect(await cron(121)).toEqual({ sent: 0, skipped: 0 });
    expect(await realert(q2)).toBeNull();

    const d1 = await send({ level: "critical", retry: 60, id: "disk" });
    const d2 = await send({ level: "critical", retry: 60, id: "disk" });
    expect(await realert(d1)).toBeNull();
    await call(`/api/messages/${d2}`, { method: "DELETE", headers: admin });
    expect(await realert(d2)).toBeNull();
  });

  it("skips closed/unreachable devices, honors expire/ttl, limits, claims once, and handles scheduled/encrypted/ntfy/Bark", async () => {
    const phone = await subscribe("phone");
    const other = await subscribe("other");
    const targeted = await send({ level: "critical", retry: 60, deviceKeys: [phone.key] });
    expect((await call(`/api/me/messages/${targeted}/read`, { method: "POST", headers: deviceHeaders(other.secret) })).status).toBe(404);
    expect(await realert(targeted)).not.toBeNull();
    await env.DB.prepare("UPDATE messages SET closed_at = ? WHERE id = ?").bind(Date.now(), targeted).run();
    pushed = [];
    expect(await cron(61)).toEqual({ sent: 0, skipped: 1 });
    expect(pushed).toHaveLength(0);
    await env.DB.prepare("DELETE FROM realerts WHERE message_id = ?").bind(targeted).run();

    const lateDue = await send({ level: "critical", retry: 60, expire: 60 });
    expect(await cron(100)).toEqual({ sent: 1, skipped: 0 });
    expect(await cron(200)).toEqual({ sent: 0, skipped: 0 });
    expect(await realert(lateDue)).toBeNull();

    const exp = await send({ level: "critical", retry: 60, expire: 120 });
    expect(await cron(61)).toEqual({ sent: 1, skipped: 0 });
    expect(await cron(121)).toEqual({ sent: 0, skipped: 0 });
    expect(await realert(exp)).toBeNull();
    expect(await logStatuses(exp)).toEqual(["sent", "sent", "realert", "realert"]);

    const before = Date.now();
    const ttlMsg = await send({ level: "critical", retry: 60, expire: 3600, ttl: 300 });
    const ttlRow = await realert(ttlMsg);
    expect(ttlRow!.expire_at).toBeLessThanOrEqual(Date.now() + 300_000);
    expect(ttlRow!.expire_at).toBeGreaterThanOrEqual(before + 300_000);
    await call(`/api/messages/${ttlMsg}`, { method: "DELETE", headers: admin });

    await send({ level: "timeSensitive", retry: 60 });
    await send({ level: "critical" });
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM realerts").first("n")).toBe(0);

    const limited = await send({ level: "critical", retry: 60 });
    const keys: string[] = [];
    const SEND_LIMITER = { limit: async ({ key }: { key: string }) => { keys.push(key); return { success: false }; } } as RateLimit;
    pushed = [];
    expect(await cron(61, { SEND_LIMITER })).toEqual({ sent: 0, skipped: 1 });
    expect(keys).toEqual([`send:${await sha256Hex(MASTER_KEY)}`]);
    expect((await realert(limited))?.next_alert_at).toBeGreaterThan(Date.now() + 61_000);
    pushed = [];
    await Promise.all([cron(130), cron(130)]);
    expect(pushed).toHaveLength(2);
    await call(`/api/messages/${limited}`, { method: "DELETE", headers: admin });

    const scheduledAt = Date.now() + 600_000;
    expect((await json("/api/schedule", { method: "POST", headers: admin, body: JSON.stringify({ body: "x", level: "critical", retry: 120, scheduledAt }) })).status).toBe(200);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM realerts").first("n")).toBe(0);
    await runDueScheduled(env as unknown as Env, scheduledAt);
    expect((await env.DB.prepare("SELECT * FROM realerts").first<RealertRow>())!.next_alert_at).toBeGreaterThanOrEqual(Date.now() + 119_000);

    const enc = await send({ title: undefined, body: undefined, ciphertext: "Y2lwaGVy", iv: "aXY=", level: "critical", retry: 60 });
    await cron(61);
    expect(await logStatuses(enc)).toEqual(["sent", "sent", "realert", "realert"]);

    expect((await call(`/${phone.key}?retry=90`, { method: "POST", headers: { Priority: "5", Title: "Disk full" }, body: "db-1 at 99%" })).status).toBe(200);
    expect((await call(`/${phone.key}/Disk%20full?level=critical&retry=60&expire=600`)).status).toBe(200);
    const rows = (await env.DB.prepare("SELECT * FROM realerts ORDER BY retry_seconds").all<RealertRow>()).results;
    const barkRow = rows.find((r) => r.retry_seconds === 60 && r.expire_at - r.next_alert_at === 540_000);
    const ntfyRow = rows.find((r) => r.retry_seconds === 90);
    expect(barkRow).toBeDefined();
    expect(JSON.parse(ntfyRow!.payload).input.rateKey).toBe(`device:${phone.key}`);
  });
});
