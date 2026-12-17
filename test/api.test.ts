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
import {
  ORIGIN, PUSH_HOST, authHeaders, callWorker, deviceHeaders, jsonCall, resetTables, stubPushFetch, subscribeTestDevice,
} from "./worker-helpers";

const pushStatus = new Map<string, number>();
const admin = authHeaders();
const subscribe = subscribeTestDevice;
const sendMsg = (body: Record<string, unknown>, headers: Record<string, string> = admin) =>
  jsonCall<{ messageId: string; sent: number; total: number; failed: number; skipped: number; scheduled: boolean; id: string }>(
    "/api/send",
    { method: "POST", headers, body: JSON.stringify(body) },
  );
const deviceCount = async () =>
  (await env.DB.prepare("SELECT COUNT(*) AS count FROM devices").first<{ count: number }>())?.count ?? 0;

beforeAll(() => stubPushFetch((url) => new Response(null, { status: pushStatus.get(url) ?? 201 })));
afterAll(() => vi.unstubAllGlobals());
beforeEach(async () => {
  pushStatus.clear();
  await resetTables(["devices", "messages", "push_logs", "scheduled", "api_tokens", "delivery_budgets"]);
  await resetGroups();
});

describe("subscription", () => {
  it("answers 400, not 500, for a body that is not a JSON object", async () => {
    for (const body of ["{not json", "null"]) {
      expect((await jsonCall("/api/subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body })).status).toBe(400);
      expect((await jsonCall("/api/devices/any", { method: "PATCH", headers: admin, body })).status).toBe(400);
    }
  });

  it("registers a device and returns a stable device key", async () => {
    const first = await subscribe(`${PUSH_HOST}/device-1`, { userId: "user-1" });
    expect(first.deviceKey).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(first.group).toBe("default");
    expect(first.deviceSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // Re-subscribing keeps deviceKey and does not reissue deviceSecret.
    const second = await subscribe(`${PUSH_HOST}/device-1`, { userId: "user-1", deviceSecret: first.deviceSecret });
    expect(second.id).toBe(first.id);
    expect(second.deviceKey).toBe(first.deviceKey);
    expect(second.deviceSecret).toBeUndefined();
  });

  it("requires proof to change subscriptions and rejects untrusted destinations", async () => {
    const endpoint = PUSH_HOST + "/proof";
    const device = await subscribe(endpoint);
    const register = (url: string) => jsonCall("/api/subscribe", { method: "POST", body: JSON.stringify({
      endpoint: url, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth }, name: "stranger",
    }) });
    expect((await register(endpoint)).status).toBe(401);
    expect((await register("https://untrusted.invalid/push")).status).toBe(400);
    expect((await callWorker("/api/me", { headers: deviceHeaders(device.deviceSecret) })).status).toBe(200);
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
    ).bind(endpoint, now, now).run();

    const res = await subscribe(endpoint);
    expect(res).toMatchObject({ id: "legacyId123", deviceKey: "legacyDeviceKey1234567", pending: false });
    expect(res.deviceSecret).toBeTruthy();
  });

  it("does not let another device's deviceKey or userId take over a device", async () => {
    const victim = await subscribe(`${PUSH_HOST}/victim`, { userId: "victim-user" });
    for (const attempt of [{ deviceKey: victim.deviceKey }, { userId: "victim-user" }]) {
      const attacker = await subscribe(`${PUSH_HOST}/attacker-${Object.keys(attempt)[0]}`, { ...attempt, anonymous: true });
      expect(attacker.id).not.toBe(victim.id);
      expect(attacker.deviceKey).not.toBe(victim.deviceKey);
      expect(attacker.pending).toBe(true);
    }
    expect((await env.DB.prepare("SELECT endpoint FROM devices WHERE id = ?").bind(victim.id).first<{ endpoint: string }>())?.endpoint).toBe(`${PUSH_HOST}/victim`);
  });

  it("rebinds a rotated endpoint only with the correct device secret", async () => {
    const original = await subscribe(`${PUSH_HOST}/old-endpoint`, { anonymous: true });
    expect(original.pending).toBe(false);

    const rotated = await subscribe(`${PUSH_HOST}/new-endpoint`, { deviceSecret: original.deviceSecret, anonymous: true });
    expect(rotated.id).toBe(original.id);
    expect(rotated.deviceKey).toBe(original.deviceKey);
    expect(rotated.pending).toBe(false);
    expect(rotated.deviceSecret).toBeUndefined();
    expect((await env.DB.prepare("SELECT endpoint FROM devices WHERE id = ?").bind(original.id).first<{ endpoint: string }>())?.endpoint).toBe(`${PUSH_HOST}/new-endpoint`);

    const wrong = await subscribe(`${PUSH_HOST}/other-endpoint`, { deviceSecret: "not-the-secret", anonymous: true });
    expect(wrong.id).not.toBe(original.id);
    expect(wrong.deviceKey).not.toBe(original.deviceKey);
    expect(wrong.pending).toBe(true);
    expect(await deviceCount()).toBe(2);
  });

  it("rebinds a reinstalled app to its old device by the install cookie", async () => {
    const installId = "i".repeat(43);
    const original = await subscribe(`${PUSH_HOST}/first-install`, { installId, anonymous: true });
    await putInGroups(original.id, ["vip"]);

    const reinstall = await subscribe(`${PUSH_HOST}/second-install`, { installId, anonymous: true });
    expect(reinstall).toMatchObject({ id: original.id, deviceKey: original.deviceKey, pending: false, group: "vip" });
    expect(await deviceCount()).toBe(1);
    expect((await env.DB.prepare("SELECT endpoint FROM devices WHERE id = ?").bind(original.id).first<{ endpoint: string }>())?.endpoint).toBe(`${PUSH_HOST}/second-install`);
    const groups = await env.DB.prepare(
      "SELECT g.name FROM device_groups dg JOIN groups g ON g.id = dg.group_id WHERE dg.device_id = ? ORDER BY g.name"
    ).bind(original.id).all<{ name: string }>();
    expect(groups.results.map((g) => g.name)).toEqual(["vip"]);

    expect(reinstall.deviceSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(reinstall.deviceSecret).not.toBe(original.deviceSecret);
    expect((await callWorker("/api/me", { headers: { Authorization: `Device ${original.deviceSecret}` } })).status).toBe(401);
    expect((await callWorker("/api/me", { headers: { Authorization: `Device ${reinstall.deviceSecret}` } })).status).toBe(200);
  });

  it("does not rebind with another or a malformed install cookie", async () => {
    const original = await subscribe(`${PUSH_HOST}/mine`, { installId: "a".repeat(43), anonymous: true });
    for (const installId of ["b".repeat(43), "a".repeat(42)]) {
      const other = await subscribe(`${PUSH_HOST}/other-${installId.length}-${installId[0]}`, { installId, anonymous: true });
      expect(other.id).not.toBe(original.id);
      expect(other.pending).toBe(true);
    }
    expect(await deviceCount()).toBe(3);
  });

  it("never exposes the secret or install hash", async () => {
    await subscribe(`${PUSH_HOST}/one`, { installId: "c".repeat(43) });
    const text = await (await callWorker("/api/devices", { headers: admin })).text();
    expect(text).not.toMatch(/secret/i);
    expect(text).not.toMatch(/install/i);
  });
});

describe("install cookie", () => {
  const page = () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html; charset=utf-8" } });

  it("sets a new HttpOnly install id on a page load", () => {
    const res = withInstallCookie(new Request(`${ORIGIN}/`), page());
    expect(res.headers.get("Set-Cookie")).toMatch(/^bb\.install=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=34560000; HttpOnly; SameSite=Lax; Secure$/);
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
    expect(withInstallCookie(new Request(`${ORIGIN}/`, { method: "POST" }), page()).headers.get("Set-Cookie")).toBeNull();
  });
});

describe("registration approval", () => {
  it("auto-approves the first device and leaves later anonymous devices pending", async () => {
    expect((await subscribe(`${PUSH_HOST}/first`, { anonymous: true })).pending).toBe(false);
    const second = await subscribe(`${PUSH_HOST}/second`, { anonymous: true });
    expect(second.pending).toBe(true);
    expect((await sendMsg({ body: "all" })).body.total).toBe(1);
    expect((await callWorker(`/${second.deviceKey}/hello`)).status).toBe(404);
    expect((await subscribe(`${PUSH_HOST}/second`, { anonymous: true, deviceSecret: second.deviceSecret })).pending).toBe(true);

    await jsonCall(`/api/devices/${second.id}`, { method: "PATCH", headers: admin, body: JSON.stringify({ disabled: false }) });
    expect((await subscribe(`${PUSH_HOST}/second`, { anonymous: true, deviceSecret: second.deviceSecret })).pending).toBe(false);
  });

  it("approves a subscribe that carries the master key", async () => {
    await subscribe(`${PUSH_HOST}/first`, { anonymous: true });
    expect((await subscribe(`${PUSH_HOST}/admin`)).pending).toBe(false);
  });

  it("treats an invalid master key as an anonymous (pending) subscribe", async () => {
    await subscribe(`${PUSH_HOST}/first`, { anonymous: true });
    const { status, body } = await jsonCall<{ pending: boolean }>("/api/subscribe", {
      method: "POST",
      headers: { Authorization: "Bearer wrong", "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: `${PUSH_HOST}/wrong-key`, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }),
    });
    expect(status).toBe(200);
    expect(body.pending).toBe(true);
  });

  it("approves everyone when OPEN_REGISTRATION is true", async () => {
    await subscribe(`${PUSH_HOST}/first`, { anonymous: true });
    expect((await subscribe(`${PUSH_HOST}/open`, { anonymous: true }, { OPEN_REGISTRATION: "true" })).pending).toBe(false);
  });
});

describe("vapid keys", () => {
  async function generatePair(): Promise<{ jwk: JsonWebKey; rawPrivate: string; rawPublic: string }> {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
    const pub = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
    return { jwk, rawPrivate: jwk.d!, rawPublic: b64url(pub) };
  }

  it("accepts both the JWK and the base64url raw format", async () => {
    const { jwk, rawPrivate, rawPublic } = await generatePair();
    expect(parseVapidPrivateKey(JSON.stringify(jwk), rawPublic).d).toBe(jwk.d);
    expect(parseVapidPrivateKey(rawPrivate, rawPublic)).toEqual({ kty: "EC", crv: "P-256", d: jwk.d, x: jwk.x, y: jwk.y });
  });

  it("rejects malformed keys with a readable error", async () => {
    const { rawPublic } = await generatePair();
    for (const [priv, pub] of [["{not json", rawPublic], ["abc", rawPublic], [b64url(new Uint8Array(32)), "short"]] as const) {
      expect(() => parseVapidPrivateKey(priv, pub)).toThrow(VapidKeyError);
    }
  });

  it("delivers with raw base64url keys and reports a bad key as a clear error", async () => {
    const { rawPrivate, rawPublic } = await generatePair();
    await subscribe(`${PUSH_HOST}/raw`);

    const ok = await jsonCall<{ sent: number }>("/api/send", {
      method: "POST", headers: admin, body: JSON.stringify({ body: "raw keys" }),
    }, { VAPID_PRIVATE_KEY: rawPrivate, VAPID_PUBLIC_KEY: rawPublic });
    expect(ok.status).toBe(200);
    expect(ok.body.sent).toBe(1);

    const bad = await jsonCall<{ error: string }>("/api/send", {
      method: "POST", headers: admin, body: JSON.stringify({ body: "bad key" }),
    }, { VAPID_PRIVATE_KEY: "{oops" });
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
    expect(b64url(b64urlDecode(a.body.publicKey).slice(1, 33))).toBe(parseVapidPrivateKey(stored!, "").x);

    await subscribe(`${PUSH_HOST}/generated`);
    const sent = await jsonCall<{ sent: number }>("/api/send", { method: "POST", headers: admin, body: JSON.stringify({ body: "generated keys" }) }, noKeys);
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
    expect((await callWorker("/api/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: "hi" }) })).status).toBe(401);
    expect((await callWorker("/api/devices", { headers: { Authorization: "Bearer nope" } })).status).toBe(401);
    expect((await callWorker("/api/devices", { headers: admin })).status).toBe(200);
  });

  it("allows a device key to send only to itself", async () => {
    const a = await subscribe(`${PUSH_HOST}/a`, { userId: "a" });
    await subscribe(`${PUSH_HOST}/b`, { userId: "b" });
    const res = await jsonCall<{ code: number; data: { sent: number; total: number } }>(`/${a.deviceKey}/hello`);
    expect(res.status).toBe(200);
    expect(res.body.code).toBe(200);
    expect(res.body.data).toMatchObject({ sent: 1, total: 1 });
    const logs = await env.DB.prepare("SELECT device_id FROM push_logs").all<{ device_id: string }>();
    expect(logs.results?.every((row) => row.device_id === a.id)).toBe(true);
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
    const { body } = await sendMsg({ title: "Hi", body: "everyone" });
    expect(body).toMatchObject({ sent: 2, failed: 0, total: 2 });
  });

  it("targets a device group", async () => {
    const vip = await subscribe(`${PUSH_HOST}/vip`, { userId: "vip" });
    const beta = await subscribe(`${PUSH_HOST}/beta`, { userId: "beta" });
    await putInGroups(vip.id, ["vip"]);
    await putInGroups(beta.id, ["beta"]);
    expect((await sendMsg({ body: "vip only", toGroup: "vip" })).body).toMatchObject({ total: 1, sent: 1 });
  });

  it("requires the master key for /push with device_keys", async () => {
    const a = await subscribe(`${PUSH_HOST}/a`, { userId: "a" });
    const b = await subscribe(`${PUSH_HOST}/b`, { userId: "b" });
    const body = JSON.stringify({ device_keys: [a.deviceKey, b.deviceKey], body: "bulk" });
    expect((await callWorker("/push", { method: "POST", headers: { "Content-Type": "application/json" }, body })).status).toBe(401);
    expect((await jsonCall<{ data: { sent: number } }>("/push", { method: "POST", headers: admin, body })).body.data.sent).toBe(2);
  });

  it("accepts a single device_key on /push without the master key", async () => {
    const a = await subscribe(`${PUSH_HOST}/a`, { userId: "a" });
    const res = await jsonCall<{ code: number; data: { sent: number } }>("/push", {
      method: "POST", headers: { "Content-Type": "application/json" },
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
      const send = await jsonCall<{ error: string }>("/api/send", { method: "POST", headers: admin, body: JSON.stringify(payload) });
      expect(send.status).toBe(400);
      expect(send.body.error).toBe("title or body is required");
    }
    const schedule = await jsonCall<{ error: string }>("/api/schedule", { method: "POST", headers: admin, body: JSON.stringify({ scheduledAt: Date.now() + 60_000 }) });
    expect(schedule.status).toBe(400);
    expect(schedule.body.error).toBe("title or body is required");
    for (const table of ["messages", "push_logs", "scheduled"]) {
      expect(await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first<number>("count")).toBe(0);
    }
  });

  it("accepts a title, subtitle or Markdown body alone, and a delete with only an id", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    for (const payload of [{ title: "T" }, { subtitle: "S" }, { markdown: "**m**" }, { delete: true, id: "x" }]) {
      expect((await callWorker("/api/send", { method: "POST", headers: admin, body: JSON.stringify(payload) })).status).toBe(200);
    }
  });

  it("sends an empty Bark push with the body \"Empty Message\", like Bark", async () => {
    const device = await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    const res = await jsonCall<{ code: number; data: { sent: number } }>(`/${device.deviceKey}`);
    expect(res.body.code).toBe(200);
    expect(res.body.data.sent).toBe(1);
    expect(await env.DB.prepare("SELECT body FROM messages").first<string>("body")).toBe("Empty Message");
  });
});

describe("message center", () => {
  it("archives messages and dedupes by notification id", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    for (const body of ["v1", "v2"]) await sendMsg({ body, id: "deploy-1" });
    const { body } = await jsonCall<{ messages: Array<{ id: string; notif_id: string }> }>("/api/messages", { headers: admin });
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].notif_id).toBe("deploy-1");
  });

  it("keeps the title on delivery logs after the message is replaced", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    for (const title of ["first", "second"]) await sendMsg({ title, body: "x", id: "deploy-1" });
    const { body } = await jsonCall<{ logs: Array<{ title: string | null; message_title: string | null }> }>("/api/logs", { headers: admin });
    expect(body.logs.map((l) => [l.title, l.message_title])).toEqual([["second", "second"], ["first", null]]);
  });

  it("deletes history with the Bark delete command", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    await sendMsg({ body: "temp", id: "temp-1" });
    expect((await sendMsg({ delete: true, id: "temp-1" })).body.sent).toBe(1);
    expect((await jsonCall<{ messages: unknown[] }>("/api/messages", { headers: admin })).body.messages).toHaveLength(0);
  });

  it("expires messages and cleans them up", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    await sendMsg({ body: "ephemeral", ttl: 3600 });
    await env.DB.prepare("UPDATE messages SET expires_at = ?").bind(Date.now() - 1000).run();
    expect((await runCleanup(env as unknown as Env)).messages).toBe(1);
    expect((await jsonCall<{ messages: unknown[] }>("/api/messages", { headers: admin })).body.messages).toHaveLength(0);
  });

  it("tracks unread counts and marks messages read", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    await sendMsg({ body: "1" });
    await sendMsg({ body: "2" });
    const list = await jsonCall<{ unread: number; messages: Array<{ id: string }> }>("/api/messages", { headers: admin });
    expect(list.body.unread).toBe(2);
    await jsonCall(`/api/messages/${list.body.messages[0].id}/read`, { method: "POST", headers: admin });
    expect((await jsonCall<{ unread: number }>("/api/messages", { headers: admin })).body.unread).toBe(1);
  });
});

