import { env } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runDueScheduled } from "../workers/scheduled";
import type { Env } from "../workers/types";
import { FIXTURES, MASTER_KEY } from "./fixtures";
import { putInGroups } from "./group-helpers";
import { bootstrap, call, get, member, post, resetAccounts, userId } from "./account-helpers";

const realFetch = globalThis.fetch;
/** Push endpoints the Worker sent to, in order. */
const pushed: string[] = [];

beforeAll(() => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://push.test/")) {
      pushed.push(url);
      return new Response(null, { status: 201 });
    }
    return realFetch(input, init);
  });
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(async () => {
  await resetAccounts();
  await env.DB.prepare("DELETE FROM delivery_budgets").run();
  await env.DB.prepare("DELETE FROM scheduled").run();
  pushed.length = 0;
});

/** Subscribes a device signed in as `cookie` (so it is owned and approved); returns its key. */
async function device(name: string, cookie: string, group = "default"): Promise<{ id: string; deviceKey: string }> {
  const res = await post(
    "/api/subscribe",
    { endpoint: `https://push.test/${name}`, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } },
    cookie
  );
  expect(res.status).toBe(200);
  const registered = (await res.json()) as { id: string; deviceKey: string };
  await putInGroups(registered.id, [group]);
  return registered;
}

async function personalToken(cookie: string, name = "script"): Promise<{ token: string; id: string }> {
  const res = await post("/api/account/tokens", { name }, cookie);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { token: string; apiToken: { id: string } };
  return { token: body.token, id: body.apiToken.id };
}

