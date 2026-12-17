import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { api } from "../workers/api";
import { SESSION_TTL_MS, createSessionValue } from "../workers/auth";
import type { Env, Scope } from "../workers/types";
import { sha256Hex } from "../workers/util";
import { FIXTURES, MASTER_KEY } from "./fixtures";
import { ORIGIN, callWorker, resetTables } from "./worker-helpers";

const IP = "203.0.113.7";
const bearer = (credential: string, extra: Record<string, string> = {}) => ({
  Authorization: `Bearer ${credential}`, "Content-Type": "application/json", ...extra,
});

function fakeLimiter(allow: number): { keys: string[]; limiter: RateLimit } {
  const keys: string[] = [];
  return {
    keys,
    limiter: { limit: async ({ key }) => { keys.push(key); return { success: keys.length <= allow }; } },
  };
}

interface TokenInfo {
  id: string; name: string; scopes: Scope[]; createdAt: number; lastUsedAt: number | null; revokedAt: number | null;
}

async function createToken(scopes: Scope[], name = scopes.join("+")): Promise<{ token: string; info: TokenInfo }> {
  const res = await callWorker("/api/admin/tokens", { method: "POST", headers: bearer(MASTER_KEY), body: JSON.stringify({ name, scopes }) });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { token: string; apiToken: TokenInfo };
  return { token: body.token, info: body.apiToken };
}

async function signIn(): Promise<string> {
  const res = await callWorker("/api/admin/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ masterKey: MASTER_KEY }) });
  expect(res.status).toBe(200);
  return (res.headers.get("Set-Cookie") ?? "").split(";")[0];
}

const subscribeDevice = (endpoint: string, headers: Record<string, string> = {}) =>
  callWorker("/api/subscribe", {
    method: "POST", headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ endpoint, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }),
  });

beforeEach(() => resetTables(["devices", "messages", "push_logs", "scheduled", "api_tokens"], false));

const SESSION_ONLY = new Set(["POST /api/admin/passkeys/register/options", "POST /api/admin/passkeys/register"]);
const ROUTE_ACCESS: Record<string, Scope | "public" | "device" | "accounts"> = {
  "GET /api/account/mode": "public", "POST /api/account/bootstrap": "accounts", "POST /api/account/admin-session": "accounts",
  "POST /api/account/invite/lookup": "accounts", "POST /api/account/invite/redeem": "accounts",
  "GET /api/admin/users": "accounts", "PATCH /api/admin/users/:id": "accounts", "DELETE /api/admin/users/:id": "accounts",
  "POST /api/admin/invites": "accounts", "DELETE /api/admin/invites/:id": "accounts",
  "GET /api/account/devices": "accounts", "POST /api/account/devices/claim": "accounts",
  "PATCH /api/account/devices/:id": "accounts", "DELETE /api/account/devices/:id": "accounts",
  "GET /api/account/tokens": "accounts", "POST /api/account/tokens": "accounts", "DELETE /api/account/tokens/:id": "accounts",
  "GET /api/account/passkeys": "accounts", "POST /api/account/passkeys/register/options": "accounts",
  "POST /api/account/passkeys/register": "accounts", "DELETE /api/account/passkeys/:id": "accounts",
  "POST /api/account/password-reset/request": "accounts", "POST /api/account/password-reset/lookup": "accounts",
  "POST /api/account/password-reset": "accounts", "POST /api/admin/users/:id/reset": "accounts",
  "GET /api/vapid-key": "public", "GET /api/version": "public", "POST /api/subscribe": "public",
  "POST /api/admin/session": "public", "GET /api/admin/session": "public", "DELETE /api/admin/session": "public",
  "GET /api/admin/tokens": "admin", "POST /api/admin/tokens": "admin", "DELETE /api/admin/tokens/:id": "admin",
  "GET /api/admin/passkeys": "admin", "POST /api/admin/passkeys/register/options": "admin",
  "POST /api/admin/passkeys/register": "admin", "DELETE /api/admin/passkeys/:id": "admin",
  "PUT /api/me/subscription": "device", "GET /api/me": "device", "POST /api/me/seen": "device", "PATCH /api/me": "device",
  "GET /api/me/messages": "device", "GET /api/me/summary": "device", "POST /api/me/messages/read-all": "device",
  "GET /api/me/messages/:id": "device", "POST /api/me/messages/:id/read": "device", "POST /api/me/messages/:id/unread": "device",
  "DELETE /api/me/messages/:id": "device", "POST /api/me/messages/:id/answer": "device", "POST /api/me/messages/:id/answer/challenge": "device",
  "GET /api/questions/:id": "send", "POST /api/questions/:id/cancel": "send", "GET /api/admin/stats": "read", "POST /api/send": "notify", "POST /api/schedule": "notify",
  "GET /api/scheduled": "read", "DELETE /api/scheduled/:id": "admin", "GET /api/devices": "read",
  "PATCH /api/devices/:id": "admin", "DELETE /api/devices/:id": "admin", "POST /api/devices/:id/rotate-key": "admin",
  "POST /api/devices/bulk": "admin", "GET /api/groups": "admin", "POST /api/groups": "admin", "PATCH /api/groups/:id": "admin",
  "DELETE /api/groups/:id": "admin", "GET /api/messages": "read", "POST /api/messages/read-all": "admin",
  "GET /api/messages/:id": "read", "POST /api/messages/:id/read": "admin", "DELETE /api/messages/:id": "admin",
  "GET /api/silences": "admin", "POST /api/silences": "admin", "DELETE /api/silences/:id": "admin", "GET /api/logs": "read",
};
const BELOW: Record<Scope, Scope[]> = { notify: ["read"], send: ["read", "notify"], read: ["send"], admin: ["send", "read"] };

