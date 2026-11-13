import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../workers/app";
import { buildPayload } from "../workers/deliver";
import { normalizeMessage, normalizeRealert } from "../workers/message";
import { runDueRealerts, runDueScheduled } from "../workers/scheduled";
import type { Env } from "../workers/types";
import { sha256Hex } from "../workers/util";
import { FIXTURES, MASTER_KEY } from "./fixtures";
import { resetGroups } from "./group-helpers";

const ORIGIN = "https://pwa.test";
const PUSH_HOST = "https://push.example.com";
const realFetch = globalThis.fetch;
/** Push service endpoints hit, in order. */
let pushed: string[] = [];

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const ctx = createExecutionContext();
  const request = new Request(`${ORIGIN}${path}`, init);
  const res = await worker.fetch(request as unknown as Parameters<typeof worker.fetch>[0], env as unknown as Env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function jsonCall<T>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  const res = await call(path, init);
  return { status: res.status, body: (await res.json().catch(() => ({}))) as T };
}

const admin = { Authorization: `Bearer ${MASTER_KEY}`, "Content-Type": "application/json" };
const device = (secret: string) => ({ Authorization: `Device ${secret}`, "Content-Type": "application/json" });

/** Subscribes an approved device; returns its key and secret. */
async function subscribe(name: string): Promise<{ key: string; secret: string }> {
  const { status, body } = await jsonCall<{ deviceKey: string; deviceSecret: string }>("/api/subscribe", {
    method: "POST",
    headers: admin,
    body: JSON.stringify({ endpoint: `${PUSH_HOST}/${name}`, name, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }),
  });
  expect(status).toBe(200);
  return { key: body.deviceKey, secret: body.deviceSecret };
}

async function send(params: Record<string, unknown>): Promise<string> {
  const { status, body } = await jsonCall<{ messageId: string }>("/api/send", {
    method: "POST",
    headers: admin,
    body: JSON.stringify({ title: "Prod down", body: "api p99 > 5s", ...params }),
  });
  expect(status).toBe(200);
  return body.messageId;
}

interface RealertRow {
  message_id: string;
  payload: string;
  retry_seconds: number;
  next_alert_at: number;
  expire_at: number;
}

function realert(id: string): Promise<RealertRow | null> {
  return env.DB.prepare("SELECT * FROM realerts WHERE message_id = ?").bind(id).first<RealertRow>();
}

async function logStatuses(id: string): Promise<string[]> {
  const { results } = await env.DB.prepare("SELECT status FROM push_logs WHERE message_id = ? ORDER BY id")
    .bind(id)
    .all<{ status: string }>();
  return results.map((r) => r.status);
}

/** Runs the re-alert cron `seconds` from now. */
function cron(seconds: number, overrides: Partial<Env> = {}) {
  return runDueRealerts({ ...(env as unknown as Env), ...overrides }, Date.now() + seconds * 1000);
}

beforeAll(() => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(PUSH_HOST)) {
      pushed.push(url);
      return new Response(null, { status: 201 });
    }
    return realFetch(input as RequestInfo, init);
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  for (const table of ["realerts", "devices", "messages", "push_logs", "scheduled"]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
  await resetGroups();
  pushed = [];
});

