import { answerQuestion, completeScheduled, failStaleScheduled } from "../workers/store";
import { runQuestionClosures } from "../workers/question-outbox";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../workers/app";
import { PAYLOAD_BUDGET_BYTES, buildPayload, deliverMessage } from "../workers/deliver";
import { runCleanup, runDueScheduled } from "../workers/scheduled";
import type { Env, MessageInput } from "../workers/types";
import { parseBarkPath } from "../workers/bark";
import { readInstallId, withInstallCookie } from "../workers/install";
import { b64url, b64urlDecode, utf8Length } from "../workers/util";
import { VapidKeyError, parseVapidPrivateKey } from "../workers/vapid";
import { FIXTURES, MASTER_KEY } from "./fixtures";
import pkg from "../package.json";
import { putInGroups, resetGroups } from "./group-helpers";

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

function call(path: string, init: RequestInit = {}, envOverrides: Partial<Env> = {}): Promise<Response> {
  const ctx = createExecutionContext();
  const request = new Request(`${ORIGIN}${path}`, init);
  const testEnv = { ...(env as unknown as Env), ...envOverrides };
  return worker.fetch(request as unknown as Parameters<typeof worker.fetch>[0], testEnv, ctx);
}

async function jsonCall<T>(
  path: string,
  init: RequestInit = {},
  envOverrides: Partial<Env> = {}
): Promise<{ status: number; body: T }> {
  const res = await call(path, init, envOverrides);
  const body = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, body };
}

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${MASTER_KEY}`, "Content-Type": "application/json" };
}

interface SubscribeResult {
  id: string;
  deviceKey: string;
  group: string;
  pending: boolean;
  deviceSecret?: string;
}

/** Subscribes with the master key (approved) unless `anonymous` is set. */
async function subscribe(
  endpoint: string,
  options: {
    userId?: string;
    group?: string;
    name?: string;
    deviceKey?: string;
    deviceSecret?: string;
    keys?: { p256dh: string; auth: string };
    anonymous?: boolean;
    /** The browser's install id, sent as the `bb.install` cookie. */
    installId?: string;
  } = {},
  envOverrides: Partial<Env> = {}
): Promise<SubscribeResult> {
  const { anonymous, installId, ...fields } = options;
  const headers: Record<string, string> = anonymous
    ? { "Content-Type": "application/json" }
    : authHeaders();
  if (installId) headers.Cookie = `bb.install=${installId}`;
  const { status, body } = await jsonCall<SubscribeResult>(
    "/api/subscribe",
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        endpoint,
        keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth },
        ...fields,
      }),
    },
    envOverrides
  );
  expect(status).toBe(200);
  return body;
}

async function deviceCount(): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM devices").first<{ count: number }>();
  return row?.count ?? 0;
}

async function resetDb(): Promise<void> {
  for (const table of ["devices", "messages", "push_logs", "scheduled", "api_tokens"]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
  await resetGroups();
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
  it("answers 400, not 500, for a body that is not a JSON object", async () => {
    for (const body of ["{not json", "null"]) {
      const subscribe = await jsonCall("/api/subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body });
      expect(subscribe.status).toBe(400);
      const patch = await jsonCall("/api/devices/any", { method: "PATCH", headers: authHeaders(), body });
      expect(patch.status).toBe(400);
    }
  });

  it("registers a device and returns a stable device key", async () => {
    const first = await subscribe(`${PUSH_HOST}/device-1`, { userId: "user-1" });
    expect(first.deviceKey).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(first.group).toBe("default");
    expect(first.deviceSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // Re-subscribing the same endpoint keeps the device key and does not reissue the secret.
    const second = await subscribe(`${PUSH_HOST}/device-1`, { userId: "user-1" });
    expect(second.id).toBe(first.id);
    expect(second.deviceKey).toBe(first.deviceKey);
    expect(second.deviceSecret).toBeUndefined();
  });

  it("keeps endpoints with a long shared prefix apart", async () => {
    const prefix = "https://updates.push.services.mozilla.com/wpush/v2/";
    const a = await subscribe(`${prefix}gAAAAABkTokenForDeviceA`);
    const b = await subscribe(`${prefix}gAAAAABkTokenForDeviceB`);
    expect(a.id).not.toBe(b.id);
    expect(a.deviceKey).not.toBe(b.deviceKey);
    expect(a.id).toMatch(/^[0-9a-f]{32}$/);
    expect(await deviceCount()).toBe(2);
  });

  it("matches legacy rows by endpoint without rewriting their id", async () => {
    const endpoint = `${PUSH_HOST}/legacy`;
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO devices (id, device_key, endpoint, p256dh, auth, created_at, updated_at)
       VALUES ('legacyId123', 'legacyDeviceKey1234567', ?, 'p', 'a', ?, ?)`
    )
      .bind(endpoint, now, now)
      .run();

    const res = await subscribe(endpoint, { anonymous: true });
    expect(res.id).toBe("legacyId123");
    expect(res.deviceKey).toBe("legacyDeviceKey1234567");
    expect(res.pending).toBe(false);
    // Legacy rows have no secret yet; the first re-subscribe issues one.
    expect(res.deviceSecret).toBeTruthy();
  });

  it("does not let another device's deviceKey or userId take over a device", async () => {
    const victim = await subscribe(`${PUSH_HOST}/victim`, { userId: "victim-user" });

    for (const attempt of [{ deviceKey: victim.deviceKey }, { userId: "victim-user" }]) {
      const attacker = await subscribe(`${PUSH_HOST}/attacker-${Object.keys(attempt)[0]}`, {
        ...attempt,
        anonymous: true,
      });
      expect(attacker.id).not.toBe(victim.id);
      expect(attacker.deviceKey).not.toBe(victim.deviceKey);
      expect(attacker.pending).toBe(true);
    }

    const row = await env.DB.prepare("SELECT endpoint FROM devices WHERE id = ?")
      .bind(victim.id)
      .first<{ endpoint: string }>();
    expect(row?.endpoint).toBe(`${PUSH_HOST}/victim`);
  });

  it("rebinds a rotated endpoint only with the correct device secret", async () => {
    const original = await subscribe(`${PUSH_HOST}/old-endpoint`, { anonymous: true });
    expect(original.pending).toBe(false); // first device is auto-approved

    const rotated = await subscribe(`${PUSH_HOST}/new-endpoint`, {
      deviceSecret: original.deviceSecret,
      anonymous: true,
    });
    expect(rotated.id).toBe(original.id);
    expect(rotated.deviceKey).toBe(original.deviceKey);
    expect(rotated.pending).toBe(false);
    expect(rotated.deviceSecret).toBeUndefined();
    const row = await env.DB.prepare("SELECT endpoint FROM devices WHERE id = ?")
      .bind(original.id)
      .first<{ endpoint: string }>();
    expect(row?.endpoint).toBe(`${PUSH_HOST}/new-endpoint`);

    const wrong = await subscribe(`${PUSH_HOST}/other-endpoint`, {
      deviceSecret: "not-the-secret",
      anonymous: true,
    });
    expect(wrong.id).not.toBe(original.id);
    expect(wrong.deviceKey).not.toBe(original.deviceKey);
    expect(wrong.pending).toBe(true);
    expect(await deviceCount()).toBe(2);
  });

  it("rebinds a reinstalled app to its old device by the install cookie", async () => {
    const installId = "i".repeat(43);
    const original = await subscribe(`${PUSH_HOST}/first-install`, { installId, anonymous: true });
    await putInGroups(original.id, ["vip"]);

    // Deleting the app wiped its storage: the reinstall has a new endpoint and no secret.
    const reinstall = await subscribe(`${PUSH_HOST}/second-install`, { installId, anonymous: true });
    expect(reinstall.id).toBe(original.id);
    expect(reinstall.deviceKey).toBe(original.deviceKey);
    expect(reinstall.pending).toBe(false);
    expect(reinstall.group).toBe("vip");
    expect(await deviceCount()).toBe(1);
    const row = await env.DB.prepare("SELECT endpoint FROM devices WHERE id = ?")
      .bind(original.id)
      .first<{ endpoint: string }>();
    expect(row?.endpoint).toBe(`${PUSH_HOST}/second-install`);
    const groups = await env.DB.prepare(
      "SELECT g.name FROM device_groups dg JOIN groups g ON g.id = dg.group_id WHERE dg.device_id = ? ORDER BY g.name"
    )
      .bind(original.id)
      .all<{ name: string }>();
    expect(groups.results.map((g) => g.name)).toEqual(["vip"]);

    // The reinstall gets a new secret; the deleted install's secret stops working.
    expect(reinstall.deviceSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(reinstall.deviceSecret).not.toBe(original.deviceSecret);
    const oldSecret = await call("/api/me", { headers: { Authorization: `Device ${original.deviceSecret}` } });
    expect(oldSecret.status).toBe(401);
    const newSecret = await call("/api/me", { headers: { Authorization: `Device ${reinstall.deviceSecret}` } });
    expect(newSecret.status).toBe(200);
  });

  it("does not rebind with another or a malformed install cookie", async () => {
    const original = await subscribe(`${PUSH_HOST}/mine`, { installId: "a".repeat(43), anonymous: true });
    for (const installId of ["b".repeat(43), "a".repeat(42)]) {
      const other = await subscribe(`${PUSH_HOST}/other-${installId.length}-${installId[0]}`, {
        installId,
        anonymous: true,
      });
      expect(other.id).not.toBe(original.id);
      expect(other.pending).toBe(true);
    }
    expect(await deviceCount()).toBe(3);
  });

  it("never exposes the secret or install hash", async () => {
    await subscribe(`${PUSH_HOST}/one`, { installId: "c".repeat(43) });
    const res = await call("/api/devices", { headers: authHeaders() });
    const text = await res.text();
    expect(text).not.toMatch(/secret/i);
    expect(text).not.toMatch(/install/i);
  });
});