describe("route access", () => {
  const routes = [...new Set(api.routes.filter((r) => r.method !== "ALL").map((r) => `${r.method} ${r.path}`))];

  it("lists every registered route", () => {
    expect(routes.sort()).toEqual(Object.keys(ROUTE_ACCESS).sort());
  });

  it("hides account routes in master mode", async () => {
    for (const [route, access] of Object.entries(ROUTE_ACCESS)) {
      if (access !== "accounts") continue;
      const [method, path] = route.split(" ");
      const res = await callWorker(path.replace(/:id/g, "x"), { method, headers: bearer(MASTER_KEY), body: method === "GET" ? undefined : "{}" });
      expect(res.status, route).toBe(404);
    }
    expect((await callWorker("/api/auth/get-session")).status).toBe(404);
  });

  it("rejects every non-public route without credentials", async () => {
    for (const route of routes) {
      if (ROUTE_ACCESS[route] === "public" || ROUTE_ACCESS[route] === "accounts") continue;
      const [method, path] = route.split(" ");
      expect((await callWorker(path.replace(/:id/g, "x"), { method, headers: { "Content-Type": "application/json" } })).status, route).toBe(401);
    }
  });

  it("enforces each route's scope", async () => {
    const tokens = new Map<string, string>();
    const tokenFor = async (scopes: Scope[]) => {
      const key = scopes.join("+");
      if (!tokens.has(key)) tokens.set(key, (await createToken(scopes)).token);
      return tokens.get(key)!;
    };
    for (const [route, access] of Object.entries(ROUTE_ACCESS)) {
      if (access === "public" || access === "device" || access === "accounts") continue;
      const [method, rawPath] = route.split(" ");
      const path = rawPath.replace(/:id/g, "x");
      const body = method === "GET" || method === "DELETE" ? undefined : JSON.stringify({ body: "walk", scheduledAt: Date.now() + 3600_000 });
      expect((await callWorker(path, { method, headers: bearer(await tokenFor(BELOW[access])), body })).status, `${route} below`).toBe(403);
      for (const scopes of [[access], ["admin"]] as Scope[][]) {
        const allowed = await callWorker(path, { method, headers: bearer(await tokenFor(scopes)), body });
        if (SESSION_ONLY.has(route)) expect(allowed.status, `${route} with ${scopes}`).toBe(403);
        else expect([401, 403], `${route} with ${scopes}`).not.toContain(allowed.status);
      }
      expect([401, 403], `${route} master`).not.toContain((await callWorker(path, { method, headers: bearer(MASTER_KEY), body })).status);
    }
  });
});

