import * as accounts from "../workers/accounts";
import { completePasswordReset } from "../workers/account-store";
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as password from "../workers/password";
import { PASSWORD, bootstrap, cookiesFrom, get, post, resetAccounts, userId } from "./account-helpers";

beforeEach(resetAccounts);
afterEach(async () => {
  vi.restoreAllMocks();
  await env.DB.prepare("DROP TRIGGER IF EXISTS reset_fault").run();
});

async function setup() {
  const cookie = await bootstrap();
  const id = await userId("admin@example.com");
  const link = await (await post(`/api/admin/users/${id}/reset`, {}, cookie)).json() as { url: string };
  return { cookie, id, token: link.url.split("#")[1] };
}
async function state(id: string) {
  return {
    hash: await env.DB.prepare("SELECT password FROM accounts WHERE user_id = ? AND provider_id = 'credential'").bind(id).first<string>("password"),
    used: await env.DB.prepare("SELECT used_at FROM invites WHERE purpose = 'reset'").first("used_at"),
    sessions: (await env.DB.prepare("SELECT id FROM sessions WHERE user_id = ? ORDER BY id").bind(id).all()).results,
  };
}

describe("password reset atomic recovery on real D1", () => {
  it("hash failure leaves the credential and old sessions usable, then retry succeeds", async () => {
    const { id, cookie, token } = await setup();
    const before = await state(id);
    vi.spyOn(password, "hashPassword").mockRejectedValueOnce(new Error("injected hash failure"));
    expect((await post("/api/account/password-reset", { token, password: "new valid password" })).status).toBe(500);
    expect(await state(id)).toEqual(before);
    expect((await post("/api/account/password-reset", { token, password: "new valid password" })).status).toBe(200);
    expect(await (await get("/api/auth/get-session", cookie)).json()).toBeNull();
  });

  it.each([
    "BEFORE UPDATE OF password ON accounts",
    "AFTER UPDATE OF used_at ON invites",
    "BEFORE DELETE ON sessions",
  ])("rolls back every critical write on %s failure and remains retryable", async (point) => {
    const { id, token } = await setup();
    const before = await state(id);
    await env.DB.prepare(`CREATE TRIGGER reset_fault ${point} BEGIN SELECT RAISE(ABORT, 'injected reset fault'); END`).run();
    expect((await post("/api/account/password-reset", { token, password: "new valid password" })).status).toBe(500);
    expect(await state(id)).toEqual(before);
    await env.DB.prepare("DROP TRIGGER reset_fault").run();
    expect((await post("/api/account/password-reset", { token, password: "new valid password" })).status).toBe(200);
    const after = await state(id);
    expect(after.used).not.toBeNull();
    expect(await password.verifyPassword({ hash: after.hash!, password: "new valid password" })).toBe(true);
    expect(await password.verifyPassword({ hash: after.hash!, password: PASSWORD })).toBe(false);
    expect(after.sessions.some(s => before.sessions.some(b => b.id === s.id))).toBe(false);
  });

  it("commits exactly one concurrent reset and verifies the winner's actual password", async () => {
    const { id, token, cookie } = await setup();
    const passwords = ["first valid password", "second valid password"];
    const results = await Promise.all(passwords.map(p => post("/api/account/password-reset", { token, password: p })));
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const winner = results.findIndex(r => r.status === 200);
    const after = await state(id);
    expect(await password.verifyPassword({ hash: after.hash!, password: passwords[winner] })).toBe(true);
    expect(await password.verifyPassword({ hash: after.hash!, password: passwords[1 - winner] })).toBe(false);
    expect(await (await get("/api/auth/get-session", cookie)).json()).toBeNull();
    expect(await (await get("/api/auth/get-session", cookiesFrom(results[winner]))).json()).toMatchObject({ user: { id } });
  });

  it("returns completed reset when automatic login fails, with no credential reuse", async () => {
    const { id, cookie, token } = await setup();
    await env.DB.prepare("CREATE TRIGGER reset_fault AFTER DELETE ON sessions BEGIN UPDATE users SET banned = 1 WHERE id = OLD.user_id; END").run();
    const res = await post("/api/account/password-reset", { token, password: "new valid password" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, passwordReset: true, signedIn: false });
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await (await get("/api/auth/get-session", cookie)).json()).toBeNull();
    const after = await state(id);
    expect(after.sessions).toEqual([]);
    expect(await password.verifyPassword({ hash: after.hash!, password: "new valid password" })).toBe(true);
    expect((await post("/api/account/password-reset", { token, password: "another valid password" })).status).not.toBe(200);
    expect((await state(id)).hash).toBe(after.hash);
    await env.DB.prepare("DROP TRIGGER reset_fault").run();
    await env.DB.prepare("UPDATE users SET banned = 0 WHERE id = ?").bind(id).run();
    expect((await post("/api/auth/sign-in/email", { email: "admin@example.com", password: "new valid password" })).status).toBe(200);
  });
});


