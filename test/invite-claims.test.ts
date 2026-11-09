import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimInvite, findOpenInvite, insertInvite } from "../workers/account-store";
import * as accountStore from "../workers/account-store";
import { PASSWORD, bootstrap, invite, member, post, resetAccounts, userId } from "./account-helpers";

beforeEach(resetAccounts);
afterEach(() => vi.restoreAllMocks());

describe.each(["invite", "reset"])("%s atomic claims", (purpose) => {
  async function seed() {
    await insertInvite(env.DB, {
      id: "claim", purpose, userId: null, email: "claim@example.com", role: "user",
      tokenHash: "token-hash", codeHash: "code-hash", createdBy: null,
      createdAt: 100, expiresAt: 200, usedAt: null,
    });
  }

  it("accepts before expiry, but can only be consumed once", async () => {
    await seed();
    expect(await claimInvite(env.DB, "claim", 199)).toBe(true);
    expect(await claimInvite(env.DB, "claim", 199)).toBe(false);
    expect(await findOpenInvite(env.DB, "token-hash", purpose, 199)).toBeNull();
  });

  it.each([200, 201])("rejects a claim at %i without consuming it", async (at) => {
    await seed();
    expect(await claimInvite(env.DB, "claim", at)).toBe(false);
    expect(await env.DB.prepare("SELECT used_at FROM invites WHERE id = 'claim'").first("used_at")).toBeNull();
  });

  it("rechecks expiry after a successful lookup", async () => {
    await seed();
    const found = await findOpenInvite(env.DB, "code-hash", purpose, 199);
    expect(found?.id).toBe("claim");
    expect(await claimInvite(env.DB, found!.id, 200)).toBe(false);
  });

  it("allows exactly one concurrent claimant", async () => {
    await seed();
    const results = await Promise.all(Array.from({ length: 5 }, () => claimInvite(env.DB, "claim", 199)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe("expiry between API lookup and claim", () => {
  it("does not create an account from an invite that expires after lookup", async () => {
    const admin = await bootstrap();
    const link = await invite(admin, "late@example.com");
    const getUser = accountStore.getUserByEmail;
    vi.spyOn(accountStore, "getUserByEmail").mockImplementationOnce(async (...args) => {
      const result = await getUser(...args);
      await env.DB.prepare("UPDATE invites SET expires_at = ? WHERE id = ?").bind(Date.now(), link.invite.id).run();
      return result;
    });
    const res = await post("/api/account/invite/redeem", { token: link.token, name: "Late", password: PASSWORD });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: expect.stringContaining("expired") });
    expect(await accountStore.getUserByEmail(env.DB, "late@example.com")).toBeNull();
    expect(await env.DB.prepare("SELECT used_at FROM invites WHERE id = ?").bind(link.invite.id).first("used_at")).toBeNull();
  });

  it("does not change the password when a reset expires after lookup", async () => {
    const admin = await bootstrap();
    await member(admin, "reset@example.com");
    const id = await userId("reset@example.com");
    const issued = await post(`/api/admin/users/${id}/reset`, {}, admin);
    const link = await issued.json() as { url: string };
    const before = await env.DB.prepare("SELECT password FROM accounts WHERE user_id = ?").bind(id).first("password");
    const getUser = accountStore.getUserById;
    vi.spyOn(accountStore, "getUserById").mockImplementationOnce(async (...args) => {
      const result = await getUser(...args);
      await env.DB.prepare("UPDATE invites SET expires_at = ? WHERE purpose = 'reset'").bind(Date.now()).run();
      return result;
    });
    const res = await post("/api/account/password-reset", { token: link.url.split("#")[1], password: "new valid password" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: expect.stringContaining("expired") });
    expect(await env.DB.prepare("SELECT password FROM accounts WHERE user_id = ?").bind(id).first("password")).toBe(before);
    expect(await env.DB.prepare("SELECT used_at FROM invites WHERE purpose = 'reset'").first("used_at")).toBeNull();
  });
});
