import { env } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../workers/types";
import { FIXTURES } from "./fixtures";
import { PASSWORD, bootstrap, call, cookiesFrom, get, member, post, resetAccounts, userId } from "./account-helpers";

const NEW_PASSWORD = "a brand new password";
const realFetch = globalThis.fetch;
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
  pushed.length = 0;
});

/** A fake Email Service binding that records what it was asked to send. */
function fakeEmail() {
  const sent: Array<{ to: string; subject: string; text: string; from: unknown }> = [];
  const binding = { send: async (message: (typeof sent)[number]) => (sent.push(message), { messageId: "m" }) };
  return { sent, overrides: { EMAIL: binding as unknown as SendEmail, EMAIL_FROM: "push@example.com" } as Partial<Env> };
}

function postWith(path: string, body: unknown, overrides: Partial<Env>, cookie = ""): Promise<Response> {
  return call(
    path,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://pwa.test", ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    },
    overrides
  );
}

async function signIn(email: string, password: string): Promise<number> {
  return (await post("/api/auth/sign-in/email", { email, password })).status;
}

/** The newest reset row's link token is never stored, so tests read it from an admin reset. */
async function adminReset(admin: string, email: string) {
  const res = await post(`/api/admin/users/${await userId(email)}/reset`, {}, admin);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { url: string; code: string; emailed: boolean };
  return { ...body, token: body.url.split("#")[1] };
}

describe("self-service reset", () => {
  it("requires a matching active device and session for reset notification links", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const res = await post("/api/subscribe", { endpoint: "https://push.test/reset", keys: FIXTURES }, bob);
    const { deviceSecret } = await res.json() as { deviceSecret: string };
    await post("/api/account/password-reset/request", { email: "bob@example.com" });
    const token = "device:" + await env.DB.prepare("SELECT id FROM invites WHERE purpose = 'reset'").first("id");
    const lookup = (cookie: string) => call("/api/account/password-reset/lookup", {
      method: "POST", headers: { Origin: "https://pwa.test", Cookie: cookie, Authorization: "Device " + deviceSecret,
        "Content-Type": "application/json" }, body: JSON.stringify({ token }),
    });
    expect((await lookup(bob)).status).toBe(200);
    expect((await lookup(admin)).status).toBe(401);
    expect((await post("/api/account/password-reset/lookup", { token }, bob)).status).toBe(401);
    await post("/api/auth/sign-out", {}, bob);
    expect((await lookup(bob)).status).toBe(401);
    pushed.length = 0;
    await post("/api/account/password-reset/request", { email: "bob@example.com" });
    expect(pushed).toEqual([]);
  });

  it("pushes a link to the account's own devices without archiving it, and answers the same for unknown emails", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    await post("/api/subscribe", { endpoint: "https://push.test/bob", keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }, bob);
    const carol = await member(admin, "carol@example.com");
    await post("/api/subscribe", { endpoint: "https://push.test/carol", keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }, carol);

    const known = await post("/api/account/password-reset/request", { email: "Bob@Example.com" });
    const unknown = await post("/api/account/password-reset/request", { email: "nobody@example.com" });
    expect(known.status).toBe(200);
    expect(await known.json()).toEqual(await unknown.json());

    expect(pushed).toEqual(["https://push.test/bob"]);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM messages").first("n")).toBe(0);
    const row = await env.DB.prepare("SELECT purpose, user_id, expires_at FROM invites WHERE email = 'bob@example.com' AND purpose = 'reset'").first<{
      purpose: string;
      user_id: string;
      expires_at: number;
    }>();
    expect(row).toMatchObject({ purpose: "reset", user_id: await userId("bob@example.com") });
    expect(row!.expires_at - Date.now()).toBeLessThanOrEqual(30 * 60_000);
  });

  it("emails the link when Email Service is set up", async () => {
    const admin = await bootstrap();
    await member(admin, "bob@example.com");
    const email = fakeEmail();
    expect(await (await call("/api/account/mode", {}, email.overrides)).json()).toMatchObject({ emailEnabled: true });

    await postWith("/api/account/password-reset/request", { email: "bob@example.com" }, email.overrides);
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]).toMatchObject({ to: "bob@example.com", from: { email: "push@example.com" } });
    expect(email.sent[0].text).toMatch(/https:\/\/pwa\.test\/reset#[\w-]{43}/);
    expect(email.sent[0].text).toMatch(/[A-Z2-9]{4}-[A-Z2-9]{4}/);
  });

  it("sends nothing for a disabled account", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    await post("/api/subscribe", { endpoint: "https://push.test/bob", keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }, bob);
    await post(`/api/admin/users/${await userId("bob@example.com")}`, { banned: true }, admin, "PATCH");
    pushed.length = 0;
    expect((await post("/api/account/password-reset/request", { email: "bob@example.com" })).status).toBe(200);
    expect(pushed).toEqual([]);
  });

  it("is limited per email", async () => {
    await bootstrap();
    let calls = 0;
    const limiter = { limit: async () => ({ success: ++calls <= 1 }) } as RateLimit;
    expect((await postWith("/api/account/password-reset/request", { email: "a@example.com" }, { RECOVERY_LIMITER: limiter })).status).toBe(200);
    expect((await postWith("/api/account/password-reset/request", { email: "a@example.com" }, { RECOVERY_LIMITER: limiter })).status).toBe(429);
  });
});