describe("API tokens", () => {
  it("restricts notifications-only tokens and rejects expired tokens", async () => {
    const { token, info } = await createToken(["notify"]);
    const send = (extra: object) => callWorker("/api/send", { method: "POST", headers: bearer(token),
      body: JSON.stringify({ body: "ok", deviceKeys: ["phone"], ...extra }) });
    expect((await send({})).status).toBe(200);
    expect((await send({ choices: ["yes", "no"] })).status).toBe(403);
    expect((await send({ delete: true, id: "x" })).status).toBe(403);
    await env.DB.prepare("UPDATE api_tokens SET expires_at = 1 WHERE id = ?").bind(info.id).run();
    expect((await send({})).status).toBe(401);
  });
  it("creates a bb_ token, shows it once and never returns the hash", async () => {
    const { token, info } = await createToken(["send", "read"], "ci");
    expect(token).toMatch(/^bb_[A-Za-z0-9_-]{43}$/);
    expect(info).toMatchObject({ name: "ci", scopes: ["send", "read"], lastUsedAt: null, revokedAt: null });
    const hash = await sha256Hex(token);
    expect((await env.DB.prepare("SELECT token_hash FROM api_tokens WHERE id = ?").bind(info.id).first<{ token_hash: string }>())?.token_hash).toBe(hash);
    const text = await (await callWorker("/api/admin/tokens", { headers: bearer(MASTER_KEY) })).text();
    expect(text).not.toContain(hash);
    expect(text).not.toContain(token);
    expect(text).not.toContain("token_hash");
    expect((JSON.parse(text) as { tokens: TokenInfo[] }).tokens.map((t) => t.id)).toEqual([info.id]);
  });

  it("validates name and scopes", async () => {
    for (const payload of [{ scopes: ["send"] }, { name: "x", scopes: [] }, { name: "x", scopes: ["root"] }]) {
      expect((await callWorker("/api/admin/tokens", { method: "POST", headers: bearer(MASTER_KEY), body: JSON.stringify(payload) })).status).toBe(400);
    }
  });

  it("records last use and stops working once revoked", async () => {
    const { token, info } = await createToken(["read"]);
    expect((await callWorker("/api/devices", { headers: bearer(token) })).status).toBe(200);
    const getLastUsed = () => env.DB.prepare("SELECT last_used_at FROM api_tokens WHERE id = ?").bind(info.id).first<{ last_used_at: number }>();
    expect((await getLastUsed())?.last_used_at).toBeGreaterThan(0);

    await env.DB.prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?").bind(Date.now() - 1000, info.id).run();
    const before = await getLastUsed();
    await callWorker("/api/devices", { headers: bearer(token) });
    expect((await getLastUsed())?.last_used_at).toBe(before?.last_used_at);

    expect((await callWorker(`/api/admin/tokens/${info.id}`, { method: "DELETE", headers: bearer(MASTER_KEY) })).status).toBe(200);
    expect((await callWorker("/api/devices", { headers: bearer(token) })).status).toBe(401);
    expect((await callWorker(`/api/admin/tokens/${info.id}`, { method: "DELETE", headers: bearer(MASTER_KEY) })).status).toBe(404);
    const { tokens } = (await (await callWorker("/api/admin/tokens", { headers: bearer(MASTER_KEY) })).json()) as { tokens: TokenInfo[] };
    expect(tokens[0].revokedAt).toBeGreaterThan(0);
  });

  it("enforces scopes across admin, Bark /push, and subscribe approval", async () => {
    await subscribeDevice("https://push.example.com/first");
    const { token: admin } = await createToken(["admin"]);
    const { token: send } = await createToken(["send"]);
    const { token: read } = await createToken(["read"]);
    expect((await callWorker("/api/admin/tokens", { headers: bearer(admin) })).status).toBe(200);
    expect((await callWorker("/api/admin/tokens", { headers: bearer(send) })).status).toBe(403);

    const push = (cred: string) => callWorker("/push", { method: "POST", headers: bearer(cred), body: JSON.stringify({ device_keys: ["nobody123456789012"], body: "x" }) });
    expect((await push(send)).status).toBe(200);
    expect((await push(read)).status).toBe(403);
    expect((await push("bb_wrong")).status).toBe(401);

    expect(((await (await subscribeDevice("https://push.example.com/admin", bearer(admin))).json()) as { pending: boolean }).pending).toBe(false);
    expect(((await (await subscribeDevice("https://push.example.com/send", bearer(send))).json()) as { pending: boolean }).pending).toBe(true);
  });
});