describe("retry and expire", () => {
  it("clamps retry to a minute and expire to retry .. 3 hours, default 1 hour", () => {
    expect(normalizeRealert("critical", 10, undefined)).toEqual({ retry: 60, expire: 3600 });
    expect(normalizeRealert("critical", "120", "600")).toEqual({ retry: 120, expire: 600 });
    expect(normalizeRealert("critical", 300, 100)).toEqual({ retry: 300, expire: 300 });
    expect(normalizeRealert("critical", 60, 99_999)).toEqual({ retry: 60, expire: 10_800 });
    expect(normalizeRealert("critical", 99_999, undefined)).toEqual({ retry: 10_800, expire: 10_800 });
  });

  it("applies only to critical messages with a positive retry", () => {
    expect(normalizeRealert("timeSensitive", 120, 600)).toEqual({});
    expect(normalizeRealert("critical", 0, 600)).toEqual({});
    expect(normalizeRealert("critical", "nope", 600)).toEqual({});
    expect(normalizeRealert("critical", undefined, 600)).toEqual({});
  });

  it("archives a re-alerting message so it can be acknowledged", () => {
    const input = normalizeMessage({ body: "x", level: "critical", retry: 60, isArchive: false });
    expect(input.isArchive).toBe(true);
    expect(normalizeMessage({ body: "x", level: "critical", isArchive: false }).isArchive).toBe(false);
  });

  it("flags the payload so a tap acknowledges it, encrypted or not", () => {
    const input = normalizeMessage({ body: "x", level: "critical", retry: 60 });
    expect(buildPayload(input, "m1").ack).toBe(true);
    const encrypted = normalizeMessage({ ciphertext: "abc", iv: "def", level: "critical", retry: 60 });
    expect(buildPayload(encrypted, "m1")).toMatchObject({ ciphertext: "abc", ack: true });
    expect(buildPayload(normalizeMessage({ body: "x", level: "critical" }), "m1").ack).toBeUndefined();
  });
});

