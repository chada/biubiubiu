import { deliverMessage, notificationPayload } from "../workers/deliver";
import { normalizeMessage } from "../workers/message";
import { runDueScheduled } from "../workers/scheduled";
import * as deviceStore from "../workers/store";
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { putInGroups } from "./group-helpers";
import { MASTER_KEY, FIXTURES } from "./fixtures";
import { ORIGIN, accountsEnv, bootstrap, call, get, member, post, resetAccounts, userId } from "./account-helpers";

interface Subscribed {
  id: string;
  deviceSecret: string;
  pending: boolean;
  owned?: boolean;
  ownedByOther?: boolean;
}

/** Subscribes a device, optionally carrying a session cookie, and returns the response body. */
async function subscribe(endpoint: string, cookie = "", deviceSecret?: string): Promise<Subscribed> {
  const res = await post(
    "/api/subscribe",
    { endpoint, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth }, ...(deviceSecret ? { deviceSecret } : {}) },
    cookie
  );
  expect(res.status).toBe(200);
  return (await res.json()) as Subscribed;
}

/** A /api/me request with this device's secret and, optionally, a session cookie. */
function me(path: string, secret: string, cookie = "", method = "GET", body?: unknown): Promise<Response> {
  return call(`/api/me${path}`, {
    method,
    headers: {
      Authorization: `Device ${secret}`,
      "Content-Type": "application/json",
      Origin: ORIGIN,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function rawClaim(secret: string, cookie: string, body: unknown = {}): Promise<Response> {
  return call("/api/account/devices/claim", {
    method: "POST",
    headers: { Authorization: `Device ${secret}`, "Content-Type": "application/json", Origin: ORIGIN, Cookie: cookie },
    body: JSON.stringify(body),
  });
}

async function snapshot(secret: string, cookie: string) {
  const data = await (await me("", secret, cookie)).json() as { device: { id: string; claimVersion: number; account: { userId: string } } };
  return { expectedAccountId: data.device.account.userId, expectedDeviceId: data.device.id, expectedClaimVersion: data.device.claimVersion };
}

async function claim(secret: string, cookie: string, body: object = {}): Promise<Response> {
  if (secret === "not-a-secret") return rawClaim(secret, cookie, body);
  return rawClaim(secret, cookie, { ...await snapshot(secret, cookie), ...body });
}

async function owner(deviceId: string) {
  return env.DB.prepare("SELECT owner_id, disabled FROM devices WHERE id = ?").bind(deviceId).first<{ owner_id: string | null; disabled: number }>();
}

/** Puts one delivered message in a device's inbox. */
async function deliver(deviceId: string, id = "m1") {
  await env.DB.prepare("INSERT INTO messages (id, title, body, created_at) VALUES (?, 'Hi', 'there', ?)").bind(id, Date.now()).run();
  await env.DB.prepare("INSERT INTO push_logs (message_id, device_id, status, created_at, device_identity, recipient_owner) SELECT ?, id, 'sent', ?, notification_identity, owner_id FROM devices WHERE id = ?")
    .bind(id, Date.now(), deviceId)
    .run();
}

beforeEach(resetAccounts);
afterEach(() => vi.restoreAllMocks());

describe("subscribing", () => {
  it("a signed-in user's new device is claimed and approved", async () => {
    const admin = await bootstrap();
    await subscribe("https://push.test/first"); // not the first device any more
    const bob = await member(admin, "bob@example.com");

    const device = await subscribe("https://push.test/bob", bob);
    expect(device).toMatchObject({ pending: false, owned: true, ownedByOther: false });
    expect(await owner(device.id)).toEqual({ owner_id: await userId("bob@example.com"), disabled: 0 });

    const anonymous = await subscribe("https://push.test/anon");
    expect(anonymous).toMatchObject({ pending: true, owned: false });
    expect((await owner(anonymous.id))?.owner_id).toBeNull();
  });

  it("re-subscribing while signed in claims an ownerless pending device", async () => {
    const admin = await bootstrap();
    await subscribe("https://push.test/first");
    const pending = await subscribe("https://push.test/later");
    expect(pending.pending).toBe(true);

    const bob = await member(admin, "bob@example.com");
    const again = await subscribe("https://push.test/later", bob, pending.deviceSecret);
    expect(again).toMatchObject({ pending: false, owned: true });
    expect((await owner(pending.id))?.owner_id).toBe(await userId("bob@example.com"));
  });

  it("requires both install proof and the original account to recover an owned registration", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const install = "bb.install=" + "a".repeat(43);
    const d = await subscribe("https://push.test/before", admin + "; " + install);
    const body = { endpoint: "https://push.test/after", keys: FIXTURES };
    for (const cookie of [install, bob + "; " + install]) {
      expect((await post("/api/subscribe", body, cookie)).status).toBe(403);
    }
    const recovered = await subscribe(body.endpoint, admin + "; " + install);
    expect(recovered.id).toBe(d.id);
    expect(recovered.deviceSecret).not.toBe(d.deviceSecret);
    expect((await me("", d.deviceSecret, admin)).status).toBe(401);
    expect((await me("/messages", recovered.deviceSecret, admin)).status).toBe(200);
  });

  it("never moves a device that another account owns", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const carol = await member(admin, "carol@example.com");
    const device = await subscribe("https://push.test/shared", bob);

    const res = await post("/api/subscribe", { endpoint: "https://push.test/shared", keys: FIXTURES, deviceSecret: device.deviceSecret }, carol);
    expect(res.status).toBe(403);
    expect((await owner(device.id))?.owner_id).toBe(await userId("bob@example.com"));
  });

  it("ignores the session cookie on a cross-origin subscribe", async () => {
    const admin = await bootstrap();
    await subscribe("https://push.test/first");
    const bob = await member(admin, "bob@example.com");
    const res = await call("/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.test", Cookie: bob },
      body: JSON.stringify({ endpoint: "https://push.test/csrf", keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }),
    });
    expect(await res.json()).toMatchObject({ pending: true, owned: false });
  });

  it("reports nothing about accounts in master mode", async () => {
    const res = await call(
      "/api/subscribe",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: "https://push.test/m", keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }),
      },
      { AUTH_MODE: undefined }
    );
    const body = await res.json();
    expect(body).not.toHaveProperty("owned");
  });
});

