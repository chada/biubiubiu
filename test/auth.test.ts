import { env, createExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { api } from "../workers/api";
import worker from "../workers/app";
import { SESSION_TTL_MS, createSessionValue } from "../workers/auth";
import type { Env, Scope } from "../workers/types";
import { sha256Hex } from "../workers/util";
import { FIXTURES, MASTER_KEY } from "./fixtures";

const ORIGIN = "https://pwa.test";
const IP = "203.0.113.7";

function call(path: string, init: RequestInit = {}, envOverrides: Partial<Env> = {}): Promise<Response> {
  const request = new Request(`${ORIGIN}${path}`, init);
  const testEnv = { ...(env as unknown as Env), ...envOverrides };
  return worker.fetch(request as unknown as Parameters<typeof worker.fetch>[0], testEnv, createExecutionContext());
}

function bearer(credential: string, extra: Record<string, string> = {}): Record<string, string> {
  return { Authorization: `Bearer ${credential}`, "Content-Type": "application/json", ...extra };
}

/** A fake Rate Limiting binding that allows the first `allow` calls and records every key. */
function fakeLimiter(allow: number): { keys: string[]; limiter: RateLimit } {
  const keys: string[] = [];
  return {
    keys,
    limiter: {
      limit: async ({ key }) => {
        keys.push(key);
        return { success: keys.length <= allow };
      },
    },
  };
}

interface TokenInfo {
  id: string;
  name: string;
  scopes: Scope[];
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}

async function createToken(scopes: Scope[], name = scopes.join("+")): Promise<{ token: string; info: TokenInfo }> {
  const res = await call("/api/admin/tokens", {
    method: "POST",
    headers: bearer(MASTER_KEY),
    body: JSON.stringify({ name, scopes }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { token: string; apiToken: TokenInfo };
  return { token: body.token, info: body.apiToken };
}

/** Signs in with the master key and returns the `bb_admin=<value>` cookie pair. */
async function signIn(): Promise<string> {
  const res = await call("/api/admin/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ masterKey: MASTER_KEY }),
  });
  expect(res.status).toBe(200);
  return (res.headers.get("Set-Cookie") ?? "").split(";")[0];
}

async function subscribeDevice(endpoint: string, headers: Record<string, string> = {}) {
  return call("/api/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ endpoint, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }),
  });
}

beforeEach(async () => {
  for (const table of ["devices", "messages", "push_logs", "scheduled", "api_tokens"]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
});

// ---------------------------------------------------------------- route walk

/**
 * Every /api route and who may call it. A new route must be added here, or the walk fails.
 * "accounts" routes answer 404 in master mode; accounts.test.ts walks them in accounts mode.
 */
/** Admin routes an API token may not use, even with the admin scope. */
const SESSION_ONLY = new Set(["POST /api/admin/passkeys/register/options", "POST /api/admin/passkeys/register"]);

const ROUTE_ACCESS: Record<string, Scope | "public" | "device" | "accounts"> = {
  "GET /api/account/mode": "public",
  "POST /api/account/bootstrap": "accounts",
  "POST /api/account/admin-session": "accounts",
  "POST /api/account/invite/lookup": "accounts",
  "POST /api/account/invite/redeem": "accounts",
  "GET /api/admin/users": "accounts",
  "PATCH /api/admin/users/:id": "accounts",
  "DELETE /api/admin/users/:id": "accounts",
  "POST /api/admin/invites": "accounts",
  "DELETE /api/admin/invites/:id": "accounts",
  "GET /api/account/devices": "accounts",
  "POST /api/account/devices/claim": "accounts",
  "PATCH /api/account/devices/:id": "accounts",
  "DELETE /api/account/devices/:id": "accounts",
  "GET /api/account/tokens": "accounts",
  "POST /api/account/tokens": "accounts",
  "DELETE /api/account/tokens/:id": "accounts",
  "GET /api/account/passkeys": "accounts",
  "POST /api/account/passkeys/register/options": "accounts",
  "POST /api/account/passkeys/register": "accounts",
  "DELETE /api/account/passkeys/:id": "accounts",
  "POST /api/account/password-reset/request": "accounts",
  "POST /api/account/password-reset/lookup": "accounts",
  "POST /api/account/password-reset": "accounts",
  "POST /api/admin/users/:id/reset": "accounts",
  "GET /api/vapid-key": "public",
  "GET /api/version": "public",
  "POST /api/subscribe": "public",
  "POST /api/admin/session": "public",
  "GET /api/admin/session": "public",
  "DELETE /api/admin/session": "public",
  "GET /api/admin/tokens": "admin",
  "POST /api/admin/tokens": "admin",
  "DELETE /api/admin/tokens/:id": "admin",
  "GET /api/admin/passkeys": "admin",
  "POST /api/admin/passkeys/register/options": "admin",
  "POST /api/admin/passkeys/register": "admin",
  "DELETE /api/admin/passkeys/:id": "admin",
  "GET /api/me": "device",
  "POST /api/me/seen": "device",
  "PATCH /api/me": "device",
  "GET /api/me/messages": "device",
  "GET /api/me/summary": "device",
  "POST /api/me/messages/read-all": "device",
  "GET /api/me/messages/:id": "device",
  "POST /api/me/messages/:id/read": "device",
  "POST /api/me/messages/:id/unread": "device",
  "DELETE /api/me/messages/:id": "device",
  "POST /api/me/messages/:id/answer": "device",
  "POST /api/me/messages/:id/answer/challenge": "device",
  "GET /api/questions/:id": "send",
  "GET /api/admin/stats": "read",
  "POST /api/send": "send",
  "POST /api/schedule": "send",
  "GET /api/scheduled": "read",
  "DELETE /api/scheduled/:id": "admin",
  "GET /api/devices": "read",
  "PATCH /api/devices/:id": "admin",
  "DELETE /api/devices/:id": "admin",
  "POST /api/devices/:id/rotate-key": "admin",
  "POST /api/devices/bulk": "admin",
  "GET /api/groups": "admin",
  "POST /api/groups": "admin",
  "PATCH /api/groups/:id": "admin",
  "DELETE /api/groups/:id": "admin",
  "GET /api/messages": "read",
  "POST /api/messages/read-all": "admin",
  "GET /api/messages/:id": "read",
  "POST /api/messages/:id/read": "admin",
  "DELETE /api/messages/:id": "admin",
  "GET /api/silences": "admin",
  "POST /api/silences": "admin",
  "DELETE /api/silences/:id": "admin",
  "GET /api/logs": "read",
};

/** A token whose scopes fall just short of `scope`. */
const BELOW: Record<Scope, Scope[]> = { send: ["read"], read: ["send"], admin: ["send", "read"] };

describe("route access", () => {
  const routes = [
    ...new Set(api.routes.filter((r) => r.method !== "ALL").map((r) => `${r.method} ${r.path}`)),
  ];

  it("lists every registered route", () => {
    expect(routes.sort()).toEqual(Object.keys(ROUTE_ACCESS).sort());
  });

  it("hides account routes in master mode", async () => {
    for (const [route, access] of Object.entries(ROUTE_ACCESS)) {
      if (access !== "accounts") continue;
      const [method, path] = route.split(" ");
      const res = await call(path.replace(/:id/g, "x"), { method, headers: bearer(MASTER_KEY), body: method === "GET" ? undefined : "{}" });
      expect(res.status, route).toBe(404);
    }
    expect((await call("/api/auth/get-session")).status).toBe(404);
  });

  it("rejects every non-public route without credentials", async () => {
    for (const route of routes) {
      if (ROUTE_ACCESS[route] === "public" || ROUTE_ACCESS[route] === "accounts") continue;
      const [method, path] = route.split(" ");
      const res = await call(path.replace(/:id/g, "x"), { method, headers: { "Content-Type": "application/json" } });
      expect(res.status, route).toBe(401);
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

      const denied = await call(path, { method, headers: bearer(await tokenFor(BELOW[access])), body });
      expect(denied.status, `${route} below scope`).toBe(403);

      for (const scopes of [[access], ["admin"]] as Scope[][]) {
        const allowed = await call(path, { method, headers: bearer(await tokenFor(scopes)), body });
        // Enrolling a passkey needs a person at the dashboard (or the master key), never a token.
        if (SESSION_ONLY.has(route)) expect(allowed.status, `${route} with ${scopes}`).toBe(403);
        else expect([401, 403], `${route} with ${scopes}`).not.toContain(allowed.status);
      }
      const master = await call(path, { method, headers: bearer(MASTER_KEY), body });
      expect([401, 403], `${route} with master key`).not.toContain(master.status);
    }
  });
});

// ---------------------------------------------------------------- API tokens

describe("API tokens", () => {
  it("creates a bb_ token, shows it once and never returns the hash", async () => {
    const { token, info } = await createToken(["send", "read"], "ci");
    expect(token).toMatch(/^bb_[A-Za-z0-9_-]{43}$/);
    expect(info).toMatchObject({ name: "ci", scopes: ["send", "read"], lastUsedAt: null, revokedAt: null });

    const hash = await sha256Hex(token);
    const row = await env.DB.prepare("SELECT token_hash FROM api_tokens WHERE id = ?").bind(info.id).first<{ token_hash: string }>();
    expect(row?.token_hash).toBe(hash);

    const list = await call("/api/admin/tokens", { headers: bearer(MASTER_KEY) });
    const text = await list.text();
    expect(text).not.toContain(hash);
    expect(text).not.toContain(token);
    expect(text).not.toContain("token_hash");
    const { tokens } = JSON.parse(text) as { tokens: TokenInfo[] };
    expect(tokens.map((t) => t.id)).toEqual([info.id]);
  });

  it("validates name and scopes", async () => {
    for (const payload of [{ scopes: ["send"] }, { name: "x", scopes: [] }, { name: "x", scopes: ["root"] }]) {
      const res = await call("/api/admin/tokens", { method: "POST", headers: bearer(MASTER_KEY), body: JSON.stringify(payload) });
      expect(res.status).toBe(400);
    }
  });

  it("records last use and stops working once revoked", async () => {
    const { token, info } = await createToken(["read"]);
    expect((await call("/api/devices", { headers: bearer(token) })).status).toBe(200);
    const used = await env.DB.prepare("SELECT last_used_at FROM api_tokens WHERE id = ?").bind(info.id).first<{ last_used_at: number }>();
    expect(used?.last_used_at).toBeGreaterThan(0);

    // A second use within the minute does not write again.
    await env.DB.prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?").bind(Date.now() - 1000, info.id).run();
    const before = await env.DB.prepare("SELECT last_used_at FROM api_tokens WHERE id = ?").bind(info.id).first<{ last_used_at: number }>();
    await call("/api/devices", { headers: bearer(token) });
    const after = await env.DB.prepare("SELECT last_used_at FROM api_tokens WHERE id = ?").bind(info.id).first<{ last_used_at: number }>();
    expect(after?.last_used_at).toBe(before?.last_used_at);

    const revoke = await call(`/api/admin/tokens/${info.id}`, { method: "DELETE", headers: bearer(MASTER_KEY) });
    expect(revoke.status).toBe(200);
    expect((await call("/api/devices", { headers: bearer(token) })).status).toBe(401);
    const again = await call(`/api/admin/tokens/${info.id}`, { method: "DELETE", headers: bearer(MASTER_KEY) });
    expect(again.status).toBe(404);

    const { tokens } = (await (await call("/api/admin/tokens", { headers: bearer(MASTER_KEY) })).json()) as { tokens: TokenInfo[] };
    expect(tokens[0].revokedAt).toBeGreaterThan(0);
  });

  it("lets an admin token manage tokens but not a send token", async () => {
    const { token: admin } = await createToken(["admin"]);
    const { token: send } = await createToken(["send"]);
    expect((await call("/api/admin/tokens", { headers: bearer(admin) })).status).toBe(200);
    expect((await call("/api/admin/tokens", { headers: bearer(send) })).status).toBe(403);
  });

  it("works for Bark /push with device_keys only with the send scope", async () => {
    const { token: send } = await createToken(["send"]);
    const { token: read } = await createToken(["read"]);
    const push = (credential: string) =>
      call("/push", { method: "POST", headers: bearer(credential), body: JSON.stringify({ device_keys: ["nobody123456789012"], body: "x" }) });
    expect((await push(send)).status).toBe(200);
    expect((await push(read)).status).toBe(403);
    expect((await push("bb_wrong")).status).toBe(401);
  });

  it("approves a subscribe with an admin token but not a send token", async () => {
    await subscribeDevice("https://push.example.com/first");
    const { token: admin } = await createToken(["admin"]);
    const { token: send } = await createToken(["send"]);
    const a = (await (await subscribeDevice("https://push.example.com/admin", bearer(admin))).json()) as { pending: boolean };
    const s = (await (await subscribeDevice("https://push.example.com/send", bearer(send))).json()) as { pending: boolean };
    expect(a.pending).toBe(false);
    expect(s.pending).toBe(true);
  });
});

// ---------------------------------------------------------------- admin session

describe("admin session", () => {
  it("signs in with the master key and sets a hardened cookie", async () => {
    const res = await call("/api/admin/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ masterKey: MASTER_KEY }),
    });
    expect(res.status).toBe(200);
    const cookie = res.headers.get("Set-Cookie") ?? "";
    expect(cookie).toMatch(/^bb_admin=\d+\.[A-Za-z0-9_-]{43}; /);
    for (const attr of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/", "Max-Age=43200"]) {
      expect(cookie).toContain(attr);
    }

    const status = await call("/api/admin/session", { headers: { Cookie: cookie.split(";")[0] } });
    expect(await status.json()).toMatchObject({ authenticated: true });
    const anonymous = await call("/api/admin/session");
    expect(await anonymous.json()).toMatchObject({ authenticated: false });
  });

  it("rejects a wrong master key and rate limits repeated failures", async () => {
    const { keys, limiter } = fakeLimiter(2);
    const attempt = () =>
      call(
        "/api/admin/session",
        { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": IP }, body: JSON.stringify({ masterKey: "guess" }) },
        { AUTH_LIMITER: limiter }
      );
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      const res = await attempt();
      statuses.push(res.status);
      expect(res.headers.get("Set-Cookie")).toBeNull();
    }
    expect(statuses).toEqual([401, 401, 429]);
    expect(keys).toEqual(Array(3).fill(`auth:${IP}`));
  });

  it("grants admin on /api/* but not on /api/me", async () => {
    const cookie = await signIn();
    expect((await call("/api/devices", { headers: { Cookie: cookie } })).status).toBe(200);
    expect((await call("/api/admin/tokens", { headers: { Cookie: cookie } })).status).toBe(200);
    expect((await call("/api/me", { headers: { Cookie: cookie } })).status).toBe(401);
    expect((await call("/api/me/messages", { headers: { Cookie: cookie } })).status).toBe(401);
  });

  it("rejects cross-origin unsafe requests that ride on the cookie", async () => {
    const cookie = await signIn();
    const send = (headers: Record<string, string>) =>
      call("/api/send", { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, ...headers }, body: JSON.stringify({ body: "csrf" }) });

    expect((await send({ Origin: "https://evil.example" })).status).toBe(403);
    expect((await send({ "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect((await send({})).status).toBe(403);
    expect((await send({ Origin: ORIGIN })).status).toBe(200);
    expect((await send({ "Sec-Fetch-Site": "same-origin" })).status).toBe(200);
    // Safe methods need no proof, and Bearer requests are unaffected.
    expect((await call("/api/devices", { headers: { Cookie: cookie, Origin: "https://evil.example" } })).status).toBe(200);
    const withBearer = await call("/api/send", {
      method: "POST",
      headers: bearer(MASTER_KEY, { Origin: "https://evil.example" }),
      body: JSON.stringify({ body: "bearer" }),
    });
    expect(withBearer.status).toBe(200);
  });

  it("signs out by clearing the cookie", async () => {
    const res = await call("/api/admin/session", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(res.headers.get("Set-Cookie")).toMatch(/^bb_admin=; .*Max-Age=0/);
  });

  it("rejects expired, tampered and rotated-key cookies", async () => {
    const expired = await createSessionValue(MASTER_KEY, Date.now() - SESSION_TTL_MS - 1000);
    const valid = await createSessionValue(MASTER_KEY);
    const [expiresAt, signature] = valid.split(".");
    const tampered = [
      `${Number(expiresAt) + 1}.${signature}`,
      // Flip the first character: the last one carries 2 padding bits that may not change the MAC.
      `${expiresAt}.${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`,
      `${expiresAt}`,
      "garbage",
    ];
    const rotated = await createSessionValue("previous-master-key");

    for (const value of [expired, ...tampered, rotated]) {
      const res = await call("/api/devices", { headers: { Cookie: `bb_admin=${value}` } });
      expect(res.status, value).toBe(401);
    }
    expect((await call("/api/devices", { headers: { Cookie: `bb_admin=${valid}` } })).status).toBe(200);
  });

  it("counts a bad cookie as a failed authentication", async () => {
    const { limiter } = fakeLimiter(0);
    const res = await call("/api/devices", { headers: { Cookie: "bb_admin=1.bad" } }, { AUTH_LIMITER: limiter });
    expect(res.status).toBe(429);
  });

  it("approves a device subscribed with the session cookie", async () => {
    await subscribeDevice("https://push.example.com/first");
    const cookie = await signIn();
    const res = await subscribeDevice("https://push.example.com/admin-browser", { Cookie: cookie, Origin: ORIGIN });
    expect(((await res.json()) as { pending: boolean }).pending).toBe(false);
  });
});

// ---------------------------------------------------------------- rate limiting

describe("auth limiter", () => {
  it("returns 429 after repeated bad keys, keyed by client IP", async () => {
    const { keys, limiter } = fakeLimiter(3);
    const statuses = [];
    for (let i = 0; i < 5; i++) {
      const res = await call("/api/devices", { headers: bearer(`wrong-${i}`, { "CF-Connecting-IP": IP }) }, { AUTH_LIMITER: limiter });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([401, 401, 401, 429, 429]);
    expect(new Set(keys)).toEqual(new Set([`auth:${IP}`]));
  });

  it("does not count missing credentials or successful ones", async () => {
    const { keys, limiter } = fakeLimiter(0);
    expect((await call("/api/devices", {}, { AUTH_LIMITER: limiter })).status).toBe(401);
    expect((await call("/api/devices", { headers: bearer(MASTER_KEY) }, { AUTH_LIMITER: limiter })).status).toBe(200);
    expect(keys).toEqual([]);
  });

  it("limits bad device secrets and bad MCP credentials", async () => {
    const { limiter } = fakeLimiter(0);
    const me = await call("/api/me", { headers: { Authorization: "Device wrong" } }, { AUTH_LIMITER: limiter });
    expect(me.status).toBe(429);
    const mcp = await call("/mcp", { method: "POST", headers: bearer("wrong") }, { AUTH_LIMITER: limiter });
    expect(mcp.status).toBe(429);
  });

  it("returns a Bark 429 envelope for repeated unknown device keys", async () => {
    const { limiter } = fakeLimiter(1);
    const first = await call("/unknownDeviceKey123456/hello", {}, { AUTH_LIMITER: limiter });
    expect(first.status).toBe(404);
    const second = await call("/unknownDeviceKey123456/hello", {}, { AUTH_LIMITER: limiter });
    expect(second.status).toBe(429);
    expect(await second.json()).toMatchObject({ code: 429 });

    const push = await call(
      "/push",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ device_key: "unknownDeviceKey123456", body: "x" }) },
      { AUTH_LIMITER: limiter }
    );
    expect(push.status).toBe(429);
  });

  it("closes the subscribe pending oracle for invalid keys", async () => {
    await subscribeDevice("https://push.example.com/first");
    const { limiter } = fakeLimiter(1);
    const guess = (n: number) =>
      call(
        "/api/subscribe",
        {
          method: "POST",
          headers: bearer(`guess-${n}`),
          body: JSON.stringify({ endpoint: `https://push.example.com/guess-${n}`, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }),
        },
        { AUTH_LIMITER: limiter }
      );
    expect((await guess(1)).status).toBe(200);
    expect((await guess(2)).status).toBe(429);
  });
});

describe("send limiter", () => {
  it("returns 429 on /api/send, /api/schedule and Bark once the sender is over the limit", async () => {
    const { token } = await createToken(["send"]);
    const { keys, limiter } = fakeLimiter(0);
    const overrides = { SEND_LIMITER: limiter };

    const send = await call("/api/send", { method: "POST", headers: bearer(token), body: JSON.stringify({ body: "x" }) }, overrides);
    expect(send.status).toBe(429);
    const schedule = await call(
      "/api/schedule",
      { method: "POST", headers: bearer(token), body: JSON.stringify({ body: "x", scheduledAt: Date.now() + 60_000 }) },
      overrides
    );
    expect(schedule.status).toBe(429);
    expect(keys).toEqual(Array(2).fill(`send:${await sha256Hex(token)}`));

    const device = (await (await subscribeDevice("https://push.example.com/bark")).json()) as { deviceKey: string };
    const bark = await call(`/${device.deviceKey}/hello`, {}, overrides);
    expect(bark.status).toBe(429);
    expect(keys.at(-1)).toBe(`send:device:${device.deviceKey}`);

    const scheduled = await env.DB.prepare("SELECT COUNT(*) AS count FROM scheduled").first<{ count: number }>();
    expect(scheduled?.count).toBe(0);
  });

  it("allows sends when the binding is missing", async () => {
    const res = await call(
      "/api/send",
      { method: "POST", headers: bearer(MASTER_KEY), body: JSON.stringify({ body: "x" }) },
      { SEND_LIMITER: undefined }
    );
    expect(res.status).toBe(200);
  });

  it("has both rate limiting bindings configured", () => {
    const testEnv = env as unknown as Env;
    expect(typeof testEnv.AUTH_LIMITER?.limit).toBe("function");
    expect(typeof testEnv.SEND_LIMITER?.limit).toBe("function");
  });
});

// ---------------------------------------------------------------- CORS

describe("CORS", () => {
  const preflight = (path: string, origin = "https://third-party.example", overrides: Partial<Env> = {}) =>
    call(
      path,
      {
        method: "OPTIONS",
        headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" },
      },
      overrides
    );

  it("answers preflight for the public send endpoints with *", async () => {
    for (const path of ["/api/send", "/api/schedule", "/api/vapid-key", "/api/version"]) {
      const res = await preflight(path);
      expect(res.status, path).toBe(204);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
      expect(res.headers.get("Access-Control-Allow-Headers")?.toLowerCase()).toContain("authorization");
      expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    }
    const send = await call("/api/send", {
      method: "POST",
      headers: bearer(MASTER_KEY, { Origin: "https://third-party.example" }),
      body: JSON.stringify({ body: "cors" }),
    });
    expect(send.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("restricts origins to CORS_ORIGINS when set", async () => {
    const overrides = { CORS_ORIGINS: "https://a.example, https://b.example" };
    const allowed = await preflight("/api/send", "https://b.example", overrides);
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe("https://b.example");
    const other = await preflight("/api/send", "https://c.example", overrides);
    expect(other.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("sends no CORS headers on admin, device, session and token endpoints", async () => {
    const origin = { Origin: "https://third-party.example" };
    for (const [path, headers] of [
      ["/api/devices", bearer(MASTER_KEY, origin)],
      ["/api/me", { Authorization: "Device x", ...origin }],
      ["/api/admin/session", origin],
      ["/api/admin/tokens", bearer(MASTER_KEY, origin)],
    ] as const) {
      const res = await call(path, { headers });
      expect(res.headers.get("Access-Control-Allow-Origin"), path).toBeNull();
      const pre = await preflight(path);
      expect(pre.headers.get("Access-Control-Allow-Origin"), `${path} preflight`).toBeNull();
    }
  });
});
