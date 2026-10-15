import { env, createExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { normalizeInviteCode, newInviteCode } from "../workers/account-api";
import worker from "../workers/app";
import { hashPassword, verifyPassword } from "../workers/password";
import type { Env } from "../workers/types";
import { MASTER_KEY } from "./fixtures";

const ORIGIN = "https://pwa.test";
const PASSWORD = "correct horse battery";
const accountsEnv = { ...(env as unknown as Env), AUTH_MODE: "accounts" } as Env;

function call(path: string, init: RequestInit = {}, envOverrides: Partial<Env> = {}): Promise<Response> {
  const request = new Request(`${ORIGIN}${path}`, init);
  const testEnv = { ...accountsEnv, ...envOverrides };
  return worker.fetch(request as unknown as Parameters<typeof worker.fetch>[0], testEnv, createExecutionContext());
}

/** A same-origin JSON request, optionally carrying cookies. */
function post(path: string, body: unknown, cookie = "", method = "POST"): Promise<Response> {
  return call(path, {
    method,
    headers: { "Content-Type": "application/json", Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
}

function get(path: string, cookie = ""): Promise<Response> {
  return call(path, { headers: cookie ? { Cookie: cookie } : {} });
}

/** The `name=value` pairs from a response's Set-Cookie headers, ready for a Cookie header. */
function cookiesFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((pair) => !pair.endsWith("="))
    .join("; ");
}

async function bootstrap(email = "admin@example.com"): Promise<string> {
  const res = await post("/api/account/bootstrap", { masterKey: MASTER_KEY, email, name: "Admin", password: PASSWORD });
  expect(res.status).toBe(200);
  return cookiesFrom(res);
}

async function invite(adminCookie: string, email: string, role = "user") {
  const res = await post("/api/admin/invites", { email, role }, adminCookie);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { url: string; code: string; invite: { id: string } };
  return { ...body, token: body.url.split("#")[1] };
}

/** Invites and redeems a member; returns the member's PWA session cookie. */
async function member(adminCookie: string, email: string): Promise<string> {
  const { token } = await invite(adminCookie, email);
  const res = await post("/api/account/invite/redeem", { token, name: email.split("@")[0], password: PASSWORD });
  expect(res.status).toBe(200);
  return cookiesFrom(res);
}

async function userId(email: string): Promise<string> {
  const row = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: string }>();
  return row!.id;
}

beforeEach(async () => {
  for (const table of ["sessions", "accounts", "invites", "verifications", "devices", "api_tokens", "users"]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
});

describe("passwords", () => {
  it("hashes with PBKDF2 and records the iteration count", async () => {
    const hash = await hashPassword(PASSWORD, 2_000);
    expect(hash).toMatch(/^pbkdf2-sha256\$2000\$[\w-]{22}\$[\w-]{43}$/);
    expect(await verifyPassword({ hash, password: PASSWORD })).toBe(true);
    expect(await verifyPassword({ hash, password: "wrong password" })).toBe(false);
    expect(await verifyPassword({ hash: "scrypt$abc", password: PASSWORD })).toBe(false);
  });

  it("uses PASSWORD_ITERATIONS for new accounts", async () => {
    const res = await call(
      "/api/account/bootstrap",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ masterKey: MASTER_KEY, email: "admin@example.com", name: "Admin", password: PASSWORD }),
      },
      { PASSWORD_ITERATIONS: "5000" }
    );
    expect(res.status).toBe(200);
    const row = await env.DB.prepare("SELECT password FROM accounts").first<{ password: string }>();
    expect(row?.password).toMatch(/^pbkdf2-sha256\$5000\$/);
  });
});

describe("mode", () => {
  it("reports the mode and whether the first admin exists", async () => {
    expect(await (await get("/api/account/mode")).json()).toMatchObject({ mode: "accounts", hasUsers: false });
    await bootstrap();
    expect(await (await get("/api/account/mode")).json()).toMatchObject({ mode: "accounts", hasUsers: true });
    const master = await call("/api/account/mode", {}, { AUTH_MODE: undefined });
    expect(await master.json()).toEqual({ success: true, mode: "master" });
  });

  it("exposes only the Better Auth routes the app uses", async () => {
    for (const path of ["/api/auth/sign-up/email", "/api/auth/admin/list-users", "/api/auth/admin/create-user", "/api/auth/update-user"]) {
      const res = await post(path, { email: "x@example.com", password: PASSWORD, name: "x" });
      expect(res.status, path).toBe(404);
    }
    expect((await get("/api/auth/get-session")).status).toBe(200);
  });
});