describe("inbox gate", () => {
  it("retires the old registration and creates isolated credentials and history", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const carol = await member(admin, "carol@example.com");
    const d = await subscribe("https://push.test/shared", bob);
    await deliver(d.id);
    await env.DB.prepare("UPDATE messages SET choices = '[]', allow_text = 1 WHERE id = 'm1'").run();
    const key = () => env.DB.prepare("SELECT device_key FROM devices WHERE id = ?").bind(d.id).first("device_key");
    const before = await key();
    await putInGroups(d.id, ["private"]);
    expect(await deviceStore.listDevicesForTarget(env.DB, { toGroup: "private" }, true)).toHaveLength(1);
    expect((await claim(d.deviceSecret, carol, { transfer: true })).status).toBe(409);
    expect((await claim(d.deviceSecret, carol, { releaseForReplacement: true })).status).toBe(200);
    expect(await key()).toBeNull();
    const fresh = await subscribe("https://push.test/fresh", carol);
    expect(fresh.id).not.toBe(d.id);
    expect(await deviceStore.listDevicesForTarget(env.DB, { toGroup: "private" }, true)).toHaveLength(0);
    expect(await deviceStore.listDevicesForTarget(env.DB, { deviceKeys: [String(before)] }, true)).toHaveLength(0);
    expect(fresh.deviceSecret).not.toBe(d.deviceSecret);
    expect((await deviceStore.getDeviceById(env.DB, fresh.id))?.device_key).not.toBe(before);
    for (const cookie of [bob, carol]) expect((await me("", d.deviceSecret, cookie)).status).toBe(401);
    expect((await me("/messages/m1", fresh.deviceSecret, carol)).status).toBe(404);
    expect((await me("/messages/m1/answer", fresh.deviceSecret, carol, "POST")).status).toBe(404);
    expect(await (await me("/messages", fresh.deviceSecret, carol)).json()).toMatchObject({ messages: [], unread: 0 });
  });
  it("needs the signed-in owner; /api/me says what is missing", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const carol = await member(admin, "carol@example.com");
    const device = await subscribe("https://push.test/bob", bob);
    await deliver(device.id);

    const anonymous = await me("/messages", device.deviceSecret);
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toMatchObject({ reason: "sign_in_required" });
    expect(await (await me("", device.deviceSecret)).json()).toMatchObject({
      device: { account: { signedIn: false, owner: "other" } },
    });

    const asCarol = await me("/messages", device.deviceSecret, carol);
    expect(asCarol.status).toBe(403);
    expect(await asCarol.json()).toMatchObject({ reason: "claim_required" });
    expect((await me("/summary", device.deviceSecret)).status).toBe(401);
    expect((await me("/summary", device.deviceSecret, carol)).status).toBe(403);
    expect((await me("/messages/m1", device.deviceSecret, carol)).status).toBe(403);
    expect((await me("/messages/m1/read", device.deviceSecret, carol, "POST")).status).toBe(403);

    const asBob = await me("/messages", device.deviceSecret, bob);
    expect(asBob.status).toBe(200);
    expect(await asBob.json()).toMatchObject({ messages: [expect.objectContaining({ id: "m1" })], unread: 1 });
    expect(await (await me("/summary", device.deviceSecret, bob)).json()).toMatchObject({ success: true, unread: 1 });
    expect(await (await me("", device.deviceSecret, bob)).json()).toMatchObject({
      device: { account: { signedIn: true, owner: "you", email: "bob@example.com" } },
    });
  });

  it("is off in master mode", async () => {
    const device = await subscribe("https://push.test/master");
    const res = await call(
      "/api/me/messages",
      { headers: { Authorization: `Device ${device.deviceSecret}` } },
      { AUTH_MODE: undefined }
    );
    expect(res.status).toBe(200);
    const self = await call("/api/me", { headers: { Authorization: `Device ${device.deviceSecret}` } }, { AUTH_MODE: undefined });
    expect(((await self.json()) as { device: object }).device).not.toHaveProperty("account");
  });

  it("the device secret alone still renames the device and mutes groups", async () => {
    const device = await subscribe("https://push.test/plain");
    const res = await me("", device.deviceSecret, "", "PATCH", { name: "Phone" });
    expect(res.status).toBe(200);
  });
});

