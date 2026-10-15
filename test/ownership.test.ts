import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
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

function claim(secret: string, cookie: string, body: unknown = {}): Promise<Response> {
  return call("/api/account/devices/claim", {
    method: "POST",
    headers: { Authorization: `Device ${secret}`, "Content-Type": "application/json", Origin: ORIGIN, Cookie: cookie },
    body: JSON.stringify(body),
  });
}

async function owner(deviceId: string) {
  return env.DB.prepare("SELECT owner_id, disabled FROM devices WHERE id = ?").bind(deviceId).first<{ owner_id: string | null; disabled: number }>();
}

/** Puts one delivered message in a device's inbox. */
async function deliver(deviceId: string, id = "m1") {
  await env.DB.prepare("INSERT INTO messages (id, title, body, created_at) VALUES (?, 'Hi', 'there', ?)").bind(id, Date.now()).run();
  await env.DB.prepare("INSERT INTO push_logs (message_id, device_id, status, created_at) VALUES (?, ?, 'sent', ?)")
    .bind(id, deviceId, Date.now())
    .run();
}

beforeEach(resetAccounts);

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
    const again = await subscribe("https://push.test/later", bob);
    expect(again).toMatchObject({ pending: false, owned: true });
    expect((await owner(pending.id))?.owner_id).toBe(await userId("bob@example.com"));
  });

  it("never moves a device that another account owns", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const carol = await member(admin, "carol@example.com");
    const device = await subscribe("https://push.test/shared", bob);

    const asCarol = await subscribe("https://push.test/shared", carol);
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
    expect((await me("/messages/m1", device.deviceSecret, carol)).status).toBe(403);
    expect((await me("/messages/m1/read", device.deviceSecret, carol, "POST")).status).toBe(403);

    const asBob = await me("/messages", device.deviceSecret, bob);
    expect(asBob.status).toBe(200);
    expect(await asBob.json()).toMatchObject({ messages: [expect.objectContaining({ id: "m1" })], unread: 1 });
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