describe("reliability", () => {
  it("skips muted groups", async () => {
    const device = await subscribe(`${PUSH_HOST}/muted`, { userId: "muted" });
    await jsonCall(`/api/devices/${device.id}`, { method: "PATCH", headers: admin, body: JSON.stringify({ mutedGroups: ["beta"] }) });
    expect((await sendMsg({ body: "muted", group: "beta" })).body).toMatchObject({ sent: 0, skipped: 1 });
  });

  it("removes devices whose subscription is gone (410)", async () => {
    await subscribe(`${PUSH_HOST}/gone`, { userId: "gone" });
    pushStatus.set(`${PUSH_HOST}/gone`, 410);
    expect((await sendMsg({ body: "dead" })).body.failed).toBe(1);
    expect((await jsonCall<{ devices: unknown[] }>("/api/devices", { headers: admin })).body.devices).toHaveLength(0);
  });

  it("delivers due scheduled pushes via the cron path", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    expect((await sendMsg({ body: "later", scheduledAt: Date.now() + 60_000 })).body.scheduled).toBe(true);
    expect((await runDueScheduled(env as unknown as Env, Date.now() + 120_000)).sent).toBe(1);
    expect((await jsonCall<{ scheduled: Array<{ status: string }> }>("/api/scheduled", { headers: admin })).body.scheduled[0].status).toBe("sent");
  });

  it("stores encrypted payloads without exposing plaintext", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    expect((await sendMsg({ ciphertext: "AAAA", iv: "1234567890123456", title: "secret" })).body.sent).toBe(1);
    expect(await env.DB.prepare("SELECT encrypted, ciphertext, title FROM messages").first()).toEqual({ encrypted: 1, ciphertext: "AAAA", title: "" });
  });
});