describe("admin session", () => {
  it("signs in with the master key, sets hardened cookie, grants /api/*, and signs out", async () => {
    const res = await callWorker("/api/admin/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ masterKey: MASTER_KEY }) });
    expect(res.status).toBe(200);
    const cookie = res.headers.get("Set-Cookie") ?? "";
    expect(cookie).toMatch(/^bb_admin=\d+\.[A-Za-z0-9_-]{43}; /);
    for (const attr of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/", "Max-Age=43200"]) expect(cookie).toContain(attr);
    const pair = cookie.split(";")[0];
    expect(await (await callWorker("/api/admin/session", { headers: { Cookie: pair } })).json()).toMatchObject({ authenticated: true });
    expect(await (await callWorker("/api/admin/session")).json()).toMatchObject({ authenticated: false });

    for (const [path, status] of [["/api/devices", 200], ["/api/admin/tokens", 200], ["/api/me", 401], ["/api/me/messages", 401]] as const) {
      expect((await callWorker(path, { headers: { Cookie: pair } })).status).toBe(status);
    }
    const out = await callWorker("/api/admin/session", { method: "DELETE" });
    expect(out.status).toBe(200);
    expect(out.headers.get("Set-Cookie")).toMatch(/^bb_admin=; .*Max-Age=0/);
  });

  it("rejects wrong master keys, enforces CSRF, rejects bad cookies, and approves subscribe", async () => {
    const { keys, limiter } = fakeLimiter(2);
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await callWorker("/api/admin/session", { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": IP }, body: JSON.stringify({ masterKey: "guess" }) }, { AUTH_LIMITER: limiter });
      statuses.push(r.status);
      expect(r.headers.get("Set-Cookie")).toBeNull();
    }
    expect(statuses).toEqual([401, 401, 429]);
    expect(keys).toEqual(Array(3).fill(`auth:${IP}`));

    const cookie = await signIn();
    const send = (headers: Record<string, string>) =>
      callWorker("/api/send", { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, ...headers }, body: JSON.stringify({ body: "csrf" }) });
    for (const [hdrs, status] of [
      [{ Origin: "https://evil.example" }, 403], [{ "Sec-Fetch-Site": "cross-site" }, 403], [{}, 403],
      [{ Origin: ORIGIN }, 200], [{ "Sec-Fetch-Site": "same-origin" }, 200],
    ] as const) expect((await send(hdrs as Record<string, string>)).status).toBe(status);
    expect((await callWorker("/api/devices", { headers: { Cookie: cookie, Origin: "https://evil.example" } })).status).toBe(200);
    expect((await callWorker("/api/send", { method: "POST", headers: bearer(MASTER_KEY, { Origin: "https://evil.example" }), body: JSON.stringify({ body: "bearer" }) })).status).toBe(200);

    const expired = await createSessionValue(MASTER_KEY, Date.now() - SESSION_TTL_MS - 1000);
    const valid = await createSessionValue(MASTER_KEY);
    const [expiresAt, signature] = valid.split(".");
    const rotated = await createSessionValue("previous-master-key");
    for (const value of [expired, `${Number(expiresAt) + 1}.${signature}`, `${expiresAt}.${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`, `${expiresAt}`, "garbage", rotated]) {
      expect((await callWorker("/api/devices", { headers: { Cookie: `bb_admin=${value}` } })).status, value).toBe(401);
    }
    expect((await callWorker("/api/devices", { headers: { Cookie: `bb_admin=${valid}` } })).status).toBe(200);
    expect((await callWorker("/api/devices", { headers: { Cookie: "bb_admin=1.bad" } }, { AUTH_LIMITER: fakeLimiter(0).limiter })).status).toBe(429);

    await subscribeDevice("https://push.example.com/first");
    const sub = await subscribeDevice("https://push.example.com/admin-browser", { Cookie: cookie, Origin: ORIGIN });
    expect(((await sub.json()) as { pending: boolean }).pending).toBe(false);
  });
});

describe("auth & send limiters", () => {
  it("rate limits bad credentials/devices/MCP/subscribe and skips missing/valid creds", async () => {
    const { keys, limiter } = fakeLimiter(3);
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push((await callWorker("/api/devices", { headers: bearer(`wrong-${i}`, { "CF-Connecting-IP": IP }) }, { AUTH_LIMITER: limiter })).status);
    }
    expect(statuses).toEqual([401, 401, 401, 429, 429]);
    expect(new Set(keys)).toEqual(new Set([`auth:${IP}`]));

    const none = fakeLimiter(0);
    expect((await callWorker("/api/devices", {}, { AUTH_LIMITER: none.limiter })).status).toBe(401);
    expect((await callWorker("/api/devices", { headers: bearer(MASTER_KEY) }, { AUTH_LIMITER: none.limiter })).status).toBe(200);
    expect(none.keys).toEqual([]);
    expect((await callWorker("/api/me", { headers: { Authorization: "Device wrong" } }, { AUTH_LIMITER: none.limiter })).status).toBe(429);
    expect((await callWorker("/mcp", { method: "POST", headers: bearer("wrong") }, { AUTH_LIMITER: none.limiter })).status).toBe(429);

    const one = fakeLimiter(1);
    expect((await callWorker("/unknownDeviceKey123456/hello", {}, { AUTH_LIMITER: one.limiter })).status).toBe(404);
    const bark429 = await callWorker("/unknownDeviceKey123456/hello", {}, { AUTH_LIMITER: one.limiter });
    expect(bark429.status).toBe(429);
    expect(await bark429.json()).toMatchObject({ code: 429 });
    expect((await callWorker("/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ device_key: "unknownDeviceKey123456", body: "x" }) }, { AUTH_LIMITER: one.limiter })).status).toBe(429);

    await subscribeDevice("https://push.example.com/first");
    const oracle = fakeLimiter(1);
    const guess = (n: number) => callWorker("/api/subscribe", { method: "POST", headers: bearer(`guess-${n}`), body: JSON.stringify({ endpoint: `https://push.example.com/guess-${n}`, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }) }, { AUTH_LIMITER: oracle.limiter });
    expect((await guess(1)).status).toBe(200);
    expect((await guess(2)).status).toBe(429);
  });

  it("rate limits sends across /api/send, /api/schedule and Bark and allows when binding missing", async () => {
    const { token } = await createToken(["send"]);
    const { keys, limiter } = fakeLimiter(0);
    const overrides = { SEND_LIMITER: limiter };
    expect((await callWorker("/api/send", { method: "POST", headers: bearer(token), body: JSON.stringify({ body: "x" }) }, overrides)).status).toBe(429);
    expect((await callWorker("/api/schedule", { method: "POST", headers: bearer(token), body: JSON.stringify({ body: "x", scheduledAt: Date.now() + 60_000 }) }, overrides)).status).toBe(429);
    expect(keys).toEqual(Array(2).fill(`send:${await sha256Hex(token)}`));

    const device = (await (await subscribeDevice("https://push.example.com/bark")).json()) as { deviceKey: string };
    expect((await callWorker(`/${device.deviceKey}/hello`, {}, overrides)).status).toBe(429);
    expect(keys.at(-1)).toBe(`send:device:${device.deviceKey}`);
    expect((await env.DB.prepare("SELECT COUNT(*) AS count FROM scheduled").first<{ count: number }>())?.count).toBe(0);
    expect((await callWorker("/api/send", { method: "POST", headers: bearer(MASTER_KEY), body: JSON.stringify({ body: "x" }) }, { SEND_LIMITER: undefined })).status).toBe(200);

    const testEnv = env as unknown as Env;
    expect(typeof testEnv.AUTH_LIMITER?.limit).toBe("function");
    expect(typeof testEnv.SEND_LIMITER?.limit).toBe("function");
  });
});

describe("CORS", () => {
  const preflight = (path: string, origin = "https://third-party.example", overrides: Partial<Env> = {}) =>
    callWorker(path, { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" } }, overrides);

  it("answers preflight with * (or CORS_ORIGINS) on public endpoints and sends none on private endpoints", async () => {
    for (const path of ["/api/send", "/api/schedule", "/api/vapid-key", "/api/version"]) {
      const res = await preflight(path);
      expect(res.status, path).toBe(204);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
      expect(res.headers.get("Access-Control-Allow-Headers")?.toLowerCase()).toContain("authorization");
      expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    }
    expect((await callWorker("/api/send", { method: "POST", headers: bearer(MASTER_KEY, { Origin: "https://third-party.example" }), body: JSON.stringify({ body: "cors" }) })).headers.get("Access-Control-Allow-Origin")).toBe("*");

    const overrides = { CORS_ORIGINS: "https://a.example, https://b.example" };
    expect((await preflight("/api/send", "https://b.example", overrides)).headers.get("Access-Control-Allow-Origin")).toBe("https://b.example");
    expect((await preflight("/api/send", "https://c.example", overrides)).headers.get("Access-Control-Allow-Origin")).toBeNull();

    const origin = { Origin: "https://third-party.example" };
    for (const [path, headers] of [["/api/devices", bearer(MASTER_KEY, origin)], ["/api/me", { Authorization: "Device x", ...origin }], ["/api/admin/session", origin], ["/api/admin/tokens", bearer(MASTER_KEY, origin)]] as const) {
      expect((await callWorker(path, { headers })).headers.get("Access-Control-Allow-Origin"), path).toBeNull();
      expect((await preflight(path)).headers.get("Access-Control-Allow-Origin"), `${path} preflight`).toBeNull();
    }
  });
});