describe("reset eligibility and login exception boundaries", () => {
  it.each([200, 201])("does not consume or write at/after deadline %i", async (now) => {
    const { id } = await setup();
    await env.DB.prepare("UPDATE invites SET expires_at = 200 WHERE purpose = 'reset'").run();
    const resetId = await env.DB.prepare("SELECT id FROM invites WHERE purpose = 'reset'").first<string>("id");
    const before = await state(id);
    expect(await completePasswordReset(env.DB, resetId!, id, "unused-test-hash", now)).toBe(false);
    expect(await state(id)).toEqual(before);
  });

  it("rechecks expiry after the actual hash completes", async () => {
    const { id, token } = await setup();
    const before = await state(id);
    const real = password.hashPassword;
    vi.spyOn(password, "hashPassword").mockImplementationOnce(async (...args) => {
      const hash = await real(...args);
      await env.DB.prepare("UPDATE invites SET expires_at = ? WHERE purpose = 'reset'").bind(Date.now()).run();
      return hash;
    });
    expect((await post("/api/account/password-reset", { token, password: "new valid password" })).status).toBe(409);
    expect(await state(id)).toEqual(before);
  });

  it("rechecks banned state in the transaction after lookup and hash", async () => {
    const { id, token } = await setup();
    const before = await state(id);
    const real = password.hashPassword;
    vi.spyOn(password, "hashPassword").mockImplementationOnce(async (...args) => {
      const hash = await real(...args);
      await env.DB.prepare("UPDATE users SET banned = 1 WHERE id = ?").bind(id).run();
      return hash;
    });
    expect((await post("/api/account/password-reset", { token, password: "new valid password" })).status).toBe(409);
    expect(await state(id)).toEqual(before);
  });

  it("does not consume a reset for an absent credential account", async () => {
    const { id, token } = await setup();
    await env.DB.prepare("DELETE FROM accounts WHERE user_id = ?").bind(id).run();
    const before = await state(id);
    expect((await post("/api/account/password-reset", { token, password: "new valid password" })).status).toBe(409);
    expect(await state(id)).toEqual(before);
  });

  it("matches the current Better Auth credential model, not unrelated provider accounts", async () => {
    const { id, token } = await setup();
    await env.DB.prepare(`INSERT INTO accounts (id, user_id, account_id, provider_id, password, updated_at)
      VALUES ('other-provider', ?, ?, 'external', 'untouched', 1)`).bind(id, id).run();
    expect((await post("/api/account/password-reset", { token, password: "new valid password" })).status).toBe(200);
    expect(await env.DB.prepare("SELECT password FROM accounts WHERE id = 'other-provider'").first("password")).toBe("untouched");
  });

  it("treats an unexpected automatic-login exception as a committed reset, not a retryable credential", async () => {
    const { id, token } = await setup();
    const real = accounts.createAuth;
    vi.spyOn(accounts, "createAuth").mockImplementation(async (...args) => {
      const auth = await real(...args);
      // Only the post-commit login is faulted. Hashing and the real D1 batch still run.
      vi.spyOn(auth.api, "signInEmail").mockImplementationOnce(() => { throw new Error("login unavailable"); });
      return auth;
    });
    const res = await post("/api/account/password-reset", { token, password: "new valid password" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ passwordReset: true, signedIn: false });
    expect((await state(id)).used).not.toBeNull();
    expect((await state(id)).sessions).toEqual([]);
    expect((await post("/api/account/password-reset", { token, password: "another valid password" })).status).not.toBe(200);
  });
});