describe("install cookie", () => {
  const page = () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html; charset=utf-8" } });

  it("sets a new HttpOnly install id on a page load", () => {
    const res = withInstallCookie(new Request(`${ORIGIN}/`), page());
    expect(res.headers.get("Set-Cookie")).toMatch(
      /^bb\.install=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=34560000; HttpOnly; SameSite=Lax; Secure$/
    );
  });

  it("keeps the browser's id and pushes its expiry out", () => {
    const id = "d".repeat(43);
    const req = new Request(`${ORIGIN}/me`, { headers: { Cookie: `other=1; bb.install=${id}` } });
    expect(readInstallId(req)).toBe(id);
    expect(withInstallCookie(req, page()).headers.get("Set-Cookie")).toContain(`bb.install=${id};`);
  });

  it("leaves non-page responses alone", () => {
    const json = new Response("{}", { headers: { "Content-Type": "application/json" } });
    expect(withInstallCookie(new Request(`${ORIGIN}/manifest.json`), json).headers.get("Set-Cookie")).toBeNull();
    const post = new Request(`${ORIGIN}/`, { method: "POST" });
    expect(withInstallCookie(post, page()).headers.get("Set-Cookie")).toBeNull();
  });
});

describe("registration approval", () => {
  it("auto-approves the first device and leaves later anonymous devices pending", async () => {
    const first = await subscribe(`${PUSH_HOST}/first`, { anonymous: true });
    expect(first.pending).toBe(false);

    const second = await subscribe(`${PUSH_HOST}/second`, { anonymous: true });
    expect(second.pending).toBe(true);

    // Pending devices do not receive broadcasts or Bark pushes.
    const { body } = await jsonCall<{ total: number }>("/api/send", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ body: "all" }),
    });
    expect(body.total).toBe(1);
    const bark = await call(`/${second.deviceKey}/hello`);
    expect(bark.status).toBe(404);

    // Re-subscribing keeps the pending state.
    const again = await subscribe(`${PUSH_HOST}/second`, { anonymous: true });
    expect(again.pending).toBe(true);

    // Approving via PATCH enables it.
    await jsonCall(`/api/devices/${second.id}`, {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify({ disabled: false }),
    });
    const approved = await subscribe(`${PUSH_HOST}/second`, { anonymous: true });
    expect(approved.pending).toBe(false);
  });

  it("approves a subscribe that carries the master key", async () => {
    await subscribe(`${PUSH_HOST}/first`, { anonymous: true });
    const withKey = await subscribe(`${PUSH_HOST}/admin`);
    expect(withKey.pending).toBe(false);
  });

  it("treats an invalid master key as an anonymous (pending) subscribe", async () => {
    await subscribe(`${PUSH_HOST}/first`, { anonymous: true });
    const { status, body } = await jsonCall<SubscribeResult>("/api/subscribe", {
      method: "POST",
      headers: { Authorization: "Bearer wrong", "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint: `${PUSH_HOST}/wrong-key`,
        keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth },
      }),
    });
    expect(status).toBe(200);
    expect(body.pending).toBe(true);
  });

  it("approves everyone when OPEN_REGISTRATION is true", async () => {
    await subscribe(`${PUSH_HOST}/first`, { anonymous: true });
    const open = await subscribe(`${PUSH_HOST}/open`, { anonymous: true }, { OPEN_REGISTRATION: "true" });
    expect(open.pending).toBe(false);
  });
});

describe("vapid keys", () => {
  async function generatePair(): Promise<{ jwk: JsonWebKey; rawPrivate: string; rawPublic: string }> {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
    const pub = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
    return { jwk, rawPrivate: jwk.d!, rawPublic: b64url(pub) };
  }

  it("accepts both the JWK and the base64url raw format", async () => {
    const { jwk, rawPrivate, rawPublic } = await generatePair();

    const fromJwk = parseVapidPrivateKey(JSON.stringify(jwk), rawPublic);
    expect(fromJwk.d).toBe(jwk.d);

    const fromRaw = parseVapidPrivateKey(rawPrivate, rawPublic);
    expect(fromRaw).toEqual({ kty: "EC", crv: "P-256", d: jwk.d, x: jwk.x, y: jwk.y });
  });

  it("rejects malformed keys with a readable error", async () => {
    const { rawPublic } = await generatePair();
    expect(() => parseVapidPrivateKey("{not json", rawPublic)).toThrow(VapidKeyError);
    expect(() => parseVapidPrivateKey("abc", rawPublic)).toThrow(VapidKeyError);
    expect(() => parseVapidPrivateKey(b64url(new Uint8Array(32)), "short")).toThrow(VapidKeyError);
  });

  it("delivers with raw base64url keys and reports a bad key as a clear error", async () => {
    const { rawPrivate, rawPublic } = await generatePair();
    const keys = { VAPID_PRIVATE_KEY: rawPrivate, VAPID_PUBLIC_KEY: rawPublic };
    await subscribe(`${PUSH_HOST}/raw`);

    const ok = await jsonCall<{ sent: number }>(
      "/api/send",
      { method: "POST", headers: authHeaders(), body: JSON.stringify({ body: "raw keys" }) },
      keys
    );
    expect(ok.status).toBe(200);
    expect(ok.body.sent).toBe(1);

    const bad = await jsonCall<{ error: string }>(
      "/api/send",
      { method: "POST", headers: authHeaders(), body: JSON.stringify({ body: "bad key" }) },
      { VAPID_PRIVATE_KEY: "{oops" }
    );
    expect(bad.status).toBe(500);
    expect(bad.body.error).toMatch(/VAPID_PRIVATE_KEY/);
  });

  it("serves the public key that matches the configured private key", async () => {
    const res = await jsonCall<{ publicKey: string }>("/api/vapid-key");
    const point = b64urlDecode(res.body.publicKey);
    expect(point[0]).toBe(0x04);
    expect(b64url(point.slice(1, 33))).toBe(JSON.parse(FIXTURES.vapidPrivateKey).x);
  });

  it("generates and keeps a key pair in D1 when no keys are configured", async () => {
    const noKeys = { VAPID_PRIVATE_KEY: "", VAPID_PUBLIC_KEY: "" };
    const [a, b] = await Promise.all([
      jsonCall<{ publicKey: string }>("/api/vapid-key", {}, noKeys),
      jsonCall<{ publicKey: string }>("/api/vapid-key", {}, noKeys),
    ]);
    expect(a.body.publicKey).toBe(b.body.publicKey);
    expect(b64urlDecode(a.body.publicKey)).toHaveLength(65);

    const stored = await env.DB.prepare("SELECT value FROM settings WHERE key = 'vapid_private_jwk'").first<string>("value");
    const jwk = parseVapidPrivateKey(stored!, "");
    expect(b64url(b64urlDecode(a.body.publicKey).slice(1, 33))).toBe(jwk.x);

    await subscribe(`${PUSH_HOST}/generated`);
    const sent = await jsonCall<{ sent: number }>(
      "/api/send",
      { method: "POST", headers: authHeaders(), body: JSON.stringify({ body: "generated keys" }) },
      noKeys
    );
    expect(sent.body.sent).toBe(1);
  });
});