describe("claiming", () => {
  it("claims an ownerless device and approves it", async () => {
    const admin = await bootstrap();
    await subscribe("https://push.test/first");
    const pending = await subscribe("https://push.test/pending");
    const bob = await member(admin, "bob@example.com");

    const res = await claim(pending.deviceSecret, bob);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ claimed: true, device: { pending: false } });
    expect(await owner(pending.id)).toEqual({ owner_id: await userId("bob@example.com"), disabled: 0 });

    const again = await claim(pending.deviceSecret, bob);
    expect(await again.json()).toMatchObject({ claimed: false });
  });

  it("refuses replacement of a pending registration", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const carol = await member(admin, "carol@example.com");
    const device = await subscribe("https://push.test/ipad", bob);
    await env.DB.prepare("UPDATE devices SET disabled = 1 WHERE id = ?").bind(device.id).run();

    const refused = await claim(device.deviceSecret, carol);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ reason: "owned_by_other" });

    expect((await claim(device.deviceSecret, carol, { releaseForReplacement: true })).status).toBe(409);
    expect(await owner(device.id)).toEqual({ owner_id: await userId("bob@example.com"), disabled: 1 });
  });

  it("needs a session and a valid device secret", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const device = await subscribe("https://push.test/x");
    const noSession = await call("/api/account/devices/claim", {
      method: "POST",
      headers: { Authorization: `Device ${device.deviceSecret}`, Origin: ORIGIN },
    });
    expect(noSession.status).toBe(401);
    expect((await claim("not-a-secret", bob)).status).toBe(401);
  });
});