async function scheduledTarget() {
  const rows = await env.DB.prepare("SELECT notification_identity FROM devices").all<{ notification_identity: string }>();
  return { sender: "master", identities: rows.results.map(r => r.notification_identity) };
}

describe("delivery boundaries", () => {
  it("separates replacement and deletion by target and protects questions", async () => {
    const a = await subscribe(PUSH_HOST + "/a");
    const c = await subscribe(PUSH_HOST + "/c");
    const one = { id: "shared", deviceKeys: [a.deviceKey], body: "A" };
    const first = await sendMsg(one);
    const question = await sendMsg({ ...one, choices: ["allow", "reject"] });
    await sendMsg({ ...one, deviceKeys: [c.deviceKey], body: "C" });
    await sendMsg({ id: "shared", delete: true, deviceKeys: [c.deviceKey] });
    const rows = await env.DB.prepare("SELECT id FROM messages ORDER BY rowid").all<{ id: string }>();
    expect(rows.results.map(r => r.id)).toEqual([first.body.messageId, question.body.messageId]);
  });

  it("does not expand pending work to late devices", async () => {
    await subscribe(PUSH_HOST + "/first");
    const at = Date.now() + 60000;
    await sendMsg({ body: "now", scheduledAt: at, choices: ["yes", "no"], toGroup: "default", allowMultiple: true });
    const late = await subscribe(PUSH_HOST + "/late");
    expect(await runDueScheduled(env as unknown as Env, at + 1)).toEqual({ sent: 1, failed: 0 });
    expect(await env.DB.prepare("SELECT COUNT(*) FROM push_logs WHERE device_id = ?").bind(late.id).first("COUNT(*)")).toBe(0);
  });

  it("reserves fan-out atomically and never partially sends an over-budget question", async () => {
    const a = await subscribe(PUSH_HOST + "/quota-a");
    const c = await subscribe(PUSH_HOST + "/quota-c");
    const now = Date.now();
    const spy = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      await env.DB.prepare("INSERT INTO delivery_budgets VALUES (?, ?, 29)").bind("device:" + a.id, Math.floor(now/60000)).run();
      const ask = () => sendMsg({ choices: ["deny", "allow"], body: "decide", allowMultiple: true, deviceKeys: [a.deviceKey, c.deviceKey] });
      const results = await Promise.all([ask(), ask()]);
      expect(results.map(r => r.status).sort()).toEqual([200, 429]);
      expect(await env.DB.prepare("SELECT used FROM delivery_budgets WHERE bucket = ?").bind("device:" + c.id).first("used")).toBe(1);
      expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM push_logs").first("n")).toBe(2);
    } finally { spy.mockRestore(); }
  });
});

describe("scheduled cron wiring", () => {
  it("runs the every-minute cron through the worker scheduled handler", async () => {
    await subscribe(`${PUSH_HOST}/one`, { userId: "one" });
    await env.DB.prepare("INSERT INTO scheduled (id, payload, scheduled_at, status, created_at) VALUES ('job-1', ?, ?, 'pending', ?)")
      .bind(JSON.stringify({ input: { title: "cron", subtitle: "", body: "hello", markdown: false, group: "default", level: "active", isArchive: true }, target: await scheduledTarget() }), Date.now() - 1000, Date.now())
      .run();
    const ctx = createExecutionContext();
    await worker.scheduled!({ cron: "* * * * *" } as ScheduledController, env as unknown as Env, ctx);
    await waitOnExecutionContext(ctx);
    expect(await env.DB.prepare("SELECT status FROM scheduled WHERE id = 'job-1'").first("status")).toBe("sent");
  });
});

const messageInput = (overrides: Partial<MessageInput> = {}): MessageInput => ({
  title: "T", subtitle: "", body: "hello", markdown: false, group: "default", level: "active", isArchive: true, ...overrides,
});

