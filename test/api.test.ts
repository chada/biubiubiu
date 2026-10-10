import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../workers/app";
import { runCleanup, runDueScheduled } from "../workers/scheduled";
import type { Env } from "../workers/types";
import { FIXTURES, MASTER_KEY } from "./fixtures";

const ORIGIN = "https://pwa.test";
const PUSH_HOST = "https://push.example.com";

/** Per-endpoint HTTP status returned by the mocked push service. */
const pushStatus = new Map<string, number>();

const realFetch = globalThis.fetch;

async function mockedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith(PUSH_HOST)) {
    const status = pushStatus.get(url) ?? 201;
    return new Response(null, { status });
  }
  return realFetch(input as RequestInfo, init);
}

function call(path: string, init: RequestInit = {}): Promise<Response> {
  const ctx = createExecutionContext();
  const request = new Request(`${ORIGIN}${path}`, init);
  return worker.fetch(request as unknown as Parameters<typeof worker.fetch>[0], env as unknown as Env, ctx);
}

async function jsonCall<T>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  const res = await call(path, init);
  const body = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, body };
}

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${MASTER_KEY}`, "Content-Type": "application/json" };
}

async function subscribe(
  endpoint: string,
  options: { userId?: string; group?: string; name?: string } = {}
): Promise<{ id: string; deviceKey: string; group: string }> {
  const { status, body } = await jsonCall<{ id: string; deviceKey: string; group: string }>(
    "/api/subscribe",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint,
        keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth },
        ...options,
      }),
    }
  );
  expect(status).toBe(200);
  return body;
}

async function resetDb(): Promise<void> {
  for (const table of ["devices", "messages", "push_logs", "scheduled", "rate_limits"]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
  pushStatus.clear();
}

beforeAll(() => {
  vi.stubGlobal("fetch", mockedFetch);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  await resetDb();
});

describe("subscription", () => {
  it("registers a device and returns a stable device key", async () => {
    const first = await subscribe(`${PUSH_HOST}/device-1`, { userId: "user-1", group: "vip" });
    expect(first.deviceKey).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(first.group).toBe("vip");

    // Re-subscribing with the same userId keeps the device key.
    const second = await subscribe(`${PUSH_HOST}/device-1b`, { userId: "user-1" });
    expect(second.deviceKey).toBe(first.deviceKey);
  });
});

describe("authentication", () => {
  it("rejects send and device endpoints without the master key", async () => {
    const send = await call("/api/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "hi" }),
    });
    expect(send.status).toBe(401);

    const wrong = await call("/api/devices", { headers: { Authorization: "Bearer nope" } });
    expect(wrong.status).toBe(401);

    const ok = await call("/api/devices", { headers: authHeaders() });
    expect(ok.status).toBe(200);
  });

  it("allows a device key to send only to itself", async () => {
    const a = await subscribe(`${PUSH_HOST}/a`, { userId: "a" });
    const b = await subscribe(`${PUSH_HOST}/b`, { userId: "b" });

    const res = await jsonCall<{ code: number; data: { sent: number; total: number } }>(
      `/${a.deviceKey}/hello`
    );
    expect(res.status).toBe(200);
    expect(res.body.code).toBe(200);
    expect(res.body.data.sent).toBe(1);
    expect(res.body.data.total).toBe(1);

    // b's device was not touched.
    const logs = await env.DB.prepare("SELECT device_id FROM push_logs").all<{ device_id: string }>();
    expect(logs.results?.every((row) => row.device_id === a.id)).toBe(true);
    void b;
  });

  it("returns a Bark 404 envelope for an unknown device key", async () => {
    const res = await jsonCall<{ code: number }>("/unknownDeviceKey123456/hello");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe(404);
  });
});

describe("targeting", () => {
  it("sends to all devices with the master key", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one", group: "vip" });
    await subscribe(`${PUSH_HOST}/two`, { userId: "two", group: "beta" });

    const { body } = await jsonCall<{ sent: number; total: number; failed: number }>("/api/send", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ title: "Hi", body: "everyone" }),
    });
    expect(body.sent).toBe(2);
    expect(body.failed).toBe(0);
    expect(body.total).toBe(2);
  });

  it("targets a subscription group", async () => {
    await subscribe(`${PUSH_HOST}/vip`, { userId: "vip", group: "vip" });
    await subscribe(`${PUSH_HOST}/beta`, { userId: "beta", group: "beta" });

    const { body } = await jsonCall<{ sent: number; total: number }>("/api/send", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ body: "vip only", toGroup: "vip" }),
    });
    expect(body.total).toBe(1);
    expect(body.sent).toBe(1);
  });

  it("requires the master key for /push with device_keys", async () => {
    const a = await subscribe(`${PUSH_HOST}/a`, { userId: "a" });
    const b = await subscribe(`${PUSH_HOST}/b`, { userId: "b" });

    const denied = await call("/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device_keys: [a.deviceKey, b.deviceKey], body: "bulk" }),
    });
    expect(denied.status).toBe(401);

    const ok = await jsonCall<{ data: { sent: number } }>("/push", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ device_keys: [a.deviceKey, b.deviceKey], body: "bulk" }),
    });
    expect(ok.body.data.sent).toBe(2);
  });

  it("accepts a single device_key on /push without the master key", async () => {
    const a = await subscribe(`${PUSH_HOST}/a`, { userId: "a" });
    const res = await jsonCall<{ code: number; data: { sent: number } }>("/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device_key: a.deviceKey, title: "T", body: "single" }),
    });
    expect(res.body.code).toBe(200);
    expect(res.body.data.sent).toBe(1);
  });
});

describe("message center", () => {
  it("archives messages and dedupes by notification id", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });

    for (const body of ["v1", "v2"]) {
      await jsonCall("/api/send", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ body, id: "deploy-1" }),
      });
    }

    const { body } = await jsonCall<{ messages: Array<{ id: string; notif_id: string }> }>(
      "/api/messages",
      { headers: authHeaders() }
    );
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].notif_id).toBe("deploy-1");
  });

  it("deletes history with the Bark delete command", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    await jsonCall("/api/send", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ body: "temp", id: "temp-1" }),
    });

    const del = await jsonCall<{ sent: number }>("/api/send", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ delete: true, id: "temp-1" }),
    });
    expect(del.body.sent).toBe(1);

    const list = await jsonCall<{ messages: unknown[] }>("/api/messages", { headers: authHeaders() });
    expect(list.body.messages).toHaveLength(0);
  });

  it("expires messages and cleans them up", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    await jsonCall("/api/send", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ body: "ephemeral", ttl: 3600 }),
    });

    await env.DB.prepare("UPDATE messages SET expires_at = ?").bind(Date.now() - 1000).run();
    const { messages } = await runCleanup(env as unknown as Env);
    expect(messages).toBe(1);

    const list = await jsonCall<{ messages: unknown[] }>("/api/messages", { headers: authHeaders() });
    expect(list.body.messages).toHaveLength(0);
  });

  it("tracks unread counts and marks messages read", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    await jsonCall("/api/send", { method: "POST", headers: authHeaders(), body: JSON.stringify({ body: "1" }) });
    await jsonCall("/api/send", { method: "POST", headers: authHeaders(), body: JSON.stringify({ body: "2" }) });

    const list = await jsonCall<{ unread: number; messages: Array<{ id: string }> }>("/api/messages", {
      headers: authHeaders(),
    });
    expect(list.body.unread).toBe(2);

    await jsonCall(`/api/messages/${list.body.messages[0].id}/read`, {
      method: "POST",
      headers: authHeaders(),
    });
    const after = await jsonCall<{ unread: number }>("/api/messages", { headers: authHeaders() });
    expect(after.body.unread).toBe(1);
  });
});

describe("reliability", () => {
  it("skips muted groups", async () => {
    const device = await subscribe(`${PUSH_HOST}/muted`, { userId: "muted", group: "beta" });
    await jsonCall(`/api/devices/${device.id}`, {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify({ mutedGroups: ["beta"] }),
    });

    const { body } = await jsonCall<{ sent: number; skipped: number }>("/api/send", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ body: "muted", group: "beta" }),
    });
    expect(body.sent).toBe(0);
    expect(body.skipped).toBe(1);
  });

  it("removes devices whose subscription is gone (410)", async () => {
    const device = await subscribe(`${PUSH_HOST}/gone`, { userId: "gone" });
    pushStatus.set(`${PUSH_HOST}/gone`, 410);

    const { body } = await jsonCall<{ failed: number }>("/api/send", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ body: "dead" }),
    });
    expect(body.failed).toBe(1);

    const devices = await jsonCall<{ devices: unknown[] }>("/api/devices", { headers: authHeaders() });
    expect(devices.body.devices).toHaveLength(0);
    void device;
  });

  it("delivers due scheduled pushes via the cron path", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    const scheduled = await jsonCall<{ scheduled: boolean; id: string }>("/api/send", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ body: "later", scheduledAt: Date.now() + 60_000 }),
    });
    expect(scheduled.body.scheduled).toBe(true);

    const result = await runDueScheduled(env as unknown as Env, Date.now() + 120_000);
    expect(result.sent).toBe(1);

    const list = await jsonCall<{ scheduled: Array<{ status: string }> }>("/api/scheduled", {
      headers: authHeaders(),
    });
    expect(list.body.scheduled[0].status).toBe("sent");
  });

  it("stores encrypted payloads without exposing plaintext", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    const { body } = await jsonCall<{ sent: number }>("/api/send", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ ciphertext: "AAAA", iv: "1234567890123456", title: "secret" }),
    });
    expect(body.sent).toBe(1);

    const row = await env.DB.prepare("SELECT encrypted, ciphertext, title FROM messages").first<{
      encrypted: number;
      ciphertext: string;
      title: string;
    }>();
    expect(row?.encrypted).toBe(1);
    expect(row?.ciphertext).toBe("AAAA");
    expect(row?.title).toBe("");
  });
});

describe("scheduled cron wiring", () => {
  it("runs the every-minute cron through the worker scheduled handler", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    await env.DB.prepare(
      `INSERT INTO scheduled (id, payload, scheduled_at, status, created_at)
       VALUES ('job-1', ?, ?, 'pending', ?)`
    )
      .bind(
        JSON.stringify({
          input: {
            title: "cron",
            subtitle: "",
            body: "hello",
            markdown: false,
            group: "default",
            level: "active",
            isArchive: true,
          },
          target: {},
        }),
        Date.now() - 1000,
        Date.now()
      )
      .run();

    const ctx = createExecutionContext();
    await worker.scheduled!(
      { cron: "* * * * *" } as ScheduledController,
      env as unknown as Env,
      ctx
    );
    await waitOnExecutionContext(ctx);

    const row = await env.DB.prepare("SELECT status FROM scheduled WHERE id = 'job-1'").first<{
      status: string;
    }>();
    expect(row?.status).toBe("sent");
  });
});