describe("bootstrap", () => {
  it("creates the first admin, assigns existing devices and signs in to the dashboard", async () => {
    await env.DB.prepare(
      "INSERT INTO devices (id, device_key, endpoint, p256dh, auth, created_at, updated_at) VALUES ('d1', 'k1', 'e1', 'p', 'a', 1, 1)"
    ).run();
    const res = await post("/api/account/bootstrap", { masterKey: MASTER_KEY, email: "Admin@Example.com", name: "Admin", password: PASSWORD });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ user: { email: "admin@example.com", role: "admin" }, devicesAssigned: 1 });

    const cookie = res.headers.getSetCookie().find((c) => c.includes("bb.session_token="))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Max-Age=43200/);

    const id = await userId("admin@example.com");
    const device = await env.DB.prepare("SELECT owner_id FROM devices WHERE id = 'd1'").first<{ owner_id: string }>();
    expect(device?.owner_id).toBe(id);
    const user = await env.DB.prepare("SELECT email_verified FROM users WHERE id = ?").bind(id).first<{ email_verified: number }>();
    expect(user?.email_verified).toBe(1);

    const session = await get("/api/admin/session", cookiesFrom(res));
    expect(await session.json()).toMatchObject({ authenticated: true, account: { email: "admin@example.com", name: "Admin" } });
  });

  it("needs the master key and works only once", async () => {
    const wrong = await post("/api/account/bootstrap", { masterKey: "nope", email: "a@example.com", name: "A", password: PASSWORD });
    expect(wrong.status).toBe(401);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first("n")).toBe(0);

    await bootstrap();
    const again = await post("/api/account/bootstrap", { masterKey: MASTER_KEY, email: "b@example.com", name: "B", password: PASSWORD });
    expect(again.status).toBe(409);
  });

  it("validates the email and password", async () => {
    for (const payload of [
      { email: "not-an-email", name: "A", password: PASSWORD },
      { email: "a@example.com", name: "A", password: "short" },
      { email: "a@example.com", name: "", password: PASSWORD },
    ]) {
      const res = await post("/api/account/bootstrap", { masterKey: MASTER_KEY, ...payload });
      expect(res.status).toBe(400);
    }
  });
});

describe("sessions", () => {
  it("dashboard sign-in needs the admin role", async () => {
    const admin = await bootstrap();
    await member(admin, "bob@example.com");

    const asMember = await post("/api/account/admin-session", { email: "bob@example.com", password: PASSWORD });
    expect(asMember.status).toBe(403);
    expect(cookiesFrom(asMember)).toBe("");
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions WHERE kind = 'admin'").first("n")).toBe(1);

    const wrong = await post("/api/account/admin-session", { email: "admin@example.com", password: "wrong password" });
    expect(wrong.status).toBe(401);

    const ok = await post("/api/account/admin-session", { email: "admin@example.com", password: PASSWORD });
    expect(ok.status).toBe(200);
    expect((await get("/api/admin/tokens", cookiesFrom(ok))).status).toBe(200);
  });

  it("a PWA session never opens the admin API, even for an admin", async () => {
    await bootstrap();
    const res = await post("/api/auth/sign-in/email", { email: "admin@example.com", password: PASSWORD });
    expect(res.status).toBe(200);
    const pwa = cookiesFrom(res);
    expect((await get("/api/admin/tokens", pwa)).status).toBe(403);
    expect(await (await get("/api/admin/session", pwa)).json()).toMatchObject({ authenticated: false });
  });

  it("admin sessions expire 12 h after creation, even when refreshed", async () => {
    const admin = await bootstrap();
    expect((await get("/api/admin/tokens", admin)).status).toBe(200);

    // A refresh (get-session past updateAge) must keep kind = 'admin'.
    await env.DB.prepare("UPDATE sessions SET expires_at = ?").bind(Date.now() + 3600_000).run();
    expect((await get("/api/auth/get-session", admin)).status).toBe(200);
    expect(await env.DB.prepare("SELECT kind FROM sessions").first("kind")).toBe("admin");

    await env.DB.prepare("UPDATE sessions SET created_at = ?").bind(Date.now() - 13 * 3600_000).run();
    expect((await get("/api/admin/tokens", admin)).status).toBe(401);
  });

  it("rejects cross-origin writes with a session cookie", async () => {
    const admin = await bootstrap();
    const res = await call("/api/admin/invites", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.test", Cookie: admin },
      body: JSON.stringify({ email: "x@example.com" }),
    });
    expect(res.status).toBe(403);
  });

  it("signing out of the dashboard ends the account session", async () => {
    const admin = await bootstrap();
    const out = await call("/api/admin/session", { method: "DELETE", headers: { Cookie: admin, Origin: ORIGIN } });
    expect(out.status).toBe(200);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions").first("n")).toBe(0);
    expect((await get("/api/admin/tokens", admin)).status).toBe(401);
  });

  it("rate-limits sign-in attempts per IP and email", async () => {
    await bootstrap();
    let calls = 0;
    const limiter = { limit: async () => ({ success: ++calls <= 2 }) } as RateLimit;
    const res = await call(
      "/api/auth/sign-in/email",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ email: "admin@example.com", password: PASSWORD }),
      },
      { ACCOUNT_LIMITER: limiter }
    );
    expect(res.status).toBe(200);
    const limited = await call(
      "/api/auth/sign-in/email",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ email: "admin@example.com", password: PASSWORD }),
      },
      { ACCOUNT_LIMITER: limiter }
    );
    expect(limited.status).toBe(429);
  });
});