async function insertScheduledRow(id: string, options: { status?: string; sentAt?: number | null; input?: MessageInput } = {}) {
  await env.DB.prepare("INSERT INTO scheduled (id, payload, scheduled_at, status, created_at, sent_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, JSON.stringify({ input: options.input ?? messageInput(), target: await scheduledTarget() }), Date.now() - 1000, options.status ?? "pending", Date.now(), options.sentAt ?? null)
    .run();
}

const scheduledRow = (id: string) => env.DB.prepare("SELECT status, error FROM scheduled WHERE id = ?").bind(id).first<{ status: string; error: string | null }>();

function scriptedPush(...responses: Array<() => Response>) {
  const state = { calls: 0, sleeps: [] as number[] };
  const fetchImpl = (async () => { const next = responses[Math.min(state.calls, responses.length - 1)]; state.calls++; return next(); }) as unknown as typeof fetch;
  return { state, options: { fetchImpl, sleep: async (ms: number) => { state.sleeps.push(ms); } } };
}
const status = (code: number, headers: Record<string, string> = {}) => () =>
  new Response(code === 204 ? null : "push service says no", { status: code, headers });
const lastLog = () => env.DB.prepare("SELECT status, http_status, error FROM push_logs ORDER BY id DESC LIMIT 1").first<{ status: string; http_status: number | null; error: string | null }>();

function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.length; }
  return out;
}

/** Browser-side push subscription key pair so tests can decrypt pushed aesgcm payloads. */
async function createReceiver() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const publicRaw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const payloads: Array<Record<string, unknown>> = [];

  async function decrypt(body: ArrayBuffer, headers: HeadersInit): Promise<Record<string, unknown>> {
    const h = new Headers(headers);
    const enc = new TextEncoder();
    const salt = b64urlDecode(/salt=([^;,]+)/.exec(h.get("Encryption") ?? "")![1]);
    const serverPublic = b64urlDecode(/dh=([^;,]+)/.exec(h.get("Crypto-Key") ?? "")![1]);
    const serverKey = await crypto.subtle.importKey("raw", serverPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: serverKey }, pair.privateKey, 256);
    const sharedKey = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveBits"]);
    const prk = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: auth, info: enc.encode("Content-Encoding: auth\0") }, sharedKey, 256);
    const prkKey = await crypto.subtle.importKey("raw", prk, "HKDF", false, ["deriveBits"]);
    const context = concatBytes(enc.encode("P-256\0"), new Uint8Array([0, publicRaw.length]), publicRaw, new Uint8Array([0, serverPublic.length]), serverPublic);
    const derive = (label: string, bits: number) => crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: concatBytes(enc.encode(label), context) }, prkKey, bits);
    const cek = await crypto.subtle.importKey("raw", await derive("Content-Encoding: aesgcm\0", 128), "AES-GCM", false, ["decrypt"]);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: await derive("Content-Encoding: nonce\0", 96) }, cek, body));
    return JSON.parse(new TextDecoder().decode(plain.slice(2 + ((plain[0] << 8) | plain[1]))));
  }

  const fetchImpl = (async (_: RequestInfo | URL, init?: RequestInit) => {
    payloads.push(await decrypt(init!.body as ArrayBuffer, init!.headers!));
    return new Response(null, { status: 201 });
  }) as unknown as typeof fetch;

  return { keys: { p256dh: b64url(publicRaw), auth: b64url(auth) }, payloads, fetchImpl };
}

describe("scheduled claims", () => {
  it.each(["sent", "failed"] as const)("completes sending -> %s once", async (s) => {
    await insertScheduledRow("job-complete", { status: "sending", sentAt: Date.now() });
    expect(await completeScheduled(env.DB, "job-complete", s, "result")).toBe(true);
    const before = await scheduledRow("job-complete");
    expect(before).toEqual({ status: s, error: "result" });
    expect(await completeScheduled(env.DB, "job-complete", "failed", "late")).toBe(false);
    expect(await scheduledRow("job-complete")).toEqual(before);
  });

  it.each(["pending", "canceled", "sent", "failed"])("cannot complete a %s row", async (s) => {
    await insertScheduledRow("job-terminal", { status: s });
    const before = await env.DB.prepare("SELECT * FROM scheduled WHERE id = 'job-terminal'").first();
    await completeScheduled(env.DB, "job-terminal", "sent");
    expect(await env.DB.prepare("SELECT * FROM scheduled WHERE id = 'job-terminal'").first()).toEqual(before);
  });

  it.each([201, 400])("does not revive a stale-cleaned row or count a late %i delivery as completed", async (code) => {
    await subscribe(`${PUSH_HOST}/one`);
    await insertScheduledRow("job-late");
    const result = await runDueScheduled(env as unknown as Env, Date.now(), {
      fetchImpl: (async () => {
        expect(await failStaleScheduled(env.DB, Date.now() + 1)).toBe(1);
        return new Response(null, { status: code });
      }) as typeof fetch,
    });
    expect(await scheduledRow("job-late")).toEqual({ status: "failed", error: "interrupted while sending" });
    expect(result).toEqual({ sent: 0, failed: 0 });
  });

  it("delivers a due row only once across overlapping cron runs", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    await insertScheduledRow("job-race");
    const push = scriptedPush(status(201));
    const runs = await Promise.all([runDueScheduled(env as unknown as Env, Date.now(), push.options), runDueScheduled(env as unknown as Env, Date.now(), push.options)]);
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
    expect(await scheduledRow("job-stale")).toMatchObject({ status: "failed", error: expect.stringMatching(/interrupted/) });
    expect((await scheduledRow("job-inflight"))?.status).toBe("sending");
  });

  it("fails a scheduled send that matched no devices", async () => {
    await insertScheduledRow("job-empty");
    expect((await runDueScheduled(env as unknown as Env)).failed).toBe(1);
    expect(await scheduledRow("job-empty")).toEqual({ status: "failed", error: "no matching devices" });
  });

  it("only cancels pending rows", async () => {
    await insertScheduledRow("job-sending", { status: "sending", sentAt: Date.now() });
    expect((await callWorker("/api/scheduled/job-sending", { method: "DELETE", headers: admin })).status).toBe(404);
    expect((await scheduledRow("job-sending"))?.status).toBe("sending");
  });
});