describe("resetting the password", () => {
  it("by link: new password works, every old session ends, this browser is signed in", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const { token, emailed } = await adminReset(admin, "bob@example.com");
    expect(emailed).toBe(false);

    expect(await (await post("/api/account/password-reset/lookup", { token })).json()).toMatchObject({
      reset: { email: "bob@example.com" },
    });
    const res = await post("/api/account/password-reset", { token, password: NEW_PASSWORD });
    expect(res.status).toBe(200);
    expect(await (await get("/api/auth/get-session", cookiesFrom(res))).json()).toMatchObject({ user: { email: "bob@example.com" } });

    expect(await (await get("/api/auth/get-session", bob)).json()).toBeNull();
    expect(await signIn("bob@example.com", PASSWORD)).toBe(401);
    expect(await signIn("bob@example.com", NEW_PASSWORD)).toBe(200);

    expect((await post("/api/account/password-reset", { token, password: "yet another one!" })).status).toBe(401);
  });

  it("by typed code", async () => {
    const admin = await bootstrap();
    await member(admin, "bob@example.com");
    const { code } = await adminReset(admin, "bob@example.com");
    const res = await post("/api/account/password-reset", { code: code.toLowerCase(), password: NEW_PASSWORD });
    expect(res.status).toBe(200);
    expect(await signIn("bob@example.com", NEW_PASSWORD)).toBe(200);
  });

  it("rejects expired links, invite tokens and short passwords", async () => {
    const admin = await bootstrap();
    await member(admin, "bob@example.com");
    const { token } = await adminReset(admin, "bob@example.com");
    expect((await post("/api/account/password-reset", { token, password: "short" })).status).toBe(400);

    await env.DB.prepare("UPDATE invites SET expires_at = ? WHERE purpose = 'reset'").bind(Date.now() - 1).run();
    expect((await post("/api/account/password-reset", { token, password: NEW_PASSWORD })).status).toBe(401);

    const invite = (await (await post("/api/admin/invites", { email: "dave@example.com" }, admin)).json()) as { url: string };
    const inviteToken = invite.url.split("#")[1];
    expect((await post("/api/account/password-reset", { token: inviteToken, password: NEW_PASSWORD })).status).toBe(401);
  });
});

describe("admin-issued resets", () => {
  it("need admin access, aren't listed as invites, and are emailed when possible", async () => {
    const admin = await bootstrap();
    const bob = await member(admin, "bob@example.com");
    const bobId = await userId("bob@example.com");
    expect((await post(`/api/admin/users/${bobId}/reset`, {}, bob)).status).toBe(403);

    await adminReset(admin, "bob@example.com");
    const list = (await (await get("/api/admin/users", admin)).json()) as { invites: unknown[] };
    expect(list.invites).toEqual([]);

    const email = fakeEmail();
    const res = await postWith(`/api/admin/users/${bobId}/reset`, {}, email.overrides, admin);
    expect(await res.json()).toMatchObject({ emailed: true });
    expect(email.sent[0]).toMatchObject({ to: "bob@example.com", subject: "Reset your biubiubiu password" });
  });
});

describe("invites by email", () => {
  it("are emailed when Email Service is set up", async () => {
    const admin = await bootstrap();
    const email = fakeEmail();
    const res = await postWith("/api/admin/invites", { email: "erin@example.com" }, email.overrides, admin);
    expect(await res.json()).toMatchObject({ emailed: true });
    expect(email.sent[0].text).toMatch(/https:\/\/pwa\.test\/join#/);

    const plain = await post("/api/admin/invites", { email: "frank@example.com" }, admin);
    expect(await plain.json()).toMatchObject({ emailed: false });
  });
});