describe("invites", () => {
  it("creates a one-time link and code, both bound to the invited email", async () => {
    const admin = await bootstrap();
    const { url, code, token } = await invite(admin, "Carol@Example.com");
    expect(url).toMatch(/^https:\/\/pwa\.test\/join#[\w-]{43}$/);
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    const stored = await env.DB.prepare("SELECT token_hash, code_hash FROM invites").first<Record<string, string>>();
    expect(JSON.stringify(stored)).not.toContain(token);

    const lookup = await post("/api/account/invite/lookup", { code: code.toLowerCase().replace("-", " ") });
    expect(await lookup.json()).toMatchObject({ invite: { email: "carol@example.com", role: "user" } });

    // The email in the body is ignored: the account gets the invited address.
    const redeem = await post("/api/account/invite/redeem", { code, email: "mallory@example.com", name: "Carol", password: PASSWORD });
    expect(redeem.status).toBe(200);
    expect(await redeem.json()).toMatchObject({ user: { email: "carol@example.com", role: "user" } });
    expect(await (await get("/api/auth/get-session", cookiesFrom(redeem))).json()).toMatchObject({
      user: { email: "carol@example.com", emailVerified: true },
    });

    const reuse = await post("/api/account/invite/redeem", { token, name: "Carol", password: PASSWORD });
    expect(reuse.status).toBe(401);
  });

  it("rejects expired, revoked and unknown invites", async () => {
    const admin = await bootstrap();
    const expired = await invite(admin, "old@example.com");
    await env.DB.prepare("UPDATE invites SET expires_at = ?").bind(Date.now() - 1).run();
    expect((await post("/api/account/invite/redeem", { token: expired.token, name: "Old", password: PASSWORD })).status).toBe(401);

    const revoked = await invite(admin, "gone@example.com");
    const del = await call(`/api/admin/invites/${revoked.invite.id}`, { method: "DELETE", headers: { Cookie: admin, Origin: ORIGIN } });
    expect(del.status).toBe(200);
    expect((await post("/api/account/invite/redeem", { token: revoked.token, name: "Gone", password: PASSWORD })).status).toBe(401);

    expect((await post("/api/account/invite/lookup", { code: "AAAA-AAAA" })).status).toBe(401);
  });

  it("a new invite replaces an unused one for the same email", async () => {
    const admin = await bootstrap();
    const first = await invite(admin, "dave@example.com");
    await invite(admin, "dave@example.com");
    expect((await post("/api/account/invite/lookup", { token: first.token })).status).toBe(401);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM invites").first("n")).toBe(1);
  });

  it("refuses to invite an existing account", async () => {
    const admin = await bootstrap();
    expect((await post("/api/admin/invites", { email: "admin@example.com" }, admin)).status).toBe(409);
    expect((await post("/api/admin/invites", { email: "x@example.com", role: "root" }, admin)).status).toBe(400);
  });

  it("generates unambiguous codes and normalizes typed ones", () => {
    for (let i = 0; i < 50; i++) expect(newInviteCode()).toMatch(/^[ABCDEFGHJKMNPQRSTVWXYZ2-9]{4}-[ABCDEFGHJKMNPQRSTVWXYZ2-9]{4}$/);
    expect(normalizeInviteCode(" ab3d-ef9h ")).toBe("AB3DEF9H");
  });
});

describe("user management", () => {
  it("lists users with their device counts and open invites", async () => {
    const admin = await bootstrap();
    await env.DB.prepare(
      "INSERT INTO devices (id, device_key, endpoint, p256dh, auth, created_at, updated_at, owner_id) VALUES ('d1', 'k1', 'e1', 'p', 'a', 1, 1, ?)"
    )
      .bind(await userId("admin@example.com"))
      .run();
    await invite(admin, "pending@example.com");
    const body = (await (await get("/api/admin/users", admin)).json()) as {
      users: Array<{ email: string; role: string; deviceCount: number }>;
      invites: Array<{ email: string }>;
    };
    expect(body.users).toEqual([expect.objectContaining({ email: "admin@example.com", role: "admin", deviceCount: 1 })]);
    expect(body.invites).toEqual([expect.objectContaining({ email: "pending@example.com" })]);
  });

  it("keeps at least one active admin", async () => {
    const admin = await bootstrap();
    const id = await userId("admin@example.com");
    expect((await post(`/api/admin/users/${id}`, { role: "user" }, admin, "PATCH")).status).toBe(409);
    expect((await post(`/api/admin/users/${id}`, { banned: true }, admin, "PATCH")).status).toBe(409);
    expect((await call(`/api/admin/users/${id}`, { method: "DELETE", headers: { Cookie: admin, Origin: ORIGIN } })).status).toBe(409);
  });

  it("promotes, demotes and bans; a demoted admin loses dashboard sessions only", async () => {
    const admin = await bootstrap();
    const bobPwa = await member(admin, "bob@example.com");
    const bob = await userId("bob@example.com");

    expect((await post(`/api/admin/users/${bob}`, { role: "admin" }, admin, "PATCH")).status).toBe(200);
    const bobDash = cookiesFrom(await post("/api/account/admin-session", { email: "bob@example.com", password: PASSWORD }));
    expect((await get("/api/admin/tokens", bobDash)).status).toBe(200);

    expect((await post(`/api/admin/users/${bob}`, { role: "user" }, admin, "PATCH")).status).toBe(200);
    expect((await get("/api/admin/tokens", bobDash)).status).toBe(401);
    expect(await (await get("/api/auth/get-session", bobPwa)).json()).toMatchObject({ user: { email: "bob@example.com" } });

    expect((await post(`/api/admin/users/${bob}`, { banned: true }, admin, "PATCH")).status).toBe(200);
    expect(await (await get("/api/auth/get-session", bobPwa)).json()).toBeNull();
    const signIn = await post("/api/auth/sign-in/email", { email: "bob@example.com", password: PASSWORD });
    expect(signIn.status).toBe(403);

    expect((await post(`/api/admin/users/${bob}`, { banned: false }, admin, "PATCH")).status).toBe(200);
    expect((await post("/api/auth/sign-in/email", { email: "bob@example.com", password: PASSWORD })).status).toBe(200);
  });

  it("deleting a user leaves their devices pending and ownerless", async () => {
    const admin = await bootstrap();
    await member(admin, "erin@example.com");
    const erin = await userId("erin@example.com");
    await env.DB.prepare(
      "INSERT INTO devices (id, device_key, endpoint, p256dh, auth, created_at, updated_at, owner_id) VALUES ('d2', 'k2', 'e2', 'p', 'a', 1, 1, ?)"
    )
      .bind(erin)
      .run();
    const res = await call(`/api/admin/users/${erin}`, { method: "DELETE", headers: { Cookie: admin, Origin: ORIGIN } });
    expect(res.status).toBe(200);
    const device = await env.DB.prepare("SELECT owner_id, disabled FROM devices WHERE id = 'd2'").first();
    expect(device).toEqual({ owner_id: null, disabled: 1 });
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").bind(erin).first("n")).toBe(0);
  });

  it("requires admin access", async () => {
    const admin = await bootstrap();
    const pwa = await member(admin, "frank@example.com");
    for (const [method, path] of [
      ["GET", "/api/admin/users"],
      ["PATCH", "/api/admin/users/x"],
      ["DELETE", "/api/admin/users/x"],
      ["POST", "/api/admin/invites"],
      ["DELETE", "/api/admin/invites/x"],
    ]) {
      expect((await call(path, { method })).status, `${method} ${path} anonymous`).toBe(401);
      const res = await call(path, {
        method,
        headers: { Cookie: pwa, Origin: ORIGIN, "Content-Type": "application/json" },
        body: method === "GET" ? undefined : "{}",
      });
      expect(res.status, `${method} ${path} as member`).toBe(403);
      const master = await call(path, {
        method,
        headers: { Authorization: `Bearer ${MASTER_KEY}`, "Content-Type": "application/json" },
        body: method === "GET" ? undefined : "{}",
      });
      expect([401, 403], `${method} ${path} with master key`).not.toContain(master.status);
    }
  });
});