describe("payload size", () => {
  it("drops copy and truncates the body on a code-point boundary", () => {
    const payload = buildPayload(messageInput({ body: "😀".repeat(2000), copy: "x".repeat(500), subtitle: "sub" }), "msg-1");
    expect(utf8Length(JSON.stringify(payload))).toBeLessThanOrEqual(PAYLOAD_BUDGET_BYTES);
    expect(payload.copy).toBeUndefined();
    expect(payload.subtitle).toBe("sub");
    expect(payload.messageId).toBe("msg-1");
    expect(payload.body.endsWith("…")).toBe(true);
    expect(Array.from(payload.body.slice(0, -1)).every((c) => c === "😀")).toBe(true);
  });

  it("leaves small payloads untouched", () => {
    const payload = buildPayload(messageInput({ body: "short", copy: "c" }));
    expect(payload).toMatchObject({ body: "short", copy: "c" });
    expect(payload.messageId).toBeUndefined();
  });

  it("pushes a truncated body and the message id, while the archive keeps the full body", async () => {
    const receiver = await createReceiver();
    await subscribe(`${PUSH_HOST}/decrypt`, { keys: receiver.keys });
    const body = "长".repeat(3000);
    const result = await deliverMessage(env as unknown as Env, messageInput({ body }), {}, { fetchImpl: receiver.fetchImpl });
    expect(result.sent).toBe(1);
    expect(receiver.payloads).toHaveLength(1);
    const pushed = receiver.payloads[0] as { body: string; messageId: string };
    expect(pushed.messageId).toBe(result.messageId);
    expect(pushed.body.endsWith("…")).toBe(true);
    expect(pushed.body.length).toBeLessThan(body.length);
    expect(await env.DB.prepare("SELECT body FROM messages WHERE id = ?").bind(result.messageId).first("body")).toBe(body);
  });

  it("omits the message id when the message is not archived", async () => {
    const receiver = await createReceiver();
    await subscribe(`${PUSH_HOST}/decrypt`, { keys: receiver.keys });
    await deliverMessage(env as unknown as Env, messageInput({ isArchive: false }), {}, { fetchImpl: receiver.fetchImpl });
    expect(receiver.payloads[0].messageId).toBeUndefined();
  });

  it("encrypts a passive question-closed payload with bounded typed preview and stable identity", async () => {
    const receiver = await createReceiver();
    await subscribe(`${PUSH_HOST}/closure-decrypt`, { keys: receiver.keys });
    const result = await deliverMessage(env as unknown as Env, messageInput({ title: "Question", choices: ["yes"], allowText: true }), { toGroup: "default", allowMultiple: true }, { fetchImpl: receiver.fetchImpl });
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
    const base = utf8Length(JSON.stringify(buildPayload({ ciphertext: "A", iv } as MessageInput))) - 1;
    const ciphertext = "A".repeat(PAYLOAD_BUDGET_BYTES - base - 10);
    expect(() => buildPayload({ ciphertext, iv } as MessageInput)).not.toThrow();
    for (const path of ["/api/send", "/api/schedule"]) {
      expect((await callWorker(path, { method: "POST", headers: admin, body: JSON.stringify({ ciphertext, iv, scheduledAt: Date.now() + 60_000 }) })).status).toBe(413);
    }
    expect((await callWorker("/api/schedule", { method: "POST", headers: admin, body: JSON.stringify({ ciphertext, iv, isArchive: false, scheduledAt: Date.now() + 60_000 }) })).status).toBe(200);
  });

  it("rejects oversize ciphertext with 413 before archiving or pushing", async () => {
    const device = await subscribe(`${PUSH_HOST}/one`);
    const ciphertext = "A".repeat(4000);
    const body = JSON.stringify({ ciphertext, iv: "1234567890123456" });
    const api = await jsonCall<{ error: string }>("/api/send", { method: "POST", headers: admin, body });
    expect(api.status).toBe(413);
    expect(api.body.error).toMatch(/too large/i);
    expect((await callWorker("/api/schedule", { method: "POST", headers: admin, body: JSON.stringify({ ciphertext, iv: "1234567890123456", scheduledAt: Date.now() + 60_000 }) })).status).toBe(413);
    const bark = await jsonCall<{ code: number }>(`/${device.deviceKey}`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    expect(bark.status).toBe(413);
    expect(bark.body.code).toBe(413);
    for (const table of ["messages", "push_logs", "scheduled"]) {
      expect(await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first<number>("count")).toBe(0);
    }
  });
});

describe("push service status handling", () => {
  const sendWith = (push: ReturnType<typeof scriptedPush>) => deliverMessage(env as unknown as Env, messageInput(), {}, push.options);

  it("treats 403 as a permanent VAPID failure", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    const push = scriptedPush(status(403));
    expect((await sendWith(push)).failed).toBe(1);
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
      expect((await sendWith(push)).failed).toBe(1);
      expect(push.state.calls).toBe(1);
      expect((await lastLog())?.http_status).toBe(code);
    }
  });

  it("retries a 429 once when Retry-After is short", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    const push = scriptedPush(status(429, { "Retry-After": "1" }), status(201));
    expect((await sendWith(push)).sent).toBe(1);
    expect(push.state.calls).toBe(2);
    expect(push.state.sleeps).toEqual([1000]);
  });

  it("gives up on a 429 with a long Retry-After", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    const push = scriptedPush(status(429, { "Retry-After": "60" }), status(201));
    expect((await sendWith(push)).failed).toBe(1);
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
    expect((await sendWith(push)).failed).toBe(1);
    expect(push.state.calls).toBe(1);
    expect(await deviceCount()).toBe(0);
  });

  it("leaves last_seen_at alone when a push is accepted", async () => {
    // web.push.apple.com answers 201 for deleted Home Screen apps: not a sign of life.
    const device = await subscribe(`${PUSH_HOST}/one`);
    await env.DB.prepare("UPDATE devices SET last_seen_at = 1").run();
    expect((await sendWith(scriptedPush(status(201)))).sent).toBe(1);
    expect(await env.DB.prepare("SELECT last_seen_at FROM devices WHERE id = ?").bind(device.id).first("last_seen_at")).toBe(1);
  });

  it("sends with bounded concurrency and logs every device", async () => {
    for (let i = 0; i < 9; i++) await subscribe(`${PUSH_HOST}/c${i}`);
    let inFlight = 0, maxInFlight = 0;
    const fetchImpl = (async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;
    expect((await deliverMessage(env as unknown as Env, messageInput(), {}, { fetchImpl })).sent).toBe(9);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(6);
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM push_logs").first("count")).toBe(9);
  });
});

describe("consistency", () => {
  it("parses Bark isArchive like the JSON API", async () => {
    const device = await subscribe(`${PUSH_HOST}/one`);
    const count = () => env.DB.prepare("SELECT COUNT(*) AS count FROM messages").first<number>("count");
    await callWorker(`/${device.deviceKey}/archived?isArchive=true`);
    expect(await count()).toBe(1);
    await callWorker(`/${device.deviceKey}/transient?isArchive=0`);
    expect(await count()).toBe(1);
    await callWorker(`/${device.deviceKey}/default`);
    expect(await count()).toBe(2);
  });

  it("lists only groups that still have unexpired messages", async () => {
    await subscribe(`${PUSH_HOST}/one`);
    for (const group of ["old", "fresh"]) await sendMsg({ body: group, group, ttl: 3600 });
    await env.DB.prepare("UPDATE messages SET expires_at = ? WHERE group_name = 'old'").bind(Date.now() - 1000).run();
    expect((await jsonCall<{ groups: string[] }>("/api/messages", { headers: admin })).body.groups).toEqual(["fresh"]);
  });
});