function send(token: string, body: Record<string, unknown>, path = "/api/send"): Promise<Response> {
  return call(path, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Admin and two members, each with one device in group "ops". */
async function household() {
  const admin = await bootstrap();
  const bob = await member(admin, "bob@example.com");
  const carol = await member(admin, "carol@example.com");
  const bobs = await device("bob", bob, "ops");
  const carols = await device("carol", carol, "ops");
  return { admin, bob, carol, bobs, carols };
}

describe("personal tokens", () => {
  it("are send-only, listed for their owner, and shown with their owner to admins", async () => {
    const { admin, bob, carol } = await household();
    const { token, id } = await personalToken(bob);
    expect(token).toMatch(/^bb_/);

    const mine = (await (await get("/api/account/tokens", bob)).json()) as { tokens: Array<{ id: string }> };
    expect(mine.tokens.map((t) => t.id)).toEqual([id]);
    const carols = (await (await get("/api/account/tokens", carol)).json()) as { tokens: unknown[] };
    expect(carols.tokens).toEqual([]);

    // Read and admin endpoints are out of reach.
    for (const path of ["/api/devices", "/api/messages", "/api/admin/tokens"]) {
      const res = await call(path, { headers: { Authorization: `Bearer ${token}` } });
      expect(res.status, path).toBe(403);
    }

    const all = (await (await get("/api/admin/tokens", admin)).json()) as {
      tokens: Array<{ id: string; scopes: string[]; owner?: { email: string } }>;
    };
    expect(all.tokens.find((t) => t.id === id)).toMatchObject({ scopes: ["send"], owner: { email: "bob@example.com" } });
  });

  it("only their owner can revoke them (or an admin)", async () => {
    const { admin, bob, carol } = await household();
    const { token, id } = await personalToken(bob);
    expect((await post(`/api/account/tokens/${id}`, {}, carol, "DELETE")).status).toBe(404);
    expect((await send(token, { body: "still works" })).status).toBe(200);
    expect((await post(`/api/account/tokens/${id}`, {}, bob, "DELETE")).status).toBe(200);
    expect((await send(token, { body: "revoked" })).status).toBe(401);

    const other = await personalToken(carol);
    expect((await post(`/api/admin/tokens/${other.id}`, {}, admin, "DELETE")).status).toBe(200);
    expect((await send(other.token, { body: "revoked by admin" })).status).toBe(401);
  });

  it("stop working when the account is disabled, and go away with it", async () => {
    const { admin, bob } = await household();
    const { token } = await personalToken(bob);
    const bobId = await userId("bob@example.com");
    expect((await post(`/api/admin/users/${bobId}`, { banned: true }, admin, "PATCH")).status).toBe(200);
    expect((await send(token, { body: "x" })).status).toBe(401);
    await post(`/api/admin/users/${bobId}`, { banned: false }, admin, "PATCH");
    expect((await send(token, { body: "x" })).status).toBe(200);

    await call(`/api/admin/users/${bobId}`, { method: "DELETE", headers: { Cookie: admin, Origin: "https://pwa.test" } });
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM api_tokens").first("n")).toBe(0);
  });
});

describe("sends with a personal token reach only the owner's devices", () => {
  it("caps personal credentials and drops queued work after revocation", async () => {
    const { bob } = await household();
    const { token, id } = await personalToken(bob);
    const at = Date.now() + 60000;
    expect((await send(token, { body: "later", scheduledAt: at })).status).toBe(200);
    for (let n = 1; n < 10; n++) await personalToken(bob);
    expect((await post("/api/account/tokens", { name: "extra" }, bob)).status).toBe(429);
    await post("/api/account/tokens/" + id, {}, bob, "DELETE");
    expect(await runDueScheduled(env as unknown as Env, at + 1)).toEqual({ sent: 0, failed: 1 });
    expect(pushed).toEqual([]);
  });

  it("binds approvals to the personal account and caps open questions across tokens", async () => {
    const { bob } = await household();
    const first = await personalToken(bob);
    const second = await personalToken(bob);
    for (let i = 0; i < 21; i++) {
      const response = await send(i % 2 ? first.token : second.token, { body: "Review?", choices: ["Deny", "Approve"] });
      expect(response.status).toBe(i < 20 ? 200 : 429);
    }
    expect(pushed).toEqual(Array(20).fill("https://push.test/bob"));
  });

  it("with no target, a group, a userId label or another account's device keys", async () => {
    const { bob, bobs, carols } = await household();
    const { token } = await personalToken(bob);

    for (const body of [{}, { toGroup: "ops" }, { deviceKeys: [bobs.deviceKey, carols.deviceKey] }]) {
      pushed.length = 0;
      const res = await send(token, { body: "hi", ...body });
      expect(await res.json(), JSON.stringify(body)).toMatchObject({ total: 1, sent: 1 });
      expect(pushed).toEqual(["https://push.test/bob"]);
    }

    pushed.length = 0;
    const other = await send(token, { body: "hi", deviceKeys: [carols.deviceKey] });
    expect(await other.json()).toMatchObject({ total: 0 });
    expect(pushed).toEqual([]);
  });

  it("on the Bark /push route with device_keys", async () => {
    const { bob, bobs, carols } = await household();
    const { token } = await personalToken(bob);
    const res = await send(token, { body: "bark", device_keys: [bobs.deviceKey, carols.deviceKey] }, "/push");
    expect(await res.json()).toMatchObject({ data: { total: 1, sent: 1 } });
    expect(pushed).toEqual(["https://push.test/bob"]);
  });

  it("over MCP", async () => {
    const { bob } = await household();
    const { token } = await personalToken(bob);
    const res = await call("/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "send_notification", arguments: { body: "from an agent", to_group: "ops" } },
      }),
    });
    const body = (await res.json()) as { result?: { content?: Array<{ text?: string }>; isError?: boolean } };
    expect(body.result?.isError).toBeFalsy();
    expect(JSON.parse(body.result?.content?.[0]?.text ?? "{}")).toMatchObject({ total: 1 });
    expect(pushed).toEqual(["https://push.test/bob"]);
  });

  it("when scheduled, and not after the account is disabled", async () => {
    const { admin, bob } = await household();
    const { token } = await personalToken(bob);
    const at = Date.now() + 3600_000;
    expect((await send(token, { body: "later", toGroup: "ops", scheduledAt: at }, "/api/schedule")).status).toBe(200);
    expect((await send(token, { body: "later too", scheduledAt: at }, "/api/schedule")).status).toBe(200);

    const stored = await env.DB.prepare("SELECT payload FROM scheduled").all<{ payload: string }>();
    for (const row of stored.results) expect(JSON.parse(row.payload).target.ownerScope).toBe(await userId("bob@example.com"));

    // Disable Bob before the second one is due: only the first goes out.
    const first = await runDueScheduled(env as unknown as Env, at + 1000);
    expect(first).toEqual({ sent: 2, failed: 0 });
    expect(pushed).toEqual(["https://push.test/bob", "https://push.test/bob"]);

    await send(token, { body: "after ban", scheduledAt: at }, "/api/schedule");
    await post(`/api/admin/users/${await userId("bob@example.com")}`, { banned: true }, admin, "PATCH");
    pushed.length = 0;
    expect(await runDueScheduled(env as unknown as Env, at + 2000)).toEqual({ sent: 0, failed: 1 });
    expect(pushed).toEqual([]);
    const failed = await env.DB.prepare("SELECT error FROM scheduled WHERE status = 'failed'").first<{ error: string }>();
    expect(failed?.error).toBe("account no longer active");
  });

  it("cannot delete history that also went to other accounts", async () => {
    const { bob } = await household();
    const { token } = await personalToken(bob);
    // An instance send to everyone, then Bob's own with the same notification id.
    await send(MASTER_KEY, { body: "everyone", id: "status" });
    await send(token, { body: "just bob", id: "build" });
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM messages").first("n")).toBe(2);

    expect((await send(token, { delete: true, id: "status" })).status).toBe(200);
    expect((await send(token, { delete: true, id: "build" })).status).toBe(200);
    const left = await env.DB.prepare("SELECT notif_id FROM messages").all<{ notif_id: string }>();
    expect(left.results.map((r) => r.notif_id)).toEqual(["status"]);
  });
});

describe("instance tokens", () => {
  it("still reach every device", async () => {
    await household();
    const res = await send(MASTER_KEY, { body: "all", toGroup: "ops" });
    expect(await res.json()).toMatchObject({ total: 2 });
  });
});