describe("version", () => {
  it("reports the package version without a token", async () => {
    const res = await jsonCall<{ version: string; commit: string | null }>("/api/version");
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(pkg.version);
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
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    await subscribe(`${PUSH_HOST}/two`, { userId: "two" });

    const { body } = await jsonCall<{ sent: number; total: number; failed: number }>("/api/send", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ title: "Hi", body: "everyone" }),
    });
    expect(body.sent).toBe(2);
    expect(body.failed).toBe(0);
    expect(body.total).toBe(2);
  });

  it("targets a device group", async () => {
    const vip = await subscribe(`${PUSH_HOST}/vip`, { userId: "vip" });
    const beta = await subscribe(`${PUSH_HOST}/beta`, { userId: "beta" });
    await putInGroups(vip.id, ["vip"]);
    await putInGroups(beta.id, ["beta"]);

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

describe("empty sends", () => {
  it("rejects /api/send and /api/schedule without a title, subtitle, body or ciphertext", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });

    for (const payload of [{}, { body: "" }, { body: "   ", url: "https://example.com" }, { markdown: "" }]) {
      const send = await jsonCall<{ error: string }>("/api/send", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify(payload),
      });
      expect(send.status).toBe(400);
      expect(send.body.error).toBe("title or body is required");
    }

    const schedule = await jsonCall<{ error: string }>("/api/schedule", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ scheduledAt: Date.now() + 60_000 }),
    });
    expect(schedule.status).toBe(400);
    expect(schedule.body.error).toBe("title or body is required");

    for (const table of ["messages", "push_logs", "scheduled"]) {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first<{ count: number }>();
      expect(row?.count).toBe(0);
    }
  });

  it("accepts a title, subtitle or Markdown body alone, and a delete with only an id", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    for (const payload of [{ title: "T" }, { subtitle: "S" }, { markdown: "**m**" }, { delete: true, id: "x" }]) {
      const res = await call("/api/send", { method: "POST", headers: authHeaders(), body: JSON.stringify(payload) });
      expect(res.status).toBe(200);
    }
  });

  it("sends an empty Bark push with the body \"Empty Message\", like Bark", async () => {
    const device = await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    const res = await jsonCall<{ code: number; data: { sent: number } }>(`/${device.deviceKey}`);
    expect(res.body.code).toBe(200);
    expect(res.body.data.sent).toBe(1);
    const row = await env.DB.prepare("SELECT body FROM messages").first<{ body: string }>();
    expect(row?.body).toBe("Empty Message");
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

  it("keeps the title on delivery logs after the message is replaced", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    for (const title of ["first", "second"]) {
      await jsonCall("/api/send", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ title, body: "x", id: "deploy-1" }),
      });
    }

    const { body } = await jsonCall<{
      logs: Array<{ title: string | null; message_title: string | null }>;
    }>("/api/logs", { headers: authHeaders() });
    // Newest first: the replaced message is gone from the join but its log still names it.
    expect(body.logs.map((l) => [l.title, l.message_title])).toEqual([
      ["second", "second"],
      ["first", null],
    ]);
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
    const device = await subscribe(`${PUSH_HOST}/muted`, { userId: "muted" });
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

// ---------------------------------------------------------------- delivery hardening

function messageInput(overrides: Partial<MessageInput> = {}): MessageInput {
  return {
    title: "T",
    subtitle: "",
    body: "hello",
    markdown: false,
    group: "default",
    level: "active",
    isArchive: true,
    ...overrides,
  };
}

async function insertScheduledRow(
  id: string,
  options: { status?: string; sentAt?: number | null; input?: MessageInput } = {}
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO scheduled (id, payload, scheduled_at, status, created_at, sent_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      JSON.stringify({ input: options.input ?? messageInput(), target: {} }),
      Date.now() - 1000,
      options.status ?? "pending",
      Date.now(),
      options.sentAt ?? null
    )
    .run();
}

async function scheduledRow(id: string) {
  return env.DB.prepare("SELECT status, error FROM scheduled WHERE id = ?")
    .bind(id)
    .first<{ status: string; error: string | null }>();
}

/** Push-service stub that replays `responses` in order (the last one repeats) and counts calls. */
function scriptedPush(...responses: Array<() => Response>) {
  const state = { calls: 0, sleeps: [] as number[] };
  const fetchImpl = (async () => {
    const next = responses[Math.min(state.calls, responses.length - 1)];
    state.calls++;
    return next();
  }) as unknown as typeof fetch;
  const sleep = async (ms: number) => {
    state.sleeps.push(ms);
  };
  return { state, options: { fetchImpl, sleep } };
}

function status(code: number, headers: Record<string, string> = {}) {
  return () => new Response(code === 204 ? null : "push service says no", { status: code, headers });
}

async function lastLog() {
  return env.DB.prepare("SELECT status, http_status, error FROM push_logs ORDER BY id DESC LIMIT 1").first<{
    status: string;
    http_status: number | null;
    error: string | null;
  }>();
}

function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/** A browser-side push subscription key pair, so tests can decrypt what was pushed. */
async function createReceiver() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const publicRaw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const payloads: Array<Record<string, unknown>> = [];

  // Reverses pushforge's "aesgcm" content encoding.
  async function decrypt(body: ArrayBuffer, headers: HeadersInit): Promise<Record<string, unknown>> {
    const h = new Headers(headers);
    const enc = new TextEncoder();
    const salt = b64urlDecode(/salt=([^;,]+)/.exec(h.get("Encryption") ?? "")![1]);
    const serverPublic = b64urlDecode(/dh=([^;,]+)/.exec(h.get("Crypto-Key") ?? "")![1]);
    const serverKey = await crypto.subtle.importKey("raw", serverPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: serverKey }, pair.privateKey, 256);
    const sharedKey = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveBits"]);
    const prk = await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: auth, info: enc.encode("Content-Encoding: auth\0") },
      sharedKey,
      256
    );
    const prkKey = await crypto.subtle.importKey("raw", prk, "HKDF", false, ["deriveBits"]);
    const context = concatBytes(
      enc.encode("P-256\0"),
      new Uint8Array([0, publicRaw.length]),
      publicRaw,
      new Uint8Array([0, serverPublic.length]),
      serverPublic
    );
    const derive = (label: string, bits: number) =>
      crypto.subtle.deriveBits(
        { name: "HKDF", hash: "SHA-256", salt, info: concatBytes(enc.encode(label), context) },
        prkKey,
        bits
      );
    const cek = await crypto.subtle.importKey("raw", await derive("Content-Encoding: aesgcm\0", 128), "AES-GCM", false, [
      "decrypt",
    ]);
    const nonce = await derive("Content-Encoding: nonce\0", 96);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, cek, body));
    const padding = (plain[0] << 8) | plain[1];
    return JSON.parse(new TextDecoder().decode(plain.slice(2 + padding)));
  }

  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    payloads.push(await decrypt(init!.body as ArrayBuffer, init!.headers!));
    return new Response(null, { status: 201 });
  }) as unknown as typeof fetch;

  return { keys: { p256dh: b64url(publicRaw), auth: b64url(auth) }, payloads, fetchImpl };
}