describe("device API", () => {
  interface Inbox { messages: Array<{ id: string; body: string; group_name: string; read: number }>; groups: string[]; unread: number; }
  const send = async (payload: Record<string, unknown>) => (await sendMsg(payload)).body.messageId;
  async function inbox(secret: string | undefined, query = ""): Promise<Inbox> {
    const { status, body } = await jsonCall<Inbox>(`/api/me/messages${query}`, { headers: deviceHeaders(secret) });
    expect(status).toBe(200);
    return body;
  }

  it("requires the device secret and rejects the master key", async () => {
    const device = await subscribe(`${PUSH_HOST}/me`);
    expect(device.deviceSecret).toBeTruthy();
    for (const [path, headers] of [
      ["/api/me", undefined], ["/api/me", { Authorization: "Device not-the-secret" }],
      ["/api/me/messages", admin], ["/api/me", { "X-API-Key": MASTER_KEY }],
      ["/api/me", { Authorization: `Bearer ${device.deviceSecret}` }], ["/api/messages", deviceHeaders(device.deviceSecret)],
    ] as const) expect((await callWorker(path, headers ? { headers } : {})).status).toBe(401);
    expect((await callWorker("/api/me", { headers: deviceHeaders(device.deviceSecret) })).status).toBe(200);
  });

  it("repairs rotated subscriptions in place and rejects stale or conflicting updates", async () => {
    const original = await subscribe(`${PUSH_HOST}/original`, { name: "Custom" });
    await putInGroups(original.id, ["vip"]);
    const headers = deviceHeaders(original.deviceSecret);
    const hash = async () => (await jsonCall<{ subscriptionHash: string }>("/api/me", { headers })).body.subscriptionHash;
    const update = async (previousHash: string, endpoint: string, auth: string) =>
      (await callWorker("/api/me/subscription", {
        method: "PUT", headers, body: JSON.stringify({ previousHash, endpoint, keys: { p256dh: FIXTURES.p256dh, auth: auth.padEnd(22, "A") } }),
      })).status;
    const first = await hash();
    const rotated = `${PUSH_HOST}/rotated`;
    expect(await update(first, rotated, "a")).toBe(204);
    const second = await hash();
    expect(second).not.toBe(first);
    expect(await update(first, rotated, "stale")).toBe(409);
    expect(await update(second, rotated, "b")).toBe(204);
    const third = await hash();
    expect(third).not.toBe(second);
    await subscribe(`${PUSH_HOST}/other`);
    expect(await update(third, `${PUSH_HOST}/other`, "c")).toBe(409);
    expect(await hash()).toBe(third);
    expect((await jsonCall<{ device: unknown }>("/api/me", { headers })).body.device).toMatchObject({
      id: original.id, deviceKey: original.deviceKey, name: "Custom", groups: ["vip"], approval: "active",
    });
  });

  it("rejects an automatic recovery if the device was disabled after the snapshot", async () => {
    const device = await subscribe(`${PUSH_HOST}/was-active`);
    const headers = deviceHeaders(device.deviceSecret);
    const snapshot = await jsonCall<{ subscriptionHash: string }>("/api/me", { headers });
    await env.DB.prepare("UPDATE devices SET disabled = 2 WHERE id = ?").bind(device.id).run();
    const response = await callWorker("/api/me/subscription", {
      method: "PUT", headers, body: JSON.stringify({ recovery: true, previousHash: snapshot.body.subscriptionHash,
        endpoint: `${PUSH_HOST}/replacement`, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }),
    });
    expect(response.status).toBe(409);
    expect(await env.DB.prepare("SELECT endpoint FROM devices WHERE id = ?").bind(device.id).first("endpoint"))
      .toBe(`${PUSH_HOST}/was-active`);
  });

  it("returns and updates only the device's own safe fields", async () => {
    const device = await subscribe(`${PUSH_HOST}/me`, { name: "Phone" });
    await putInGroups(device.id, ["vip"]);
    const headers = deviceHeaders(device.deviceSecret);

    const text = await (await callWorker("/api/me", { headers })).text();
    expect(text).not.toMatch(/secret|endpoint|p256dh/i);
    expect((JSON.parse(text) as { device: Record<string, unknown> }).device).toMatchObject({
      id: device.id, name: "Phone", deviceKey: device.deviceKey, group: "vip", groups: ["vip"], mutedGroups: [], pending: false,
    });

    const patched = await jsonCall<{ device: { name: string; mutedGroups: string[] } }>("/api/me", {
      method: "PATCH", headers, body: JSON.stringify({ name: "x".repeat(150), mutedGroups: [" noisy ", "noisy", "beta"] }),
    });
    expect(patched.status).toBe(200);
    expect(patched.body.device.name).toHaveLength(100);
    expect(patched.body.device.mutedGroups).toEqual(["noisy", "beta"]);

    for (const attempt of [{ group: "admin" }, { groups: ["admin"] }, { disabled: true }, { tags: ["x"] }, { name: "ok", group: "x" }]) {
      expect((await callWorker("/api/me", { method: "PATCH", headers, body: JSON.stringify(attempt) })).status).toBe(400);
    }
    expect(await env.DB.prepare("SELECT disabled, name FROM devices WHERE id = ?").bind(device.id).first()).toMatchObject({ disabled: 0, name: "x".repeat(100) });
    expect((await jsonCall<{ device: { groups: string[] } }>("/api/me", { headers })).body.device.groups).toEqual(["vip"]);
  });

  it("does not let a pending device approve itself", async () => {
    await subscribe(`${PUSH_HOST}/first`, { anonymous: true });
    const pending = await subscribe(`${PUSH_HOST}/pending`, { anonymous: true });
    expect(pending.pending).toBe(true);
    const headers = deviceHeaders(pending.deviceSecret);
    expect((await callWorker("/api/me", { method: "PATCH", headers, body: JSON.stringify({ disabled: false }) })).status).toBe(400);
    expect((await jsonCall<{ device: { pending: boolean } }>("/api/me", { headers })).body.device.pending).toBe(true);
  });

  it("scopes the inbox to messages actually sent to this device", async () => {
    const a = await subscribe(`${PUSH_HOST}/a`);
    const b = await subscribe(`${PUSH_HOST}/b`);
    await send({ body: "only b", deviceKeys: [b.deviceKey] });
    await jsonCall("/api/me", { method: "PATCH", headers: deviceHeaders(a.deviceSecret), body: JSON.stringify({ mutedGroups: ["noisy"] }) });
    await send({ body: "noisy", group: "noisy" });
    pushStatus.set(`${PUSH_HOST}/a`, 400);
    await send({ body: "failed for a" });
    pushStatus.clear();
    const expired = await send({ body: "expired", ttl: 3600 });
    await env.DB.prepare("UPDATE messages SET expires_at = ? WHERE id = ?").bind(Date.now() - 1000, expired).run();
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
    expect((await inbox(b.deviceSecret, "?group=noisy")).messages.map((m) => m.body)).toEqual(["noisy"]);

    const onlyB = inboxB.messages.find((m) => m.body === "only b")!;
    expect((await callWorker(`/api/me/messages/${onlyB.id}`, { headers: deviceHeaders(a.deviceSecret) })).status).toBe(404);
    expect((await callWorker(`/api/me/messages/${onlyB.id}/read`, { method: "POST", headers: deviceHeaders(a.deviceSecret) })).status).toBe(404);
    expect((await jsonCall<{ message: { body: string } }>(`/api/me/messages/${onlyB.id}`, { headers: deviceHeaders(b.deviceSecret) })).body.message.body).toBe("only b");
  });

  it("serves unread and groups from /api/me/summary and honours facets=0", async () => {
    const first = await subscribe(`${PUSH_HOST}/first`, { anonymous: true });
    const pending = await subscribe(`${PUSH_HOST}/pending`, { anonymous: true });
    await send({ body: "a", group: "alpha" });
    await send({ body: "b", group: "beta" });

    const summary = await jsonCall<{ success: boolean; unread: number; groups: string[] }>("/api/me/summary", { headers: deviceHeaders(first.deviceSecret) });
    expect(summary.status).toBe(200);
    expect(summary.body).toMatchObject({ success: true, unread: 2, groups: ["alpha", "beta"] });
    expect((await inbox(first.deviceSecret)).unread).toBe(summary.body.unread);

    const bare = await inbox(first.deviceSecret, "?facets=0");
    expect(bare.messages).toHaveLength(2);
    expect(bare).toMatchObject({ groups: [], unread: 0 });
    expect((await jsonCall("/api/me/summary", { headers: deviceHeaders(pending.deviceSecret) })).body).toMatchObject({ unread: 0, groups: [] });
    expect((await callWorker("/api/me/summary", { headers: admin })).status).toBe(401);
  });

  it("shows a pending or disabled device an empty inbox", async () => {
    const first = await subscribe(`${PUSH_HOST}/first`, { anonymous: true });
    const pending = await subscribe(`${PUSH_HOST}/pending`, { anonymous: true });
    await send({ body: "hello" });
    expect(await inbox(pending.deviceSecret)).toMatchObject({ messages: [], groups: [], unread: 0 });

    const id = (await inbox(first.deviceSecret)).messages[0].id;
    await jsonCall(`/api/devices/${first.id}`, { method: "PATCH", headers: admin, body: JSON.stringify({ disabled: true }) });
    expect((await inbox(first.deviceSecret)).messages).toHaveLength(0);
    expect((await callWorker(`/api/me/messages/${id}`, { headers: deviceHeaders(first.deviceSecret) })).status).toBe(404);
  });

  it("tracks read state per device, separately from the global flag", async () => {
    const a = await subscribe(`${PUSH_HOST}/a`);
    const b = await subscribe(`${PUSH_HOST}/b`);
    const first = await send({ body: "1" });
    await send({ body: "2" });

    expect((await jsonCall<{ unread: number }>(`/api/me/messages/${first}/read`, { method: "POST", headers: deviceHeaders(a.deviceSecret) })).body.unread).toBe(1);
    expect((await inbox(a.deviceSecret)).messages.find((m) => m.id === first)?.read).toBe(1);
    expect((await inbox(b.deviceSecret)).unread).toBe(2);

    const global = await jsonCall<{ unread: number; messages: Array<{ id: string; read: number }> }>("/api/messages", { headers: admin });
    expect(global.body.unread).toBe(2);
    expect(global.body.messages.find((m) => m.id === first)?.read).toBe(0);

    expect((await jsonCall<{ unread: number }>("/api/me/messages/read-all", { method: "POST", headers: deviceHeaders(b.deviceSecret) })).body.unread).toBe(0);
    expect((await inbox(b.deviceSecret)).messages.every((m) => m.read === 1)).toBe(true);
    expect((await inbox(a.deviceSecret)).unread).toBe(1);
  });

  it("marks a read message unread again, for this device only", async () => {
    const a = await subscribe(`${PUSH_HOST}/a`);
    const b = await subscribe(`${PUSH_HOST}/b`);
    const id = await send({ body: "again" });
    for (const d of [a, b]) await callWorker(`/api/me/messages/${id}/read`, { method: "POST", headers: deviceHeaders(d.deviceSecret) });

    const unread = await jsonCall<{ unread: number }>(`/api/me/messages/${id}/unread`, { method: "POST", headers: deviceHeaders(a.deviceSecret) });
    expect(unread.status).toBe(200);
    expect(unread.body.unread).toBe(1);
    expect((await inbox(a.deviceSecret)).messages.find((m) => m.id === id)?.read).toBe(0);
    expect((await inbox(b.deviceSecret)).unread).toBe(0);
    expect((await callWorker("/api/me/messages/nope/unread", { method: "POST", headers: deviceHeaders(a.deviceSecret) })).status).toBe(404);
  });

  it("hides a message for one device without deleting it", async () => {
    const a = await subscribe(`${PUSH_HOST}/a`);
    const b = await subscribe(`${PUSH_HOST}/b`);
    const id = await send({ body: "hide me" });

    const hidden = await jsonCall<{ unread: number }>(`/api/me/messages/${id}`, { method: "DELETE", headers: deviceHeaders(a.deviceSecret) });
    expect(hidden.status).toBe(200);
    expect(hidden.body.unread).toBe(0);
    expect((await inbox(a.deviceSecret)).messages).toHaveLength(0);
    expect((await inbox(b.deviceSecret)).messages.map((m) => m.id)).toEqual([id]);
    expect((await callWorker(`/api/me/messages/${id}`, { headers: deviceHeaders(a.deviceSecret) })).status).toBe(404);
    expect((await callWorker(`/api/me/messages/${id}`, { method: "DELETE", headers: deviceHeaders(a.deviceSecret) })).status).toBe(404);
    expect((await callWorker(`/api/messages/${id}`, { headers: admin })).status).toBe(200);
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
    await jsonCall(`/api/devices/${muted.id}`, { method: "PATCH", headers: admin, body: JSON.stringify({ mutedGroups: ["default"] }) });
    await sendMsg({ body: "x" });
    await env.DB.prepare("INSERT INTO push_logs (device_id, status, created_at) VALUES ('old', 'failed', ?)").bind(Date.now() - 25 * 3600_000).run();

    expect((await callWorker("/api/admin/stats")).status).toBe(401);
    const { body } = await jsonCall<{ devices: { total: number; disabled: number }; last24h: { sent: number; failed: number; skipped: number } }>("/api/admin/stats", { headers: admin });
    expect(body.devices).toEqual({ total: 3, disabled: 1 });
    expect(body.last24h).toEqual({ sent: 1, failed: 0, skipped: 1 });
  });
});