describe("my devices", () => {
  it("lists, renames and removes only the user's own devices", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const carol = await member(admin, "carol@example.com");
    const bobs = await subscribe("https://push.test/bob", bob);
    const carols = await subscribe("https://push.test/carol", carol);

    const list = (await (await get("/api/account/devices", bob)).json()) as { devices: Array<Record<string, unknown>> };
    expect(list.devices.map((d) => d.id)).toEqual([bobs.id]);
    expect(JSON.stringify(list)).not.toMatch(/endpoint|secret|p256dh/);

    expect((await post(`/api/account/devices/${bobs.id}`, { name: "Bob's phone" }, bob, "PATCH")).status).toBe(200);
    expect((await post(`/api/account/devices/${bobs.id}`, { group: "vip" }, bob, "PATCH")).status).toBe(400);
    expect((await post(`/api/account/devices/${carols.id}`, { name: "mine now" }, bob, "PATCH")).status).toBe(404);
    expect((await post(`/api/account/devices/${carols.id}`, {}, bob, "DELETE")).status).toBe(404);

    expect((await post(`/api/account/devices/${bobs.id}`, {}, bob, "DELETE")).status).toBe(200);
    expect(await owner(bobs.id)).toBeNull();
  });
});

describe("admin", () => {
  it("shows each device's owner and rejects reassignment", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    await member(admin, "carol@example.com");
    const device = await subscribe("https://push.test/bob", bob);

    const list = (await (await get("/api/devices", admin)).json()) as { devices: Array<{ id: string; owner: unknown }> };
    expect(list.devices.find((d) => d.id === device.id)?.owner).toMatchObject({ email: "bob@example.com" });

    const carolId = await userId("carol@example.com");
    for (const ownerId of [carolId, null, "nobody"]) {
      expect((await post(`/api/devices/${device.id}`, { ownerId }, admin, "PATCH")).status).toBe(400);
    }
    expect((await owner(device.id))?.owner_id).toBe(await userId("bob@example.com"));
  });

  it("rejects ownerId in master mode", async () => {
    const device = await subscribe("https://push.test/m");
    const res = await call(
      `/api/devices/${device.id}`,
      { method: "PATCH", headers: { Authorization: `Bearer ${MASTER_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ ownerId: null }) },
      { AUTH_MODE: undefined }
    );
    expect(res.status).toBe(400);
  });
});


describe("batch 2 approval and confirmed claims", () => {
  it.each([[0, "active", false], [1, "pending", true], [2, "disabled", true]])("maps approval %i without breaking legacy pending", async (disabled, approval, pending) => {
    const admin = await bootstrap();
    const device = await subscribe("https://push.test/state", admin);
    await env.DB.prepare("UPDATE devices SET disabled = ? WHERE id = ?").bind(disabled, device.id).run();
    expect(await (await me("", device.deviceSecret, admin)).json()).toMatchObject({ device: { approval, pending } });
    expect(await (await get("/api/account/devices", admin)).json()).toMatchObject({ devices: [expect.objectContaining({ approval, pending })] });
    expect(await (await get("/api/devices", admin)).json()).toMatchObject({ devices: [expect.objectContaining({ approval, pending: disabled === 1, disabled: Boolean(disabled) })] });
  });

  it("does not reactivate an ownerless admin-disabled device by claim or subscribe", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const device = await subscribe("https://push.test/disabled");
    await env.DB.prepare("UPDATE devices SET disabled = 2 WHERE id = ?").bind(device.id).run();
    expect((await claim(device.deviceSecret, bob)).status).toBe(200);
    expect((await owner(device.id))?.disabled).toBe(2);
    expect(await subscribe("https://push.test/disabled", bob, device.deviceSecret)).toMatchObject({ approval: "disabled", pending: true });
    expect((await owner(device.id))?.disabled).toBe(2);
  });

  it("rejects cookie B after confirming account A, even for an unowned device", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const device = await subscribe("https://push.test/switch");
    const expected = await snapshot(device.deviceSecret, admin);
    const res = await rawClaim(device.deviceSecret, bob, expected);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "account_changed" });
    expect((await owner(device.id))?.owner_id).toBeNull();
  });

  it("requires expected information and refuses stale ownership including ABA", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const device = await subscribe("https://push.test/snapshot", admin);
    expect(await (await rawClaim(device.deviceSecret, bob, { releaseForReplacement: true })).json()).toMatchObject({ reason: "confirmation_required" });
    const expected = await snapshot(device.deviceSecret, bob);
    await expect(env.DB.prepare("UPDATE devices SET owner_id = NULL WHERE id = ?").bind(device.id).run()).rejects.toThrow(/immutable/);
    await env.DB.exec("UPDATE devices SET disabled = 2; UPDATE devices SET disabled = 0;");
    expect(await (await rawClaim(device.deviceSecret, bob, { ...expected, releaseForReplacement: true })).json()).toMatchObject({ reason: "snapshot_changed" });
    expect((await owner(device.id))?.owner_id).toBe(await userId("admin@example.com"));
  });

  it("allows only one of concurrent releases from the same snapshot", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const carol = await member(admin, "carol@example.com");
    const device = await subscribe("https://push.test/race", admin);
    const b = await snapshot(device.deviceSecret, bob), c = await snapshot(device.deviceSecret, carol);
    const results = await Promise.all([rawClaim(device.deviceSecret, bob, { ...b, releaseForReplacement: true }), rawClaim(device.deviceSecret, carol, { ...c, releaseForReplacement: true })]);
    expect(results.filter(r => r.ok)).toHaveLength(1);
    expect([401, 409]).toContain(results.find(r => !r.ok)?.status);
    expect(await owner(device.id)).toBeNull();
  });
});


describe("claim preconditions and write-time races", () => {
  it("rejects missing or malformed expectations, while preserving no-write legacy idempotence", async () => {
    const admin = await bootstrap();
    const d = await subscribe("https://push.test/required");
    const expected = await snapshot(d.deviceSecret, admin);
    for (const body of [{}, { ...expected, expectedClaimVersion: undefined }, { ...expected, expectedClaimVersion: "0" }, { ...expected, expectedClaimVersion: -1 }]) {
      const res = await rawClaim(d.deviceSecret, admin, body);
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ reason: "confirmation_required" });
      expect((await owner(d.id))?.owner_id).toBeNull();
    }
    expect(await (await rawClaim(d.deviceSecret, admin, { ...expected, expectedDeviceId: "wrong" })).json()).toMatchObject({ reason: "snapshot_changed" });
    expect(await (await rawClaim(d.deviceSecret, admin, expected)).json()).toMatchObject({ claimed: true, changes: 1 });
    const before = await deviceStore.getDeviceById(env.DB, d.id);
    expect(await (await rawClaim(d.deviceSecret, admin)).json()).toMatchObject({ claimed: false, changes: 0 });
    expect((await deviceStore.getDeviceById(env.DB, d.id))?.claim_version).toBe(before?.claim_version);
    expect(await (await rawClaim(d.deviceSecret, admin, { ...expected, expectedAccountId: "wrong" })).json()).toMatchObject({ reason: "account_changed" });
  });

  it("does not overwrite a competing claim after request validation but before UPDATE", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const carol = await member(admin, "carol@example.com");
    const d = await subscribe("https://push.test/write-race");
    const expected = await snapshot(d.deviceSecret, carol);
    const bobId = await userId("bob@example.com");
    const real = deviceStore.claimDeviceOwner;
    vi.spyOn(deviceStore, "claimDeviceOwner").mockImplementationOnce(async (...args) => {
      await env.DB.prepare("UPDATE devices SET owner_id = ? WHERE id = ?").bind(bobId, d.id).run();
      return real(...args);
    });
    const res = await rawClaim(d.deviceSecret, carol, expected);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "snapshot_changed" });
    expect((await owner(d.id))?.owner_id).toBe(bobId);
    await claim(d.deviceSecret, bob);
    expect((await me("/messages", d.deviceSecret, bob)).status).toBe(200);
  });

  it("does not overwrite concurrent approval/ownership during a re-subscribe", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const d = await subscribe("https://push.test/subscribe-race");
    const adminId = await userId("admin@example.com");
    const real = deviceStore.upsertDevice;
    vi.spyOn(deviceStore, "upsertDevice").mockImplementationOnce(async (...args) => {
      await env.DB.prepare("UPDATE devices SET disabled = 2, owner_id = ? WHERE id = ?").bind(adminId, d.id).run();
      return real(...args);
    });
    expect((await post("/api/subscribe", { endpoint: "https://push.test/subscribe-race", deviceSecret: d.deviceSecret,
      keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }, bob)).status).toBe(409);
    expect(await owner(d.id)).toEqual({ disabled: 2, owner_id: adminId });
  });

  it("preserves approval through admin changes, rejected replacement and idempotent claims", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const d = await subscribe("https://push.test/toggle", admin);
    for (const disabled of [true, false, true]) {
      expect((await post(`/api/devices/${d.id}`, { disabled }, admin, "PATCH")).status).toBe(200);
      expect(await (await me("", d.deviceSecret, admin)).json()).toMatchObject({ device: { approval: disabled ? "disabled" : "active" } });
    }
    expect((await claim(d.deviceSecret, bob, { releaseForReplacement: true })).status).toBe(409);
    expect(await (await claim(d.deviceSecret, admin)).json()).toMatchObject({ changes: 0, device: { approval: "disabled" } });
    expect((await me("", d.deviceSecret, admin, "PATCH", { approval: "active" })).status).toBe(400);
    expect((await post(`/api/account/devices/${d.id}`, { disabled: false }, admin, "PATCH")).status).toBe(400);
    expect((await owner(d.id))?.disabled).toBe(2);
  });

  it("rejects a cross-origin claim even with all expected fields and device proof", async () => {
    const admin = await bootstrap();
    const d = await subscribe("https://push.test/origin");
    const res = await call("/api/account/devices/claim", {
      method: "POST", headers: { Origin: "https://other.test", Cookie: admin, Authorization: `Device ${d.deviceSecret}`, "Content-Type": "application/json" },
      body: JSON.stringify(await snapshot(d.deviceSecret, admin)),
    });
    expect(res.status).toBe(403);
    expect((await owner(d.id))?.owner_id).toBeNull();
  });

  it("allows only one concurrent ownerless claim and preserves the winner's approval", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const d = await subscribe("https://push.test/free-race");
    await env.DB.prepare("UPDATE devices SET disabled = 1 WHERE id = ?").bind(d.id).run();
    const a = await snapshot(d.deviceSecret, admin), b = await snapshot(d.deviceSecret, bob);
    const results = await Promise.all([rawClaim(d.deviceSecret, admin, a), rawClaim(d.deviceSecret, bob, b)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const bodies = await Promise.all(results.map(r => r.json()));
    expect(bodies.filter(body => (body as { changes?: number }).changes === 1)).toHaveLength(1);
    expect((await owner(d.id))?.disabled).toBe(0);
  });
});


describe("administrative disable remains authoritative", () => {
  it("cannot erase a disabled row through the owner delete API and register it as active", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const d = await subscribe("https://push.test/disabled-delete", bob);
    await post(`/api/devices/${d.id}`, { disabled: true }, admin, "PATCH");
    const res = await post(`/api/account/devices/${d.id}`, {}, bob, "DELETE");
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ reason: "device_disabled" });
    expect(await subscribe("https://push.test/disabled-delete", bob, d.deviceSecret)).toMatchObject({ approval: "disabled" });
    expect((await owner(d.id))?.disabled).toBe(2);
  });

  it("preserves administrative disable when the former account is removed", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const d = await subscribe("https://push.test/disabled-account", bob);
    await post(`/api/devices/${d.id}`, { disabled: true }, admin, "PATCH");
    expect((await post(`/api/admin/users/${await userId("bob@example.com")}`, {}, admin, "DELETE")).status).toBe(200);
    expect(await owner(d.id)).toEqual({ owner_id: null, disabled: 2 });
    expect((await rawClaim(d.deviceSecret, admin)).status).toBe(401);
  });
});


it("counts only the conditional ownership transition, not its version-trigger write", async () => {
  const admin = await bootstrap();
  const d = await subscribe("https://push.test/transition-count");
  const before = (await deviceStore.getDeviceById(env.DB, d.id))!;
  const id = await userId("admin@example.com");
  expect(await deviceStore.claimDeviceOwner(env.DB, before, id)).toBe(1);
  expect(await deviceStore.claimDeviceOwner(env.DB, before, id)).toBe(0);
  expect((await deviceStore.getDeviceById(env.DB, d.id))?.claim_version).toBe(before.claim_version + 1);
  expect(await (await rawClaim(d.deviceSecret, admin)).json()).toMatchObject({ claimed: false, changes: 0 });
});

describe("session-bound delivery", () => {
  const recipients = () => deviceStore.listDevicesForTarget(env.DB, {}, true);
  it.each(["sign-out", "revoke-sessions", "expiry", "ban"])("stops delivery on %s", async reason => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    await subscribe("https://push.test/session", bob);
    expect(await recipients()).toHaveLength(1);
    if (reason === "expiry") await env.DB.exec("UPDATE sessions SET expires_at = 1");
    else if (reason === "ban") expect((await post(`/api/admin/users/${await userId("bob@example.com")}`, { banned: true }, admin, "PATCH")).status).toBe(200);
    else expect((await post("/api/auth/" + reason, {}, bob)).ok).toBe(true);
    expect(await recipients()).toHaveLength(0);
  });

  it("pauses on account switch and lets the original owner resume", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const d = await subscribe("https://push.test/switch", admin);
    expect((await claim(d.deviceSecret, bob, { releaseForReplacement: false })).status).toBe(409);
    expect(await recipients()).toHaveLength(0);
    expect((await claim(d.deviceSecret, admin)).status).toBe(200);
    expect(await recipients()).toHaveLength(1);
  });

  it("rechecks the session before retrying a failed push", async () => {
    const admin = await bootstrap();
    await subscribe("https://push.test/retry", admin);
    const fetchImpl = vi.fn(async () => new Response(null, { status: 503 }));
    await deliverMessage(accountsEnv, normalizeMessage({ body: "private" }), {}, {
      fetchImpl, sleep: async () => { await post("/api/auth/sign-out", {}, admin); },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("omits question content and action fields from the notification", () => {
    const question = { ...normalizeMessage({ body: "private" }), choices: ["approve"], passkeyChoices: ["approve"], allowText: true };
    expect(notificationPayload(accountsEnv, question, "q1")).toEqual({
      title: "Review requested", body: "Open the app to review.", messageId: "q1",
      id: "q-q1", url: "/messages/q1", level: question.level,
    });
  });

  it("cancels a scheduled send when the admin has been demoted", async () => {
    const admin = await bootstrap();
    await subscribe("https://push.test/scheduled", admin);
    const id = await userId("admin@example.com");
    const target = { sender: "user:" + id, identities: (await recipients()).map(d => d.notification_identity) };
    await env.DB.prepare("INSERT INTO scheduled (id, payload, scheduled_at, status, created_at) VALUES ('demoted', ?, 1, 'pending', 1)")
      .bind(JSON.stringify({ target, input: normalizeMessage({ body: "private" }) })).run();
    await env.DB.prepare("UPDATE users SET role = 'user' WHERE id = ?").bind(id).run();
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }));
    await runDueScheduled(accountsEnv, Date.now(), { fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await env.DB.prepare("SELECT status FROM scheduled WHERE id = 'demoted'").first("status")).toBe("failed");
  });
});