describe("scheduled claims", () => {
  it.each(["sent", "failed"] as const)("completes sending -> %s once", async (status) => {
    await insertScheduledRow("job-complete", { status: "sending", sentAt: Date.now() });
    expect(await completeScheduled(env.DB, "job-complete", status, "result")).toBe(true);
    const before = await scheduledRow("job-complete");
    expect(before).toEqual({ status, error: "result" });
    expect(await completeScheduled(env.DB, "job-complete", "failed", "late")).toBe(false);
    expect(await scheduledRow("job-complete")).toEqual(before);
  });

  it.each(["pending", "canceled", "sent", "failed"])("cannot complete a %s row", async (status) => {
    await insertScheduledRow("job-terminal", { status });
    const before = await env.DB.prepare("SELECT * FROM scheduled WHERE id = 'job-terminal'").first();
    await completeScheduled(env.DB, "job-terminal", "sent");
    expect(await env.DB.prepare("SELECT * FROM scheduled WHERE id = 'job-terminal'").first()).toEqual(before);
  });

  it.each([201, 400])("does not revive a stale-cleaned row or count a late %i delivery as completed", async (status) => {
    await subscribe(`${PUSH_HOST}/one`);
    await insertScheduledRow("job-late");
    const result = await runDueScheduled(env as unknown as Env, Date.now(), {
      fetchImpl: (async () => {
        // Cleanup wins while this run is waiting for the push service.
        expect(await failStaleScheduled(env.DB, Date.now() + 1)).toBe(1);
        return new Response(null, { status });
      }) as typeof fetch,
    });
    expect(await scheduledRow("job-late")).toEqual({ status: "failed", error: "interrupted while sending" });
    expect(result).toEqual({ sent: 0, failed: 0 });
  });


  it("delivers a due row only once across overlapping cron runs", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    await insertScheduledRow("job-race");
    const push = scriptedPush(status(201));

    const runs = await Promise.all([
      runDueScheduled(env as unknown as Env, Date.now(), push.options),
      runDueScheduled(env as unknown as Env, Date.now(), push.options),
    ]);
    expect(push.state.calls).toBe(1);
    expect(runs[0].sent + runs[1].sent).toBe(1);
    expect((await scheduledRow("job-race"))?.status).toBe("sent");
  });

  it("marks rows stuck in 'sending' as failed instead of resending them", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    await insertScheduledRow("job-stale", { status: "sending", sentAt: Date.now() - 11 * 60_000 });
    await insertScheduledRow("job-inflight", { status: "sending", sentAt: Date.now() - 60_000 });
    const push = scriptedPush(status(201));

    await runDueScheduled(env as unknown as Env, Date.now(), push.options);
    expect(push.state.calls).toBe(0);
    const stale = await scheduledRow("job-stale");
    expect(stale?.status).toBe("failed");
    expect(stale?.error).toMatch(/interrupted/);
    expect((await scheduledRow("job-inflight"))?.status).toBe("sending");
  });

  it("fails a scheduled send that matched no devices", async () => {
    await insertScheduledRow("job-empty");
    const result = await runDueScheduled(env as unknown as Env);
    expect(result.failed).toBe(1);
    const row = await scheduledRow("job-empty");
    expect(row?.status).toBe("failed");
    expect(row?.error).toBe("no matching devices");
  });

  it("only cancels pending rows", async () => {
    await insertScheduledRow("job-sending", { status: "sending", sentAt: Date.now() });
    const res = await call("/api/scheduled/job-sending", { method: "DELETE", headers: authHeaders() });
    expect(res.status).toBe(404);
    expect((await scheduledRow("job-sending"))?.status).toBe("sending");
  });
});