async function collectPages<T extends string | number>(
  path: string,
  listKey: string,
  query: string,
  limit: number,
  headers: Record<string, string> = admin,
): Promise<{ ids: T[]; pages: number }> {
  const ids: T[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const params = new URLSearchParams(query);
    params.set("limit", String(limit));
    if (cursor) params.set("cursor", cursor);
    const { status, body } = await jsonCall<Record<string, unknown>>(`${path}?${params}`, { headers });
    expect(status).toBe(200);
    ids.push(...((body[listKey] as Array<{ id: T }>).map((r) => r.id)));
    cursor = body.nextCursor as string | null;
    pages++;
  } while (cursor);
  return { ids, pages };
}

describe("delivery logs", () => {
  async function seedLogs(count: number, row: (i: number) => { device: string; status: string }) {
    const base = Date.now() - 3600_000;
    for (let i = 0; i < count; i++) {
      const { device, status } = row(i);
      await env.DB.prepare("INSERT INTO push_logs (device_id, status, created_at) VALUES (?, ?, ?)").bind(device, status, base + Math.floor(i / 2) * 1000).run();
    }
  }

  it("pages newest first without gaps or repeats, breaking timestamp ties by id", async () => {
    await seedLogs(7, () => ({ device: "d", status: "sent" }));
    const all = await env.DB.prepare("SELECT id FROM push_logs ORDER BY created_at DESC, id DESC").all<{ id: number }>();
    expect(await collectPages<number>("/api/logs", "logs", "", 3)).toEqual({ ids: all.results?.map((r) => r.id), pages: 3 });
  });

  it("returns no cursor when the last page is exactly full", async () => {
    await seedLogs(4, () => ({ device: "d", status: "sent" }));
    const { body } = await jsonCall<{ logs: unknown[]; nextCursor: string | null }>("/api/logs?limit=4", { headers: admin });
    expect(body.logs).toHaveLength(4);
    expect(body.nextCursor).toBeNull();
  });

  it("filters by status, device and time range, and keeps the filter across pages", async () => {
    await seedLogs(12, (i) => ({ device: i % 3 === 0 ? "a" : "b", status: i % 2 === 0 ? "failed" : "sent" }));
    const rows = (await env.DB.prepare("SELECT * FROM push_logs").all<{ id: number; device_id: string; status: string; created_at: number }>()).results ?? [];
    expect((await collectPages<number>("/api/logs", "logs", "status=failed", 2)).ids.sort()).toEqual(rows.filter((r) => r.status === "failed").map((r) => r.id).sort());
    expect((await collectPages<number>("/api/logs", "logs", "device=a&status=failed", 1)).ids.sort()).toEqual(rows.filter((r) => r.device_id === "a" && r.status === "failed").map((r) => r.id).sort());
    const since = rows[4]!.created_at, until = rows[10]!.created_at;
    expect((await collectPages<number>("/api/logs", "logs", `since=${since}&until=${until}`, 5)).ids.sort()).toEqual(rows.filter((r) => r.created_at >= since && r.created_at < until).map((r) => r.id).sort());
  });

  it("rejects an unknown status or a malformed cursor", async () => {
    expect((await jsonCall("/api/logs?status=nope", { headers: admin })).status).toBe(400);
    expect((await jsonCall("/api/logs?cursor=not-a-cursor", { headers: admin })).status).toBe(400);
  });
});

describe("message list paging", () => {
  async function seedMessages(titles: string[]) {
    const base = Date.now() - 3600_000;
    for (const [i, title] of titles.entries()) {
      await env.DB.prepare("INSERT INTO messages (id, title, body, created_at) VALUES (?, ?, ?, ?)")
        .bind(`m${String(i).padStart(3, "0")}`, title, `body ${i}`, base + Math.floor(i / 2) * 1000)
        .run();
    }
  }

  it("pages newest first without gaps or repeats", async () => {
    await seedMessages(Array.from({ length: 9 }, (_, i) => `t${i}`));
    const all = await env.DB.prepare("SELECT id FROM messages ORDER BY created_at DESC, id DESC").all<{ id: string }>();
    expect((await collectPages<string>("/api/messages", "messages", "", 4)).ids).toEqual(all.results?.map((r) => r.id));
  });

  it("searches title, subtitle and body, treating % and _ literally", async () => {
    await seedMessages(["Deploy finished", "deploy failed", "Disk 100% full", "Backup_ok", "Other"]);
    await env.DB.prepare("UPDATE messages SET subtitle = 'nightly deploy' WHERE title = 'Other'").run();
    expect((await collectPages<string>("/api/messages", "messages", "q=DEPLOY", 2)).ids.sort()).toEqual(["m000", "m001", "m004"]);
    expect((await collectPages<string>("/api/messages", "messages", "q=100%25", 2)).ids).toEqual(["m002"]);
    expect((await collectPages<string>("/api/messages", "messages", "q=dep_oy", 2)).ids).toEqual([]);
    expect((await collectPages<string>("/api/messages", "messages", "q=body%203", 2)).ids).toEqual(["m003"]);
  });

  it("filters by time range", async () => {
    await seedMessages(Array.from({ length: 8 }, (_, i) => `t${i}`));
    const rows = (await env.DB.prepare("SELECT id, created_at FROM messages").all<{ id: string; created_at: number }>()).results!;
    const since = rows.find((r) => r.id === "m002")!.created_at, until = rows.find((r) => r.id === "m006")!.created_at;
    expect((await collectPages<string>("/api/messages", "messages", `since=${since}&until=${until}`, 3)).ids.sort()).toEqual(["m002", "m003", "m004", "m005"]);
  });

  it("rejects a malformed cursor", async () => {
    expect((await jsonCall("/api/messages?cursor=nope", { headers: admin })).status).toBe(400);
  });
});

