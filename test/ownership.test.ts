import * as deviceStore from "../workers/store";
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MASTER_KEY, FIXTURES } from "./fixtures";
import { ORIGIN, bootstrap, call, get, member, post, resetAccounts, userId } from "./account-helpers";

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
  await env.DB.prepare("INSERT INTO push_logs (message_id, device_id, status, created_at, device_identity) SELECT ?, id, 'sent', ?, notification_identity FROM devices WHERE id = ?")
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

  it("never moves a device that another account owns", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const carol = await member(admin, "carol@example.com");
    const device = await subscribe("https://push.test/shared", bob);

    const asCarol = await subscribe("https://push.test/shared", carol, device.deviceSecret);
    expect(asCarol).toMatchObject({ owned: false, ownedByOther: true });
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
  it("separates inboxes and rotates the send key on transfer", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const carol = await member(admin, "carol@example.com");
    const d = await subscribe("https://push.test/shared", bob);
    await deliver(d.id);
    await env.DB.prepare("UPDATE messages SET choices = '[]', allow_text = 1 WHERE id = 'm1'").run();
    const key = () => env.DB.prepare("SELECT device_key FROM devices WHERE id = ?").bind(d.id).first("device_key");
    const before = await key();
    expect((await claim(d.deviceSecret, carol, { transfer: true })).status).toBe(200);
    expect(await key()).not.toBe(before);
    expect((await me("/messages/m1", d.deviceSecret, carol)).status).toBe(404);
    expect((await me("/messages/m1/answer", d.deviceSecret, carol, "POST")).status).toBe(404);
    expect(await (await me("/messages", d.deviceSecret, carol)).json()).toMatchObject({ messages: [], unread: 0 });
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

  it("takes a device from another account only with transfer, keeping its approval state", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const carol = await member(admin, "carol@example.com");
    const device = await subscribe("https://push.test/ipad", bob);
    await env.DB.prepare("UPDATE devices SET disabled = 1 WHERE id = ?").bind(device.id).run();

    const refused = await claim(device.deviceSecret, carol);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ reason: "owned_by_other" });

    const moved = await claim(device.deviceSecret, carol, { transfer: true });
    expect(moved.status).toBe(200);
    expect(await owner(device.id)).toEqual({ owner_id: await userId("carol@example.com"), disabled: 1 });

    const bobsList = (await (await get("/api/account/devices", bob)).json()) as { devices: unknown[] };
    expect(bobsList.devices).toEqual([]);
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
  it("shows each device's owner and reassigns devices", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    await member(admin, "carol@example.com");
    const device = await subscribe("https://push.test/bob", bob);

    const list = (await (await get("/api/devices", admin)).json()) as { devices: Array<{ id: string; owner: unknown }> };
    expect(list.devices.find((d) => d.id === device.id)?.owner).toMatchObject({ email: "bob@example.com" });

    const carolId = await userId("carol@example.com");
    expect((await post(`/api/devices/${device.id}`, { ownerId: carolId }, admin, "PATCH")).status).toBe(200);
    expect((await owner(device.id))?.owner_id).toBe(carolId);
    expect((await post(`/api/devices/${device.id}`, { ownerId: null }, admin, "PATCH")).status).toBe(200);
    expect((await owner(device.id))?.owner_id).toBeNull();
    expect((await post(`/api/devices/${device.id}`, { ownerId: "nobody" }, admin, "PATCH")).status).toBe(400);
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
    await env.DB.prepare("UPDATE devices SET owner_id = NULL WHERE id = ?").bind(device.id).run();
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
    expect(await (await rawClaim(device.deviceSecret, bob, { transfer: true })).json()).toMatchObject({ reason: "confirmation_required" });
    const expected = await snapshot(device.deviceSecret, bob);
    await env.DB.prepare("UPDATE devices SET owner_id = NULL WHERE id = ?").bind(device.id).run();
    await env.DB.prepare("UPDATE devices SET owner_id = ? WHERE id = ?").bind(await userId("admin@example.com"), device.id).run();
    expect(await (await rawClaim(device.deviceSecret, bob, { ...expected, transfer: true })).json()).toMatchObject({ reason: "snapshot_changed" });
    expect((await owner(device.id))?.owner_id).toBe(await userId("admin@example.com"));
  });

  it("allows only one of concurrent transfers from the same snapshot", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const carol = await member(admin, "carol@example.com");
    const device = await subscribe("https://push.test/race", admin);
    const b = await snapshot(device.deviceSecret, bob), c = await snapshot(device.deviceSecret, carol);
    const results = await Promise.all([rawClaim(device.deviceSecret, bob, { ...b, transfer: true }), rawClaim(device.deviceSecret, carol, { ...c, transfer: true })]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const bodies = await Promise.all(results.map(r => r.json()));
    expect(bodies).toContainEqual(expect.objectContaining({ claimed: true, changes: 1 }));
    expect(bodies).toContainEqual(expect.objectContaining({ reason: "snapshot_changed" }));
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

  it("does not overwrite an admin reassignment after request validation but before UPDATE", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const carol = await member(admin, "carol@example.com");
    const d = await subscribe("https://push.test/write-race", admin);
    const expected = await snapshot(d.deviceSecret, carol);
    const bobId = await userId("bob@example.com");
    const real = deviceStore.claimDeviceOwner;
    vi.spyOn(deviceStore, "claimDeviceOwner").mockImplementationOnce(async (...args) => {
      await deviceStore.setDeviceOwner(env.DB, d.id, bobId);
      return real(...args);
    });
    const res = await rawClaim(d.deviceSecret, carol, { ...expected, transfer: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "snapshot_changed" });
    expect((await owner(d.id))?.owner_id).toBe(bobId);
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

  it("preserves approval through admin changes, transfer and idempotent claims", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const d = await subscribe("https://push.test/toggle", admin);
    for (const disabled of [true, false, true]) {
      expect((await post(`/api/devices/${d.id}`, { disabled }, admin, "PATCH")).status).toBe(200);
      expect(await (await me("", d.deviceSecret, admin)).json()).toMatchObject({ device: { approval: disabled ? "disabled" : "active" } });
    }
    expect((await claim(d.deviceSecret, bob, { transfer: true })).status).toBe(200);
    expect((await owner(d.id))?.disabled).toBe(2);
    expect(await (await claim(d.deviceSecret, bob)).json()).toMatchObject({ changes: 0, device: { approval: "disabled" } });
    expect((await me("", d.deviceSecret, bob, "PATCH", { approval: "active" })).status).toBe(400);
    expect((await post(`/api/account/devices/${d.id}`, { disabled: false }, bob, "PATCH")).status).toBe(400);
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
    expect(await (await claim(d.deviceSecret, admin)).json()).toMatchObject({ device: { approval: "disabled" } });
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