describe("payload size", () => {
  it("drops copy and truncates the body on a code-point boundary", () => {
    const body = "😀".repeat(2000);
    const payload = buildPayload(messageInput({ body, copy: "x".repeat(500), subtitle: "sub" }), "msg-1");
    expect(utf8Length(JSON.stringify(payload))).toBeLessThanOrEqual(PAYLOAD_BUDGET_BYTES);
    expect(payload.copy).toBeUndefined();
    expect(payload.subtitle).toBe("sub");
    expect(payload.messageId).toBe("msg-1");
    expect(payload.body.endsWith("…")).toBe(true);
    expect(Array.from(payload.body.slice(0, -1)).every((c) => c === "😀")).toBe(true);
  });

  it("leaves small payloads untouched", () => {
    const payload = buildPayload(messageInput({ body: "short", copy: "c" }));
    expect(payload.body).toBe("short");
    expect(payload.copy).toBe("c");
    expect(payload.messageId).toBeUndefined();
  });

  it("pushes a truncated body and the message id, while the archive keeps the full body", async () => {
    const receiver = await createReceiver();
    await subscribe(`${PUSH_HOST}/decrypt`, { keys: receiver.keys });
    const body = "长".repeat(3000);

    const result = await deliverMessage(env as unknown as Env, messageInput({ body }), {}, {
      fetchImpl: receiver.fetchImpl,
    });
    expect(result.sent).toBe(1);
    expect(receiver.payloads).toHaveLength(1);
    const pushed = receiver.payloads[0] as { body: string; messageId: string };
    expect(pushed.messageId).toBe(result.messageId);
    expect(pushed.body.endsWith("…")).toBe(true);
    expect(pushed.body.length).toBeLessThan(body.length);

    const archived = await env.DB.prepare("SELECT body FROM messages WHERE id = ?")
      .bind(result.messageId)
      .first<{ body: string }>();
    expect(archived?.body).toBe(body);
  });

  it("omits the message id when the message is not archived", async () => {
    const receiver = await createReceiver();
    await subscribe(`${PUSH_HOST}/decrypt`, { keys: receiver.keys });
    await deliverMessage(env as unknown as Env, messageInput({ isArchive: false }), {}, {
      fetchImpl: receiver.fetchImpl,
    });
    expect(receiver.payloads[0].messageId).toBeUndefined();
  });

  it("encrypts a passive question-closed payload with bounded typed preview and stable identity", async () => {
    const receiver = await createReceiver();
    await subscribe(`${PUSH_HOST}/closure-decrypt`, { keys: receiver.keys });
    const result = await deliverMessage(env as unknown as Env, messageInput({ title: "Question", choices: ["yes"], allowText: true }), {}, {
      fetchImpl: receiver.fetchImpl,
    });
    const answer = "A".repeat(1000);
    await answerQuestion(env.DB, result.messageId!, answer, "Phone");
    await runQuestionClosures(env as unknown as Env, { fetchImpl: receiver.fetchImpl }, result.messageId!);
    expect(receiver.payloads).toHaveLength(2);
    expect(receiver.payloads[1]).toMatchObject({ type: "question-closed", title: "Question", messageId: result.messageId, answeredBy: "Phone" });
    expect(String(receiver.payloads[1].answer).length).toBeLessThanOrEqual(121);
    expect(String(receiver.payloads[1].answer)).toMatch(/^A+…$/);
    expect(receiver.payloads[1].choices).toBeUndefined();
    expect(await env.DB.prepare("SELECT answer FROM messages WHERE id = ?").bind(result.messageId).first("answer")).toBe(answer);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM push_logs WHERE message_id = ?").bind(result.messageId).first("n")).toBe(1);
  });

  it("reserves room for messageId when checking a scheduled payload", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    const iv = "1234567890123456";
    // Fits without messageId, but not once delivery adds one for the archive.
    const base = utf8Length(JSON.stringify(buildPayload({ ciphertext: "A", iv } as MessageInput))) - 1;
    const ciphertext = "A".repeat(PAYLOAD_BUDGET_BYTES - base - 10);
    expect(() => buildPayload({ ciphertext, iv } as MessageInput)).not.toThrow();

    for (const path of ["/api/send", "/api/schedule"]) {
      const res = await call(path, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ ciphertext, iv, scheduledAt: Date.now() + 60_000 }),
      });
      expect(res.status).toBe(413);
    }

    // Not archived: no messageId is added, so the same payload is accepted.
    const unarchived = await call("/api/schedule", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ ciphertext, iv, isArchive: false, scheduledAt: Date.now() + 60_000 }),
    });
    expect(unarchived.status).toBe(200);
  });

  it("rejects oversize ciphertext with 413 before archiving or pushing", async () => {
    const device = await subscribe(`${PUSH_HOST}/one`);
    const ciphertext = "A".repeat(4000);

    const api = await jsonCall<{ code: number; error: string }>("/api/send", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ ciphertext, iv: "1234567890123456" }),
    });
    expect(api.status).toBe(413);
    expect(api.body.error).toMatch(/too large/i);

    const scheduled = await call("/api/schedule", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ ciphertext, iv: "1234567890123456", scheduledAt: Date.now() + 60_000 }),
    });
    expect(scheduled.status).toBe(413);

    const bark = await jsonCall<{ code: number }>(`/${device.deviceKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ciphertext, iv: "1234567890123456" }),
    });
    expect(bark.status).toBe(413);
    expect(bark.body.code).toBe(413);

    for (const table of ["messages", "push_logs", "scheduled"]) {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first<{ count: number }>();
      expect(row?.count).toBe(0);
    }
  });
});

describe("push service status handling", () => {
  async function sendWith(push: ReturnType<typeof scriptedPush>) {
    return deliverMessage(env as unknown as Env, messageInput(), {}, push.options);
  }

  it("treats 403 as a permanent VAPID failure", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    const push = scriptedPush(status(403));
    const result = await sendWith(push);
    expect(result.failed).toBe(1);
    expect(push.state.calls).toBe(1);
    const log = await lastLog();
    expect(log?.http_status).toBe(403);
    expect(log?.error).toMatch(/^VAPID rejected \(check VAPID keys\):/);
    expect(await deviceCount()).toBe(1);
  });

  it("does not retry 413 or 400", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    for (const code of [413, 400]) {
      const push = scriptedPush(status(code));
      const result = await sendWith(push);
      expect(result.failed).toBe(1);
      expect(push.state.calls).toBe(1);
      expect((await lastLog())?.http_status).toBe(code);
    }
  });

  it("retries a 429 once when Retry-After is short", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    const push = scriptedPush(status(429, { "Retry-After": "1" }), status(201));
    const result = await sendWith(push);
    expect(result.sent).toBe(1);
    expect(push.state.calls).toBe(2);
    expect(push.state.sleeps).toEqual([1000]);
  });

  it("gives up on a 429 with a long Retry-After", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    const push = scriptedPush(status(429, { "Retry-After": "60" }), status(201));
    const result = await sendWith(push);
    expect(result.failed).toBe(1);
    expect(push.state.calls).toBe(1);
    expect((await lastLog())?.error).toBe("rate limited by push service, retry after 60s");
  });

  it("retries a 5xx exactly once", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    const failing = scriptedPush(status(503));
    expect((await sendWith(failing)).failed).toBe(1);
    expect(failing.state.calls).toBe(2);
    expect(failing.state.sleeps).toHaveLength(1);
    expect((await lastLog())?.http_status).toBe(503);

    const recovering = scriptedPush(status(503), status(201));
    expect((await sendWith(recovering)).sent).toBe(1);
    expect(recovering.state.calls).toBe(2);
  });

  it("deletes the device on 410 without retrying", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    const push = scriptedPush(status(410));
    const result = await sendWith(push);
    expect(result.failed).toBe(1);
    expect(push.state.calls).toBe(1);
    expect(await deviceCount()).toBe(0);
  });

  it("leaves last_seen_at alone when a push is accepted", async () => {
    // web.push.apple.com answers 201 for deleted Home Screen apps: not a sign of life.
    const device = await subscribe(`${PUSH_HOST}/one`);
    await env.DB.prepare("UPDATE devices SET last_seen_at = 1").run();
    expect((await sendWith(scriptedPush(status(201)))).sent).toBe(1);
    const row = await env.DB.prepare("SELECT last_seen_at FROM devices WHERE id = ?")
      .bind(device.id)
      .first<{ last_seen_at: number }>();
    expect(row?.last_seen_at).toBe(1);
  });

  it("sends with bounded concurrency and logs every device", async () => {
    for (let i = 0; i < 9; i++) await subscribe(`${PUSH_HOST}/c${i}`);
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchImpl = (async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;

    const result = await deliverMessage(env as unknown as Env, messageInput(), {}, { fetchImpl });
    expect(result.sent).toBe(9);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(6);
    const logs = await env.DB.prepare("SELECT COUNT(*) AS count FROM push_logs").first<{ count: number }>();
    expect(logs?.count).toBe(9);
  });
});

describe("consistency", () => {
  it("parses Bark isArchive like the JSON API", async () => {
    const device = await subscribe(`${PUSH_HOST}/one`);
    const count = async () =>
      (await env.DB.prepare("SELECT COUNT(*) AS count FROM messages").first<{ count: number }>())?.count;

    await call(`/${device.deviceKey}/archived?isArchive=true`);
    expect(await count()).toBe(1);
    await call(`/${device.deviceKey}/transient?isArchive=0`);
    expect(await count()).toBe(1);
    await call(`/${device.deviceKey}/default`);
    expect(await count()).toBe(2);
  });

  it("lists only groups that still have unexpired messages", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    for (const group of ["old", "fresh"]) {
      await jsonCall("/api/send", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ body: group, group, ttl: 3600 }),
      });
    }
    await env.DB.prepare("UPDATE messages SET expires_at = ? WHERE group_name = 'old'")
      .bind(Date.now() - 1000)
      .run();
    const { body } = await jsonCall<{ groups: string[] }>("/api/messages", { headers: authHeaders() });
    expect(body.groups).toEqual(["fresh"]);
  });
});

describe("device API", () => {
  interface Inbox {
    messages: Array<{ id: string; body: string; group_name: string; read: number }>;
    groups: string[];
    unread: number;
  }

  function deviceHeaders(secret: string | undefined): Record<string, string> {
    return { Authorization: `Device ${secret}`, "Content-Type": "application/json" };
  }

  async function send(payload: Record<string, unknown>): Promise<string> {
    const { body } = await jsonCall<{ messageId: string }>("/api/send", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    return body.messageId;
  }

  async function inbox(secret: string | undefined, query = ""): Promise<Inbox> {
    const { status, body } = await jsonCall<Inbox>(`/api/me/messages${query}`, {
      headers: deviceHeaders(secret),
    });
    expect(status).toBe(200);
    return body;
  }

  it("requires the device secret and rejects the master key", async () => {
    const device = await subscribe(`${PUSH_HOST}/me`);
    expect(device.deviceSecret).toBeTruthy();

    const missing = await call("/api/me");
    expect(missing.status).toBe(401);
    const wrong = await call("/api/me", { headers: { Authorization: "Device not-the-secret" } });
    expect(wrong.status).toBe(401);
    const bearer = await call("/api/me/messages", { headers: authHeaders() });
    expect(bearer.status).toBe(401);
    const apiKey = await call("/api/me", { headers: { "X-API-Key": MASTER_KEY } });
    expect(apiKey.status).toBe(401);
    const asBearer = await call("/api/me", { headers: { Authorization: `Bearer ${device.deviceSecret}` } });
    expect(asBearer.status).toBe(401);

    const ok = await call("/api/me", { headers: deviceHeaders(device.deviceSecret) });
    expect(ok.status).toBe(200);

    // The device secret is not an admin credential, and /api/messages is not under /api/me.
    const admin = await call("/api/messages", { headers: deviceHeaders(device.deviceSecret) });
    expect(admin.status).toBe(401);
  });

  it("returns and updates only the device's own safe fields", async () => {
    const device = await subscribe(`${PUSH_HOST}/me`, { name: "Phone" });
    await putInGroups(device.id, ["vip"]);
    const headers = deviceHeaders(device.deviceSecret);

    const res = await call("/api/me", { headers });
    const text = await res.text();
    expect(text).not.toMatch(/secret|endpoint|p256dh/i);
    const me = (JSON.parse(text) as { device: Record<string, unknown> }).device;
    expect(me).toMatchObject({
      id: device.id,
      name: "Phone",
      deviceKey: device.deviceKey,
      group: "vip",
      groups: ["vip"],
      mutedGroups: [],
      pending: false,
    });

    const patched = await jsonCall<{ device: { name: string; mutedGroups: string[] } }>("/api/me", {
      method: "PATCH",
      headers,
      body: JSON.stringify({ name: "x".repeat(150), mutedGroups: [" noisy ", "noisy", "beta"] }),
    });
    expect(patched.status).toBe(200);
    expect(patched.body.device.name).toHaveLength(100);
    expect(patched.body.device.mutedGroups).toEqual(["noisy", "beta"]);

    for (const attempt of [
      { group: "admin" },
      { groups: ["admin"] },
      { disabled: true },
      { tags: ["x"] },
      { name: "ok", group: "x" },
    ]) {
      const denied = await call("/api/me", { method: "PATCH", headers, body: JSON.stringify(attempt) });
      expect(denied.status).toBe(400);
    }
    const row = await env.DB.prepare("SELECT disabled, name FROM devices WHERE id = ?")
      .bind(device.id)
      .first<{ disabled: number; name: string }>();
    expect(row).toMatchObject({ disabled: 0, name: "x".repeat(100) });
    const after = await jsonCall<{ device: { groups: string[] } }>("/api/me", { headers });
    expect(after.body.device.groups).toEqual(["vip"]);
  });

  it("does not let a pending device approve itself", async () => {
    await subscribe(`${PUSH_HOST}/first`, { anonymous: true });
    const pending = await subscribe(`${PUSH_HOST}/pending`, { anonymous: true });
    expect(pending.pending).toBe(true);

    const headers = deviceHeaders(pending.deviceSecret);
    const denied = await call("/api/me", { method: "PATCH", headers, body: JSON.stringify({ disabled: false }) });
    expect(denied.status).toBe(400);
    const me = await jsonCall<{ device: { pending: boolean } }>("/api/me", { headers });
    expect(me.body.device.pending).toBe(true);
  });

  it("scopes the inbox to messages actually sent to this device", async () => {
    const a = await subscribe(`${PUSH_HOST}/a`);
    const b = await subscribe(`${PUSH_HOST}/b`);

    await send({ body: "only b", deviceKeys: [b.deviceKey] });

    // A mutes "noisy": the push is skipped for A and must not show up in its inbox.
    await jsonCall("/api/me", {
      method: "PATCH",
      headers: deviceHeaders(a.deviceSecret),
      body: JSON.stringify({ mutedGroups: ["noisy"] }),
    });
    await send({ body: "noisy", group: "noisy" });

    // Failed deliveries are not in the inbox either.
    pushStatus.set(`${PUSH_HOST}/a`, 400);
    await send({ body: "failed for a" });
    pushStatus.clear();

    // Expired messages drop out.
    const expired = await send({ body: "expired", ttl: 3600 });
    await env.DB.prepare("UPDATE messages SET expires_at = ? WHERE id = ?").bind(Date.now() - 1000, expired).run();

    // Not archived: nothing to show.
    await send({ body: "transient", isArchive: false });

    await send({ body: "for everyone", group: "news" });

    const inboxA = await inbox(a.deviceSecret);
    expect(inboxA.messages.map((m) => m.body)).toEqual(["for everyone"]);
    expect(inboxA.groups).toEqual(["news"]);
    expect(inboxA.unread).toBe(1);

    const inboxB = await inbox(b.deviceSecret);
    expect(inboxB.messages.map((m) => m.body)).toEqual(["for everyone", "failed for a", "noisy", "only b"]);
    expect(inboxB.groups).toEqual(["default", "news", "noisy"]);
    expect(inboxB.unread).toBe(4);

    const filtered = await inbox(b.deviceSecret, "?group=noisy");
    expect(filtered.messages.map((m) => m.body)).toEqual(["noisy"]);

    // A message sent only to B is a 404 for A.
    const onlyB = inboxB.messages.find((m) => m.body === "only b")!;
    const peek = await call(`/api/me/messages/${onlyB.id}`, { headers: deviceHeaders(a.deviceSecret) });
    expect(peek.status).toBe(404);
    const readOther = await call(`/api/me/messages/${onlyB.id}/read`, {
      method: "POST",
      headers: deviceHeaders(a.deviceSecret),
    });
    expect(readOther.status).toBe(404);
    const detail = await jsonCall<{ message: { body: string } }>(`/api/me/messages/${onlyB.id}`, {
      headers: deviceHeaders(b.deviceSecret),
    });
    expect(detail.body.message.body).toBe("only b");
  });

  it("serves unread and groups from /api/me/summary and honours facets=0", async () => {
    const first = await subscribe(`${PUSH_HOST}/first`, { anonymous: true });
    const pending = await subscribe(`${PUSH_HOST}/pending`, { anonymous: true });
    await send({ body: "a", group: "alpha" });
    await send({ body: "b", group: "beta" });

    const summary = await jsonCall<{ success: boolean; unread: number; groups: string[] }>("/api/me/summary", {
      headers: deviceHeaders(first.deviceSecret),
    });
    expect(summary.status).toBe(200);
    expect(summary.body).toMatchObject({ success: true, unread: 2, groups: ["alpha", "beta"] });
    expect((await inbox(first.deviceSecret)).unread).toBe(summary.body.unread);

    const bare = await inbox(first.deviceSecret, "?facets=0");
    expect(bare.messages).toHaveLength(2);
    expect(bare).toMatchObject({ groups: [], unread: 0 });

    const empty = await jsonCall("/api/me/summary", { headers: deviceHeaders(pending.deviceSecret) });
    expect(empty.body).toMatchObject({ unread: 0, groups: [] });
    expect((await call("/api/me/summary", { headers: authHeaders() })).status).toBe(401);
  });

  it("shows a pending or disabled device an empty inbox", async () => {
    const first = await subscribe(`${PUSH_HOST}/first`, { anonymous: true });
    const pending = await subscribe(`${PUSH_HOST}/pending`, { anonymous: true });
    await send({ body: "hello" });
    const empty = await inbox(pending.deviceSecret);
    expect(empty).toMatchObject({ messages: [], groups: [], unread: 0 });

    // A device that is disabled after receiving messages no longer sees them.
    const id = (await inbox(first.deviceSecret)).messages[0].id;
    await jsonCall(`/api/devices/${first.id}`, {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify({ disabled: true }),
    });
    expect((await inbox(first.deviceSecret)).messages).toHaveLength(0);
    const detail = await call(`/api/me/messages/${id}`, { headers: deviceHeaders(first.deviceSecret) });
    expect(detail.status).toBe(404);
  });

  it("tracks read state per device, separately from the global flag", async () => {
    const a = await subscribe(`${PUSH_HOST}/a`);
    const b = await subscribe(`${PUSH_HOST}/b`);
    const first = await send({ body: "1" });
    await send({ body: "2" });

    const read = await jsonCall<{ unread: number }>(`/api/me/messages/${first}/read`, {
      method: "POST",
      headers: deviceHeaders(a.deviceSecret),
    });
    expect(read.body.unread).toBe(1);

    const inboxA = await inbox(a.deviceSecret);
    expect(inboxA.messages.find((m) => m.id === first)?.read).toBe(1);
    expect((await inbox(b.deviceSecret)).unread).toBe(2);

    const global = await jsonCall<{ unread: number; messages: Array<{ id: string; read: number }> }>(
      "/api/messages",
      { headers: authHeaders() }
    );
    expect(global.body.unread).toBe(2);
    expect(global.body.messages.find((m) => m.id === first)?.read).toBe(0);

    const all = await jsonCall<{ unread: number }>("/api/me/messages/read-all", {
      method: "POST",
      headers: deviceHeaders(b.deviceSecret),
    });
    expect(all.body.unread).toBe(0);
    expect((await inbox(b.deviceSecret)).messages.every((m) => m.read === 1)).toBe(true);
    expect((await inbox(a.deviceSecret)).unread).toBe(1);
  });

  it("marks a read message unread again, for this device only", async () => {
    const a = await subscribe(`${PUSH_HOST}/a`);
    const b = await subscribe(`${PUSH_HOST}/b`);
    const id = await send({ body: "again" });
    for (const device of [a, b]) {
      await call(`/api/me/messages/${id}/read`, { method: "POST", headers: deviceHeaders(device.deviceSecret) });
    }

    const unread = await jsonCall<{ unread: number }>(`/api/me/messages/${id}/unread`, {
      method: "POST",
      headers: deviceHeaders(a.deviceSecret),
    });
    expect(unread.status).toBe(200);
    expect(unread.body.unread).toBe(1);
    expect((await inbox(a.deviceSecret)).messages.find((m) => m.id === id)?.read).toBe(0);
    expect((await inbox(b.deviceSecret)).unread).toBe(0);

    const missing = await call("/api/me/messages/nope/unread", {
      method: "POST",
      headers: deviceHeaders(a.deviceSecret),
    });
    expect(missing.status).toBe(404);
  });

  it("hides a message for one device without deleting it", async () => {
    const a = await subscribe(`${PUSH_HOST}/a`);
    const b = await subscribe(`${PUSH_HOST}/b`);
    const id = await send({ body: "hide me" });

    const hidden = await jsonCall<{ unread: number }>(`/api/me/messages/${id}`, {
      method: "DELETE",
      headers: deviceHeaders(a.deviceSecret),
    });
    expect(hidden.status).toBe(200);
    expect(hidden.body.unread).toBe(0);

    expect((await inbox(a.deviceSecret)).messages).toHaveLength(0);
    expect((await inbox(b.deviceSecret)).messages.map((m) => m.id)).toEqual([id]);
    const detail = await call(`/api/me/messages/${id}`, { headers: deviceHeaders(a.deviceSecret) });
    expect(detail.status).toBe(404);
    const again = await call(`/api/me/messages/${id}`, { method: "DELETE", headers: deviceHeaders(a.deviceSecret) });
    expect(again.status).toBe(404);

    const global = await call(`/api/messages/${id}`, { headers: authHeaders() });
    expect(global.status).toBe(200);
  });

  it("never parses app page paths as Bark device keys", () => {
    for (const path of ["/me", "/admin", "/admin/devices", "/admin/messages/abc", "/messages/abc", "/send"]) {
      expect(parseBarkPath(path)).toBeNull();
    }
    expect(parseBarkPath("/abcdefghijklmnopqrstuv/hello")?.deviceKey).toBe("abcdefghijklmnopqrstuv");
  });
});

describe("admin stats", () => {
  it("counts devices and the last 24 hours of deliveries", async () => {
    await subscribe(`${PUSH_HOST}/first`, { anonymous: true });
    const muted = await subscribe(`${PUSH_HOST}/muted`);
    await subscribe(`${PUSH_HOST}/pending`, { anonymous: true });
    await jsonCall(`/api/devices/${muted.id}`, {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify({ mutedGroups: ["default"] }),
    });
    await jsonCall("/api/send", { method: "POST", headers: authHeaders(), body: JSON.stringify({ body: "x" }) });
    await env.DB.prepare(
      "INSERT INTO push_logs (device_id, status, created_at) VALUES ('old', 'failed', ?)"
    )
      .bind(Date.now() - 25 * 3600_000)
      .run();

    const unauthorized = await call("/api/admin/stats");
    expect(unauthorized.status).toBe(401);
    const { body } = await jsonCall<{
      devices: { total: number; disabled: number };
      last24h: { sent: number; failed: number; skipped: number };
    }>("/api/admin/stats", { headers: authHeaders() });
    expect(body.devices).toEqual({ total: 3, disabled: 1 });
    expect(body.last24h).toEqual({ sent: 1, failed: 0, skipped: 1 });
  });
});

describe("delivery logs", () => {
  interface LogsBody {
    logs: { id: number; device_id: string; status: string; created_at: number }[];
    nextCursor: string | null;
  }

  /** Inserts `count` logs; every pair shares a timestamp so pages must break ties by id. */
  async function seedLogs(count: number, row: (i: number) => { device: string; status: string }): Promise<void> {
    const base = Date.now() - 3600_000;
    for (let i = 0; i < count; i++) {
      const { device, status } = row(i);
      await env.DB.prepare("INSERT INTO push_logs (device_id, status, created_at) VALUES (?, ?, ?)")
        .bind(device, status, base + Math.floor(i / 2) * 1000)
        .run();
    }
  }

  async function allPages(query: string, limit: number): Promise<{ ids: number[]; pages: number }> {
    const ids: number[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const params = new URLSearchParams(query);
      params.set("limit", String(limit));
      if (cursor) params.set("cursor", cursor);
      const { status, body } = await jsonCall<LogsBody>(`/api/logs?${params}`, { headers: authHeaders() });
      expect(status).toBe(200);
      ids.push(...body.logs.map((l) => l.id));
      cursor = body.nextCursor;
      pages++;
    } while (cursor);
    return { ids, pages };
  }

  it("pages newest first without gaps or repeats, breaking timestamp ties by id", async () => {
    await seedLogs(7, () => ({ device: "d", status: "sent" }));
    const all = await env.DB.prepare("SELECT id FROM push_logs ORDER BY created_at DESC, id DESC").all<{ id: number }>();
    const { ids, pages } = await allPages("", 3);
    expect(ids).toEqual(all.results?.map((r) => r.id));
    expect(pages).toBe(3);
  });

  it("returns no cursor when the last page is exactly full", async () => {
    await seedLogs(4, () => ({ device: "d", status: "sent" }));
    const { body } = await jsonCall<LogsBody>("/api/logs?limit=4", { headers: authHeaders() });
    expect(body.logs).toHaveLength(4);
    expect(body.nextCursor).toBeNull();
  });

  it("filters by status, device and time range, and keeps the filter across pages", async () => {
    await seedLogs(12, (i) => ({ device: i % 3 === 0 ? "a" : "b", status: i % 2 === 0 ? "failed" : "sent" }));
    const rows = (await env.DB.prepare("SELECT * FROM push_logs").all<LogsBody["logs"][number]>()).results ?? [];

    const failed = await allPages("status=failed", 2);
    expect(failed.ids.sort()).toEqual(rows.filter((r) => r.status === "failed").map((r) => r.id).sort());

    const deviceA = await allPages("device=a&status=failed", 1);
    expect(deviceA.ids.sort()).toEqual(
      rows.filter((r) => r.device_id === "a" && r.status === "failed").map((r) => r.id).sort()
    );

    const since = rows[4]!.created_at;
    const until = rows[10]!.created_at;
    const ranged = await allPages(`since=${since}&until=${until}`, 5);
    expect(ranged.ids.sort()).toEqual(
      rows.filter((r) => r.created_at >= since && r.created_at < until).map((r) => r.id).sort()
    );
  });

  it("rejects an unknown status or a malformed cursor", async () => {
    const badStatus = await jsonCall("/api/logs?status=nope", { headers: authHeaders() });
    expect(badStatus.status).toBe(400);
    const badCursor = await jsonCall("/api/logs?cursor=not-a-cursor", { headers: authHeaders() });
    expect(badCursor.status).toBe(400);
  });
});

describe("message list paging", () => {
  interface ListBody {
    messages: { id: string; title: string; created_at: number }[];
    nextCursor: string | null;
  }

  /** Inserts archived messages; every pair shares a timestamp so pages must break ties by id. */
  async function seedMessages(titles: string[]): Promise<void> {
    const base = Date.now() - 3600_000;
    for (const [i, title] of titles.entries()) {
      await env.DB.prepare("INSERT INTO messages (id, title, body, created_at) VALUES (?, ?, ?, ?)")
        .bind(`m${String(i).padStart(3, "0")}`, title, `body ${i}`, base + Math.floor(i / 2) * 1000)
        .run();
    }
  }

  async function allPages(query: string, limit: number): Promise<string[]> {
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const params = new URLSearchParams(query);
      params.set("limit", String(limit));
      if (cursor) params.set("cursor", cursor);
      const { status, body } = await jsonCall<ListBody>(`/api/messages?${params}`, { headers: authHeaders() });
      expect(status).toBe(200);
      ids.push(...body.messages.map((m) => m.id));
      cursor = body.nextCursor;
    } while (cursor);
    return ids;
  }

  it("pages newest first without gaps or repeats", async () => {
    await seedMessages(Array.from({ length: 9 }, (_, i) => `t${i}`));
    const all = await env.DB.prepare("SELECT id FROM messages ORDER BY created_at DESC, id DESC").all<{ id: string }>();
    expect(await allPages("", 4)).toEqual(all.results?.map((r) => r.id));
  });

  it("searches title, subtitle and body, treating % and _ literally", async () => {
    await seedMessages(["Deploy finished", "deploy failed", "Disk 100% full", "Backup_ok", "Other"]);
    await env.DB.prepare("UPDATE messages SET subtitle = 'nightly deploy' WHERE title = 'Other'").run();
    expect((await allPages("q=DEPLOY", 2)).sort()).toEqual(["m000", "m001", "m004"]);
    expect(await allPages("q=100%25", 2)).toEqual(["m002"]);
    expect(await allPages("q=dep_oy", 2)).toEqual([]);
    expect(await allPages("q=body%203", 2)).toEqual(["m003"]);
  });

  it("filters by time range", async () => {
    await seedMessages(Array.from({ length: 8 }, (_, i) => `t${i}`));
    const rows = (await env.DB.prepare("SELECT id, created_at FROM messages").all<{ id: string; created_at: number }>())
      .results!;
    const since = rows.find((r) => r.id === "m002")!.created_at;
    const until = rows.find((r) => r.id === "m006")!.created_at;
    expect((await allPages(`since=${since}&until=${until}`, 3)).sort()).toEqual(["m002", "m003", "m004", "m005"]);
  });

  it("rejects a malformed cursor", async () => {
    const { status } = await jsonCall("/api/messages?cursor=nope", { headers: authHeaders() });
    expect(status).toBe(400);
  });
});

describe("scheduled list paging", () => {
  interface ScheduledBody {
    scheduled: { id: string; status: string; scheduledAt: number }[];
    nextCursor: string | null;
  }

  async function seedScheduled(count: number, status: (i: number) => string): Promise<void> {
    const base = Date.now() + 3600_000;
    for (let i = 0; i < count; i++) {
      await env.DB.prepare(
        "INSERT INTO scheduled (id, payload, scheduled_at, status, created_at) VALUES (?, '{}', ?, ?, ?)"
      )
        .bind(`s${String(i).padStart(3, "0")}`, base + Math.floor(i / 2) * 1000, status(i), Date.now())
        .run();
    }
  }

  async function allPages(query: string, limit: number): Promise<string[]> {
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const params = new URLSearchParams(query);
      params.set("limit", String(limit));
      if (cursor) params.set("cursor", cursor);
      const { status, body } = await jsonCall<ScheduledBody>(`/api/scheduled?${params}`, { headers: authHeaders() });
      expect(status).toBe(200);
      ids.push(...body.scheduled.map((r) => r.id));
      cursor = body.nextCursor;
    } while (cursor);
    return ids;
  }

  it("pages by scheduled time, latest first, without gaps or repeats", async () => {
    await seedScheduled(9, () => "pending");
    const all = await env.DB.prepare("SELECT id FROM scheduled ORDER BY scheduled_at DESC, id DESC").all<{ id: string }>();
    expect(await allPages("", 4)).toEqual(all.results?.map((r) => r.id));
  });

  it("filters by status across pages and rejects unknown statuses", async () => {
    await seedScheduled(10, (i) => (i % 3 === 0 ? "pending" : "sent"));
    expect((await allPages("status=pending", 2)).sort()).toEqual(["s000", "s003", "s006", "s009"]);
    const bad = await jsonCall("/api/scheduled?status=nope", { headers: authHeaders() });
    expect(bad.status).toBe(400);
  });
});

describe("retention cleanup", () => {
  const DAY = 24 * 3600_000;

  async function seed(): Promise<void> {
    const old = Date.now() - 40 * DAY;
    const recent = Date.now() - 2 * DAY;
    await env.DB.prepare("INSERT INTO messages (id, title, created_at) VALUES ('live', 'kept', ?)").bind(old).run();
    const log = (id: number, messageId: string | null, status: string, at: number) =>
      env.DB.prepare("INSERT INTO push_logs (id, message_id, device_id, status, created_at) VALUES (?, ?, 'd', ?, ?)")
        .bind(id, messageId, status, at)
        .run();
    await log(1, "live", "sent", old); // inbox entry of a live message: kept
    await log(2, "gone", "sent", old); // its message was deleted: pruned
    await log(3, "live", "failed", old); // old failure: pruned
    await log(4, "live", "skipped", old); // old skip: pruned
    await log(5, "live", "failed", recent); // recent: kept
    const job = (id: string, status: string, at: number, sentAt: number | null) =>
      env.DB.prepare(
        "INSERT INTO scheduled (id, payload, scheduled_at, status, created_at, sent_at) VALUES (?, '{}', ?, ?, ?, ?)"
      )
        .bind(id, at, status, at, sentAt)
        .run();
    await job("old-sent", "sent", old, old); // pruned
    await job("old-canceled", "canceled", old, null); // pruned
    await job("old-pending", "pending", old, null); // never pruned: still due
    await job("recent-failed", "failed", recent, recent); // kept
  }

  async function remaining(): Promise<{ logs: number[]; scheduled: string[] }> {
    const logs = await env.DB.prepare("SELECT id FROM push_logs ORDER BY id").all<{ id: number }>();
    const jobs = await env.DB.prepare("SELECT id FROM scheduled ORDER BY id").all<{ id: string }>();
    return { logs: logs.results!.map((r) => r.id), scheduled: jobs.results!.map((r) => r.id) };
  }

  it("prunes old logs no inbox shows and old finished scheduled pushes", async () => {
    await seed();
    const result = await runCleanup(env as unknown as Env);
    expect(result).toMatchObject({ logs: 3, scheduled: 2 });
    expect(await remaining()).toEqual({ logs: [1, 5], scheduled: ["old-pending", "recent-failed"] });
  });

  it("keeps everything when RETENTION_DAYS is 0, and honours a shorter window", async () => {
    await seed();
    await runCleanup({ ...(env as unknown as Env), RETENTION_DAYS: "0" });
    expect((await remaining()).logs).toHaveLength(5);

    await runCleanup({ ...(env as unknown as Env), RETENTION_DAYS: "1" });
    expect(await remaining()).toEqual({ logs: [1], scheduled: ["old-pending"] });
  });
});

describe("device activity", () => {
  const DAY = 24 * 3600_000;
  const lastSeen = async (id: string) =>
    (await env.DB.prepare("SELECT last_seen_at FROM devices WHERE id = ?").bind(id).first<{ last_seen_at: number | null }>())
      ?.last_seen_at;
  const setLastSeen = (id: string, at: number | null) =>
    env.DB.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").bind(at, id).run();

  it("records a device-secret request, at most once an hour", async () => {
    const me = await subscribe(`${PUSH_HOST}/active`);
    const headers = { Authorization: `Device ${me.deviceSecret}` };

    // Seen 30 minutes ago: an inbox fetch does not rewrite it.
    const recent = Date.now() - 30 * 60_000;
    await setLastSeen(me.id, recent);
    expect((await call("/api/me/messages", { headers })).status).toBe(200);
    expect(await lastSeen(me.id)).toBe(recent);

    // Seen two hours ago: the next request updates it.
    await setLastSeen(me.id, Date.now() - 2 * 3600_000);
    const before = Date.now();
    expect((await call("/api/me", { headers })).status).toBe(200);
    expect(await lastSeen(me.id)).toBeGreaterThanOrEqual(before);

    // Never recorded: the first request does.
    await setLastSeen(me.id, null);
    expect((await call("/api/me/seen", { method: "POST", headers })).status).toBe(204);
    expect(await lastSeen(me.id)).toBeGreaterThanOrEqual(before);
  });

  it("does not count admin requests or a wrong secret", async () => {
    const me = await subscribe(`${PUSH_HOST}/admin-only`);
    await setLastSeen(me.id, 1);
    expect((await call("/api/devices", { headers: authHeaders() })).status).toBe(200);
    expect((await call("/api/me", { headers: { Authorization: "Device wrong" } })).status).toBe(401);
    expect(await lastSeen(me.id)).toBe(1);
  });

  it("prunes devices silent for DEVICE_INACTIVE_DAYS", async () => {
    const active = await subscribe(`${PUSH_HOST}/p-active`);
    const silent = await subscribe(`${PUSH_HOST}/p-silent`);
    const legacy = await subscribe(`${PUSH_HOST}/p-legacy`);
    const legacyOld = await subscribe(`${PUSH_HOST}/p-legacy-old`);
    await setLastSeen(active.id, Date.now() - 2 * DAY);
    await setLastSeen(silent.id, Date.now() - 40 * DAY);
    // No last_seen_at: falls back to updated_at, so a recently updated device is kept.
    await env.DB.prepare("UPDATE devices SET last_seen_at = NULL, updated_at = ?, created_at = ? WHERE id = ?")
      .bind(Date.now() - DAY / 2, Date.now() - 400 * DAY, legacy.id)
      .run();
    await env.DB.prepare("UPDATE devices SET last_seen_at = NULL, updated_at = ?, created_at = ? WHERE id = ?")
      .bind(Date.now() - 50 * DAY, Date.now() - 400 * DAY, legacyOld.id)
      .run();

    // "0" turns pruning off.
    expect((await runCleanup({ ...(env as unknown as Env), DEVICE_INACTIVE_DAYS: "0" })).devices).toBe(0);
    expect(await deviceCount()).toBe(4);

    const result = await runCleanup(env as unknown as Env);
    expect(result.devices).toBe(2);
    const ids = await env.DB.prepare("SELECT id FROM devices ORDER BY id").all<{ id: string }>();
    expect(ids.results!.map((r) => r.id).sort()).toEqual([active.id, legacy.id].sort());

    // A shorter window takes the device seen two days ago too.
    expect((await runCleanup({ ...(env as unknown as Env), DEVICE_INACTIVE_DAYS: "1" })).devices).toBe(1);
    expect(await deviceCount()).toBe(1);
  });
});

describe("device inbox paging", () => {
  const device = (secret: string | undefined) => ({ Authorization: `Device ${secret}` });

  it("pages with a cursor without skipping messages that share a timestamp", async () => {
    const me = await subscribe(`${PUSH_HOST}/inbox-paging`);
    const at = Date.now() - 3600_000;
    // Seven messages in three timestamp clusters: `before=` alone would skip the rest of a cluster.
    for (let i = 0; i < 7; i++) {
      const id = `inbox${i}`;
      await env.DB.prepare("INSERT INTO messages (id, title, created_at) VALUES (?, ?, ?)")
        .bind(id, id, at + Math.floor(i / 3) * 1000)
        .run();
      await env.DB.prepare("INSERT INTO push_logs (message_id, device_id, status, created_at) VALUES (?, ?, 'sent', ?)")
        .bind(id, me.id, at)
        .run();
    }

    const ids: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string = `?limit=2${cursor ? `&cursor=${cursor}` : ""}`;
      const res: { status: number; body: { messages: { id: string }[]; nextCursor: string | null } } =
        await jsonCall(`/api/me/messages${query}`, { headers: device(me.deviceSecret) });
      const { status, body } = res;
      expect(status).toBe(200);
      ids.push(...body.messages.map((m) => m.id));
      cursor = body.nextCursor;
      pages++;
    } while (cursor);

    expect(ids).toEqual(["inbox6", "inbox5", "inbox4", "inbox3", "inbox2", "inbox1", "inbox0"]);
    expect(pages).toBe(4);

    const bad = await call("/api/me/messages?cursor=nope", { headers: device(me.deviceSecret) });
    expect(bad.status).toBe(400);
  });
});