describe("scheduled list paging", () => {
  async function seedScheduled(count: number, s: (i: number) => string) {
    const base = Date.now() + 3600_000;
    for (let i = 0; i < count; i++) {
      await env.DB.prepare("INSERT INTO scheduled (id, payload, scheduled_at, status, created_at) VALUES (?, '{}', ?, ?, ?)")
        .bind(`s${String(i).padStart(3, "0")}`, base + Math.floor(i / 2) * 1000, s(i), Date.now())
        .run();
    }
  }

  it("pages by scheduled time, latest first, without gaps or repeats", async () => {
    await seedScheduled(9, () => "pending");
    const all = await env.DB.prepare("SELECT id FROM scheduled ORDER BY scheduled_at DESC, id DESC").all<{ id: string }>();
    expect((await collectPages<string>("/api/scheduled", "scheduled", "", 4)).ids).toEqual(all.results?.map((r) => r.id));
  });

  it("filters by status across pages and rejects unknown statuses", async () => {
    await seedScheduled(10, (i) => (i % 3 === 0 ? "pending" : "sent"));
    expect((await collectPages<string>("/api/scheduled", "scheduled", "status=pending", 2)).ids.sort()).toEqual(["s000", "s003", "s006", "s009"]);
    expect((await jsonCall("/api/scheduled?status=nope", { headers: admin })).status).toBe(400);
  });
});

describe("retention cleanup", () => {
  const DAY = 24 * 3600_000;
  async function seed() {
    const device = await subscribe(`${PUSH_HOST}/retention`);
    const old = Date.now() - 40 * DAY, recent = Date.now() - 2 * DAY;
    await env.DB.prepare("INSERT INTO messages (id, title, created_at) VALUES ('live', 'kept', ?)").bind(old).run();
    for (const [id, msg, st, at] of [[1, "live", "sent", old], [2, "gone", "sent", old], [3, "live", "failed", old], [4, "live", "skipped", old], [5, "live", "failed", recent]] as const) {
      await env.DB.prepare("INSERT INTO push_logs (id, message_id, device_id, status, created_at, device_identity) SELECT ?, ?, id, ?, ?, notification_identity FROM devices WHERE id = ?").bind(id, msg, st, at, device.id).run();
    }
    for (const [id, st, at, sentAt] of [["old-sent", "sent", old, old], ["old-canceled", "canceled", old, null], ["old-pending", "pending", old, null], ["recent-failed", "failed", recent, recent]] as const) {
      await env.DB.prepare("INSERT INTO scheduled (id, payload, scheduled_at, status, created_at, sent_at) VALUES (?, '{}', ?, ?, ?, ?)").bind(id, at, st, at, sentAt).run();
    }
  }
  const remaining = async () => ({
    logs: (await env.DB.prepare("SELECT id FROM push_logs ORDER BY id").all<{ id: number }>()).results!.map((r) => r.id),
    scheduled: (await env.DB.prepare("SELECT id FROM scheduled ORDER BY id").all<{ id: string }>()).results!.map((r) => r.id),
  });

  it("prunes old logs no inbox shows and old finished scheduled pushes", async () => {
    await seed();
    expect(await runCleanup(env as unknown as Env)).toMatchObject({ logs: 3, scheduled: 2 });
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
  const lastSeen = (id: string) => env.DB.prepare("SELECT last_seen_at FROM devices WHERE id = ?").bind(id).first<number | null>("last_seen_at");
  const setLastSeen = (id: string, at: number | null) => env.DB.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").bind(at, id).run();

  it("records a device-secret request, at most once an hour", async () => {
    const me = await subscribe(`${PUSH_HOST}/active`);
    const headers = { Authorization: `Device ${me.deviceSecret}` };
    const recent = Date.now() - 30 * 60_000;
    await setLastSeen(me.id, recent);
    expect((await callWorker("/api/me/messages", { headers })).status).toBe(200);
    expect(await lastSeen(me.id)).toBe(recent);

    await setLastSeen(me.id, Date.now() - 2 * 3600_000);
    const before = Date.now();
    expect((await callWorker("/api/me", { headers })).status).toBe(200);
    expect(await lastSeen(me.id)).toBeGreaterThanOrEqual(before);

    await setLastSeen(me.id, null);
    expect((await callWorker("/api/me/seen", { method: "POST", headers })).status).toBe(204);
    expect(await lastSeen(me.id)).toBeGreaterThanOrEqual(before);
  });

  it("does not count admin requests or a wrong secret", async () => {
    const me = await subscribe(`${PUSH_HOST}/admin-only`);
    await setLastSeen(me.id, 1);
    expect((await callWorker("/api/devices", { headers: admin })).status).toBe(200);
    expect((await callWorker("/api/me", { headers: { Authorization: "Device wrong" } })).status).toBe(401);
    expect(await lastSeen(me.id)).toBe(1);
  });

  it("prunes devices silent for DEVICE_INACTIVE_DAYS", async () => {
    const active = await subscribe(`${PUSH_HOST}/p-active`);
    const silent = await subscribe(`${PUSH_HOST}/p-silent`);
    const legacy = await subscribe(`${PUSH_HOST}/p-legacy`);
    const legacyOld = await subscribe(`${PUSH_HOST}/p-legacy-old`);
    await setLastSeen(active.id, Date.now() - 2 * DAY);
    await setLastSeen(silent.id, Date.now() - 40 * DAY);
    await env.DB.prepare("UPDATE devices SET last_seen_at = NULL, updated_at = ?, created_at = ? WHERE id = ?").bind(Date.now() - DAY / 2, Date.now() - 400 * DAY, legacy.id).run();
    await env.DB.prepare("UPDATE devices SET last_seen_at = NULL, updated_at = ?, created_at = ? WHERE id = ?").bind(Date.now() - 50 * DAY, Date.now() - 400 * DAY, legacyOld.id).run();

    expect((await runCleanup({ ...(env as unknown as Env), DEVICE_INACTIVE_DAYS: "0" })).devices).toBe(0);
    expect(await deviceCount()).toBe(4);
    expect((await runCleanup(env as unknown as Env)).devices).toBe(2);
    const ids = await env.DB.prepare("SELECT id FROM devices ORDER BY id").all<{ id: string }>();
    expect(ids.results!.map((r) => r.id).sort()).toEqual([active.id, legacy.id].sort());
    expect((await runCleanup({ ...(env as unknown as Env), DEVICE_INACTIVE_DAYS: "1" })).devices).toBe(1);
    expect(await deviceCount()).toBe(1);
  });
});

describe("device inbox paging", () => {
  it("pages with a cursor without skipping messages that share a timestamp", async () => {
    const me = await subscribe(`${PUSH_HOST}/inbox-paging`);
    const at = Date.now() - 3600_000;
    for (let i = 0; i < 7; i++) {
      const id = `inbox${i}`;
      await env.DB.prepare("INSERT INTO messages (id, title, created_at) VALUES (?, ?, ?)").bind(id, id, at + Math.floor(i / 3) * 1000).run();
      await env.DB.prepare("INSERT INTO push_logs (message_id, device_id, status, created_at, device_identity) SELECT ?, id, 'sent', ?, notification_identity FROM devices WHERE id = ?").bind(id, at, me.id).run();
    }
    const { ids, pages } = await collectPages<string>("/api/me/messages", "messages", "", 2, { Authorization: `Device ${me.deviceSecret}` });
    expect(ids).toEqual(["inbox6", "inbox5", "inbox4", "inbox3", "inbox2", "inbox1", "inbox0"]);
    expect(pages).toBe(4);
    expect((await callWorker("/api/me/messages?cursor=nope", { headers: { Authorization: `Device ${me.deviceSecret}` } })).status).toBe(400);
  });
});