describe("re-alerts", () => {
  it("re-sends on schedule to every device, logged as realert without a second inbox entry", async () => {
    const phone = await subscribe("phone");
    await subscribe("laptop");
    const id = await send({ level: "critical", retry: 120, expire: 3600 });
    expect(pushed).toHaveLength(2);
    const row = await realert(id);
    expect(row?.retry_seconds).toBe(120);
    // No id was given: the re-alert replaces its notification by the message id.
    expect(JSON.parse(row!.payload).input.notifId).toBe(id);
    const message = await env.DB.prepare("SELECT notif_id FROM messages WHERE id = ?").bind(id).first();
    expect(message?.notif_id).toBeNull();

    expect(await cron(60)).toEqual({ sent: 0, skipped: 0 });
    expect(await cron(121)).toEqual({ sent: 1, skipped: 0 });
    expect(pushed).toHaveLength(4);
    // Not due again until another retry has passed.
    expect(await cron(122)).toEqual({ sent: 0, skipped: 0 });
    expect(await logStatuses(id)).toEqual(["sent", "sent", "realert", "realert"]);

    const inbox = await jsonCall<{ messages: { id: string }[]; unread: number }>("/api/me/messages", {
      headers: device(phone.secret),
    });
    expect(inbox.body.messages.map((m) => m.id)).toEqual([id]);
    expect(inbox.body.unread).toBe(1);

    const logs = await jsonCall<{ logs: { status: string }[] }>("/api/logs?status=realert", { headers: admin });
    expect(logs.status).toBe(200);
    expect(logs.body.logs).toHaveLength(2);
  });

  it("keeps the sender's id so the re-alert replaces the same notification", async () => {
    await subscribe("phone");
    const id = await send({ level: "critical", retry: 60, id: "prod-down" });
    expect(JSON.parse((await realert(id))!.payload).input.notifId).toBe("prod-down");
  });

  it("delivers to a device that missed the first push into its inbox", async () => {
    await subscribe("phone");
    const id = await send({ level: "critical", retry: 60 });
    const late = await subscribe("late");
    await cron(61);
    expect(await logStatuses(id)).toEqual(["sent", "realert", "sent"]);
    const inbox = await jsonCall<{ messages: { id: string }[] }>("/api/me/messages", { headers: device(late.secret) });
    expect(inbox.body.messages.map((m) => m.id)).toEqual([id]);
  });

  it("stops for every device once one opens the message", async () => {
    const phone = await subscribe("phone");
    await subscribe("laptop");
    const id = await send({ level: "critical", retry: 60 });
    const read = await call(`/api/me/messages/${id}/read`, { method: "POST", headers: device(phone.secret) });
    expect(read.status).toBe(200);
    expect(await realert(id)).toBeNull();
    pushed = [];
    expect(await cron(61)).toEqual({ sent: 0, skipped: 0 });
    expect(pushed).toHaveLength(0);
  });

  it("stops when the device marks everything read", async () => {
    const phone = await subscribe("phone");
    const id = await send({ level: "critical", retry: 60 });
    await call("/api/me/messages/read-all", { method: "POST", headers: device(phone.secret) });
    expect(await realert(id)).toBeNull();
  });

  it("stops when it is marked read in the admin message center", async () => {
    await subscribe("phone");
    const one = await send({ level: "critical", retry: 60 });
    const two = await send({ level: "critical", retry: 60 });
    await call(`/api/messages/${one}/read`, { method: "POST", headers: admin });
    expect(await realert(one)).toBeNull();
    expect(await realert(two)).not.toBeNull();
    await call("/api/messages/read-all", { method: "POST", headers: admin });
    expect(await realert(two)).toBeNull();
  });

  it("stops when a re-alerting question is answered", async () => {
    const phone = await subscribe("phone");
    const id = await send({ level: "critical", retry: 60, choices: ["Ack", "Escalate"] });
    const res = await call(`/api/me/messages/${id}/answer`, {
      method: "POST",
      headers: device(phone.secret),
      body: JSON.stringify({ choice: "Ack" }),
    });
    expect(res.status).toBe(200);
    expect(await realert(id)).toBeNull();
  });

  it("stops when a re-alerting question expires unanswered", async () => {
    await subscribe("phone");
    const id = await send({ level: "critical", retry: 60, expire: 3600, choices: ["Ack"], answerWithin: 120 });
    expect(await cron(61)).toEqual({ sent: 1, skipped: 0 });
    // Past the deadline, before or after closeExpiredQuestions has run.
    expect(await cron(121)).toEqual({ sent: 0, skipped: 0 });
    expect(await realert(id)).toBeNull();
  });

  it("counts a re-alert for an already closed message as skipped, not sent", async () => {
    await subscribe("phone");
    const id = await send({ level: "critical", retry: 60 });
    pushed = [];
    await env.DB.prepare("UPDATE messages SET closed_at = ? WHERE id = ?").bind(Date.now(), id).run();
    expect(await cron(61)).toEqual({ sent: 0, skipped: 1 });
    expect(pushed).toHaveLength(0);
  });

  it("is not acknowledged by a device the message never reached", async () => {
    const phone = await subscribe("phone");
    const other = await subscribe("other");
    const id = await send({ level: "critical", retry: 60, deviceKeys: [phone.key] });
    const res = await call(`/api/me/messages/${id}/read`, { method: "POST", headers: device(other.secret) });
    expect(res.status).toBe(404);
    expect(await realert(id)).not.toBeNull();
  });

  it("stops when the message is deleted or replaced", async () => {
    await subscribe("phone");
    const id = await send({ level: "critical", retry: 60, id: "disk" });
    const replaced = await send({ level: "critical", retry: 60, id: "disk" });
    expect(await realert(id)).toBeNull();
    await call(`/api/messages/${replaced}`, { method: "DELETE", headers: admin });
    expect(await realert(replaced)).toBeNull();
  });

  it("sends a re-alert due within expire even when the cron runs late", async () => {
    await subscribe("phone");
    const id = await send({ level: "critical", retry: 60, expire: 60 });
    expect(await cron(100)).toEqual({ sent: 1, skipped: 0 });
    expect(await cron(200)).toEqual({ sent: 0, skipped: 0 });
    expect(await realert(id)).toBeNull();
  });

  it("stops at expire", async () => {
    await subscribe("phone");
    const id = await send({ level: "critical", retry: 60, expire: 120 });
    expect(await cron(61)).toEqual({ sent: 1, skipped: 0 });
    expect(await cron(121)).toEqual({ sent: 0, skipped: 0 });
    expect(await realert(id)).toBeNull();
    expect(await logStatuses(id)).toEqual(["sent", "realert"]);
  });

  it("never outlives the message's ttl", async () => {
    await subscribe("phone");
    const before = Date.now();
    const id = await send({ level: "critical", retry: 60, expire: 3600, ttl: 300 });
    const row = await realert(id);
    expect(row!.expire_at).toBeLessThanOrEqual(Date.now() + 300_000);
    expect(row!.expire_at).toBeGreaterThanOrEqual(before + 300_000);
  });

  it("leaves non-critical messages and critical ones without retry alone", async () => {
    await subscribe("phone");
    await send({ level: "timeSensitive", retry: 60 });
    await send({ level: "critical" });
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM realerts").first<{ n: number }>();
    expect(count?.n).toBe(0);
    expect(await cron(3600)).toEqual({ sent: 0, skipped: 0 });
  });

  it("counts against the sender's send limit and skips a re-alert over it", async () => {
    await subscribe("phone");
    const id = await send({ level: "critical", retry: 60 });
    const keys: string[] = [];
    const SEND_LIMITER = {
      limit: async ({ key }: { key: string }) => {
        keys.push(key);
        return { success: false };
      },
    } as RateLimit;
    pushed = [];
    expect(await cron(61, { SEND_LIMITER })).toEqual({ sent: 0, skipped: 1 });
    expect(pushed).toHaveLength(0);
    expect(keys).toEqual([`send:${await sha256Hex(MASTER_KEY)}`]);
    // Still due at the next retry.
    expect((await realert(id))?.next_alert_at).toBeGreaterThan(Date.now() + 61_000);
    expect(await cron(122)).toEqual({ sent: 1, skipped: 0 });
  });

  it("claims a due re-alert once across overlapping cron runs", async () => {
    await subscribe("phone");
    await send({ level: "critical", retry: 60 });
    pushed = [];
    const at = Date.now() + 61_000;
    await Promise.all([runDueRealerts(env as unknown as Env, at), runDueRealerts(env as unknown as Env, at)]);
    expect(pushed).toHaveLength(1);
  });

  it("starts the re-alert clock when a scheduled message is delivered", async () => {
    await subscribe("phone");
    const scheduledAt = Date.now() + 600_000;
    const res = await jsonCall<{ id: string }>("/api/schedule", {
      method: "POST",
      headers: admin,
      body: JSON.stringify({ body: "x", level: "critical", retry: 120, scheduledAt }),
    });
    expect(res.status).toBe(200);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM realerts").first<{ n: number }>();
    expect(count?.n).toBe(0);
    await runDueScheduled(env as unknown as Env, scheduledAt);
    const row = await env.DB.prepare("SELECT * FROM realerts").first<RealertRow>();
    expect(row!.next_alert_at).toBeGreaterThanOrEqual(Date.now() + 119_000);
  });

  it("re-sends an encrypted message as is", async () => {
    await subscribe("phone");
    const id = await send({ title: undefined, body: undefined, ciphertext: "Y2lwaGVy", iv: "aXY=", level: "critical", retry: 60 });
    expect(await cron(61)).toEqual({ sent: 1, skipped: 0 });
    expect(pushed).toHaveLength(2);
    expect(await logStatuses(id)).toEqual(["sent", "realert"]);
  });

  it("works from an ntfy-style publish with priority 5 and a retry query param", async () => {
    const phone = await subscribe("phone");
    const res = await call(`/${phone.key}?retry=90`, {
      method: "POST",
      headers: { Priority: "5", Title: "Disk full" },
      body: "db-1 at 99%",
    });
    expect(res.status).toBe(200);
    const row = await env.DB.prepare("SELECT * FROM realerts").first<RealertRow>();
    expect(row?.retry_seconds).toBe(90);
    expect(JSON.parse(row!.payload).input.rateKey).toBe(`device:${phone.key}`);
  });

  it("takes retry and expire from Bark params", async () => {
    const phone = await subscribe("phone");
    const res = await call(`/${phone.key}/Disk%20full?level=critical&retry=60&expire=600`);
    expect(res.status).toBe(200);
    const row = await env.DB.prepare("SELECT * FROM realerts").first<RealertRow>();
    expect(row!.expire_at - row!.next_alert_at).toBe(540_000);
  });
});
