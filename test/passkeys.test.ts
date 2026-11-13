import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../workers/app";
import { createSessionValue } from "../workers/auth";
import type { Env } from "../workers/types";
import { accountsEnv, bootstrap, member, resetAccounts, userId } from "./account-helpers";
import { FIXTURES, MASTER_KEY } from "./fixtures";
import { softPasskey, type SoftPasskey } from "./webauthn-helpers";

const ORIGIN = "https://pwa.test";
const realFetch = globalThis.fetch;
const admin = { Authorization: `Bearer ${MASTER_KEY}`, "Content-Type": "application/json" };

async function call(path: string, init: RequestInit = {}, testEnv: Env = env as unknown as Env): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await worker.fetch(
    new Request(`${ORIGIN}${path}`, init) as unknown as Parameters<typeof worker.fetch>[0],
    testEnv,
    ctx
  );
  await waitOnExecutionContext(ctx);
  return res;
}

async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

function postJson(path: string, body: unknown, headers: Record<string, string> = admin, testEnv?: Env) {
  return call(path, { method: "POST", headers, body: JSON.stringify(body) }, testEnv);
}

/** Subscribes an approved device; returns its secret and device key. */
async function subscribe(name: string, headers: Record<string, string> = admin, testEnv?: Env) {
  const res = await postJson(
    "/api/subscribe",
    { endpoint: `https://push.example.com/${name}`, name, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } },
    headers,
    testEnv
  );
  expect(res.status).toBe(200);
  return json<{ deviceSecret: string; deviceKey: string }>(res);
}

const device = (secret: string, extra: Record<string, string> = {}) => ({
  Authorization: `Device ${secret}`,
  "Content-Type": "application/json",
  Origin: ORIGIN,
  ...extra,
});

/** Enrolls a software passkey through the admin API (master key: always "fresh"). */
async function enrollAdmin(headers: Record<string, string> = admin): Promise<SoftPasskey> {
  const key = await softPasskey(ORIGIN);
  const options = await json<{ options: { challenge: string; rp: { id: string } } }>(
    await postJson("/api/admin/passkeys/register/options", {}, headers)
  );
  const res = await postJson("/api/admin/passkeys/register", { response: await key.register(options.options), name: "Test key" }, headers);
  expect(res.status).toBe(200);
  return key;
}

async function ask(body: Record<string, unknown>, testEnv?: Env) {
  return postJson("/api/send", { title: "Drop 3 tables?", body: "prod-db", ...body }, admin, testEnv);
}

async function askId(body: Record<string, unknown>, testEnv?: Env): Promise<string> {
  const res = await ask(body, testEnv);
  expect(res.status).toBe(200);
  return (await json<{ messageId: string }>(res)).messageId;
}

function answer(id: string, secret: string, body: Record<string, unknown>, testEnv?: Env, extra?: Record<string, string>) {
  return call(`/api/me/messages/${id}/answer`, { method: "POST", headers: device(secret, extra), body: JSON.stringify(body) }, testEnv);
}

async function challenge(id: string, secret: string, body: Record<string, unknown>, testEnv?: Env, extra?: Record<string, string>) {
  return call(
    `/api/me/messages/${id}/answer/challenge`,
    { method: "POST", headers: device(secret, extra), body: JSON.stringify(body) },
    testEnv
  );
}

/** Challenge, sign, answer: the full passkey-confirmed answer. */
async function confirmedAnswer(id: string, secret: string, key: SoftPasskey, body: Record<string, unknown>, testEnv?: Env, extra?: Record<string, string>) {
  const res = await challenge(id, secret, body, testEnv, extra);
  expect(res.status).toBe(200);
  const { options } = await json<{ options: { challenge: string; rpId: string } }>(res);
  return answer(id, secret, { ...body, assertion: await key.sign(options) }, testEnv, extra);
}

beforeAll(() => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://push.example.com")) return new Response(null, { status: 201 });
    return realFetch(input as RequestInfo, init);
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  await resetAccounts();
  for (const table of ["webauthn_credentials", "webauthn_challenges", "scheduled"]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
});

describe("enrolling", () => {
  it("enrolls and lists the operator's passkey; tokens can't enroll", async () => {
    const key = await enrollAdmin();
    const list = await json<{ passkeys: Array<{ id: string; name: string }> }>(await call("/api/admin/passkeys", { headers: admin }));
    expect(list.passkeys).toEqual([expect.objectContaining({ id: key.id, name: "Test key" })]);
    expect(await env.DB.prepare("SELECT owner FROM webauthn_credentials").first("owner")).toBe("master");

    const token = await json<{ token: string }>(
      await postJson("/api/admin/tokens", { name: "ci", scopes: ["admin"] })
    );
    const res = await postJson("/api/admin/passkeys/register/options", {}, { ...admin, Authorization: `Bearer ${token.token}` });
    expect(res.status).toBe(403);
  });

  it("needs a dashboard sign-in from the last 10 minutes", async () => {
    const stale = await createSessionValue(MASTER_KEY, Date.now() - 11 * 60_000);
    const fresh = await createSessionValue(MASTER_KEY);
    const headers = (cookie: string) => ({ "Content-Type": "application/json", Origin: ORIGIN, Cookie: `bb_admin=${cookie}` });
    const old = await postJson("/api/admin/passkeys/register/options", {}, headers(stale));
    expect(old.status).toBe(403);
    expect(await json(old)).toMatchObject({ reason: "reauth_required" });
    expect((await postJson("/api/admin/passkeys/register/options", {}, headers(fresh))).status).toBe(200);
  });

  it("rejects a registration for an unknown or reused challenge", async () => {
    const key = await softPasskey(ORIGIN);
    const options = await json<{ options: { challenge: string; rp: { id: string } } }>(
      await postJson("/api/admin/passkeys/register/options", {})
    );
    const response = await key.register(options.options);
    expect((await postJson("/api/admin/passkeys/register", { response })).status).toBe(200);
    expect((await postJson("/api/admin/passkeys/register", { response })).status).toBe(400);
    const forged = await key.register({ challenge: "bm90LWlzc3VlZA", rp: { id: "pwa.test" } });
    expect((await postJson("/api/admin/passkeys/register", { response: forged })).status).toBe(400);
  });
});

describe("asking with requirePasskey", () => {
  it("validates the requirement", async () => {
    await enrollAdmin();
    await subscribe("phone");
    const bad = async (body: Record<string, unknown>) => (await ask(body)).status;
    expect(await bad({ choices: ["Cancel", "Drop them"], requirePasskey: ["Drop it"] })).toBe(400);
    expect(await bad({ choices: ["Cancel", "Drop them"], requirePasskey: [] })).toBe(400);
    expect(await bad({ requirePasskey: true })).toBe(400);
  });

  it("refuses a question nobody can confirm, without archiving it", async () => {
    await subscribe("phone");
    const res = await ask({ choices: ["Cancel", "Drop them"], requirePasskey: ["Drop them"] });
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ reason: "passkey_not_enrolled" });
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM messages").first("n")).toBe(0);
  });

  it("expands true to every choice, and protects typed replies", async () => {
    await enrollAdmin();
    await subscribe("phone");
    const id = await askId({ choices: ["Cancel", "Drop them"], allowText: true, requirePasskey: true });
    const row = await env.DB.prepare("SELECT passkey_choices, passkey_text FROM messages WHERE id = ?").bind(id).first();
    expect(row).toEqual({ passkey_choices: '["Cancel","Drop them"]', passkey_text: 1 });
  });
});

describe("answering a high-risk question", () => {
  it("records a protected answer only with a passkey, and reports it verified", async () => {
    const key = await enrollAdmin();
    const { deviceSecret } = await subscribe("phone");
    const id = await askId({ choices: ["Cancel", "Drop them"], requirePasskey: ["Drop them"] });

    const tap = await answer(id, deviceSecret, { choice: "Drop them" });
    expect(tap.status).toBe(403);
    expect(await json(tap)).toMatchObject({ reason: "passkey_required" });
    expect((await challenge(id, deviceSecret, { choice: "Cancel" })).status).toBe(400);

    const res = await confirmedAnswer(id, deviceSecret, key, { choice: "Drop them" });
    expect(res.status).toBe(200);
    expect((await json<{ question: { verified: boolean } }>(res)).question).toMatchObject({ answer: "Drop them", verified: true });

    const read = await json<{ question: { verified: boolean } }>(await call(`/api/questions/${id}`, { headers: admin }));
    expect(read.question).toMatchObject({ answered: true, verified: true });
    expect(await env.DB.prepare("SELECT last_used_at FROM webauthn_credentials").first("last_used_at")).not.toBeNull();
  });

  it("keeps an unprotected choice one tap, unverified", async () => {
    await enrollAdmin();
    const { deviceSecret } = await subscribe("phone");
    const id = await askId({ choices: ["Cancel", "Drop them"], requirePasskey: ["Drop them"] });
    const res = await answer(id, deviceSecret, { choice: "Cancel" });
    expect(res.status).toBe(200);
    expect((await json<{ question: object }>(res)).question).toMatchObject({ answer: "Cancel", verified: false });
  });

  it("binds the assertion to one answer and uses it once", async () => {
    const key = await enrollAdmin();
    const { deviceSecret } = await subscribe("phone");
    const id = await askId({ choices: ["Keep", "Drop them"], requirePasskey: true });

    const issued = await json<{ options: { challenge: string; rpId: string } }>(await challenge(id, deviceSecret, { choice: "Keep" }));
    const assertion = await key.sign(issued.options);
    // Signed for "Keep", sent as "Drop them": refused, and the challenge is gone.
    expect((await answer(id, deviceSecret, { choice: "Drop them", assertion })).status).toBe(403);
    expect((await answer(id, deviceSecret, { choice: "Keep", assertion })).status).toBe(403);

    expect((await confirmedAnswer(id, deviceSecret, key, { choice: "Drop them" })).status).toBe(200);
  });

  it("needs user verification, not just presence", async () => {
    const key = await enrollAdmin();
    const { deviceSecret } = await subscribe("phone");
    const id = await askId({ choices: ["Cancel", "Drop them"], requirePasskey: ["Drop them"] });
    const issued = await json<{ options: { challenge: string; rpId: string } }>(await challenge(id, deviceSecret, { choice: "Drop them" }));
    const assertion = await key.sign(issued.options, { userVerified: false });
    expect((await answer(id, deviceSecret, { choice: "Drop them", assertion })).status).toBe(403);
  });

  it("protects typed replies on a high-risk question", async () => {
    const key = await enrollAdmin();
    const { deviceSecret } = await subscribe("phone");
    const id = await askId({ choices: ["Cancel"], allowText: true, requirePasskey: ["Cancel"] });
    expect((await answer(id, deviceSecret, { text: "drop only the temp tables" })).status).toBe(403);
    const res = await confirmedAnswer(id, deviceSecret, key, { text: "drop only the temp tables" });
    expect(res.status).toBe(200);
  });

  it("reports verified through get_answer", async () => {
    const key = await enrollAdmin();
    const { deviceSecret } = await subscribe("phone");
    const id = await askId({ choices: ["Cancel", "Drop them"], requirePasskey: ["Drop them"] });
    await confirmedAnswer(id, deviceSecret, key, { choice: "Drop them" });
    const res = await call("/mcp", {
      method: "POST",
      headers: { ...admin, Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_answer", arguments: { question_id: id, wait_seconds: 0 } } }),
    });
    const body = (await res.json()) as { result: { content: Array<{ text: string }> } };
    expect(JSON.parse(body.result.content[0].text)).toMatchObject({ answer: "Drop them", verified: true });
  });
});

describe("ask_human require_passkey", () => {
  const mcp = async (args: Record<string, unknown>) => {
    const res = await call("/mcp", {
      method: "POST",
      headers: { ...admin, Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ask_human", arguments: args } }),
    });
    const body = (await res.json()) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    return { isError: Boolean(body.result.isError), data: JSON.parse(body.result.content[0].text) };
  };

  it("protects the listed choices, and fails clearly without a passkey", async () => {
    await subscribe("phone");
    const refused = await mcp({ question: "Drop?", choices: ["Cancel", "Drop them"], require_passkey: ["Drop them"], wait_seconds: 0 });
    expect(refused.isError).toBe(true);
    expect(refused.data.error).toMatch(/passkey/);

    await enrollAdmin();
    const typo = await mcp({ question: "Drop?", choices: ["Cancel", "Drop them"], require_passkey: ["Drop"], wait_seconds: 0 });
    expect(typo.isError).toBe(true);

    const asked = await mcp({ question: "Drop?", choices: ["Cancel", "Drop them"], require_passkey: ["Drop them"], wait_seconds: 0 });
    expect(asked.isError).toBe(false);
    const row = await env.DB.prepare("SELECT passkey_choices FROM messages WHERE id = ?").bind(asked.data.question_id).first("passkey_choices");
    expect(row).toBe('["Drop them"]');
  });
});

describe("accounts mode", () => {
  it("uses the answering device owner's passkey, not someone else's", async () => {
    const adminCookie = await bootstrap();
    const bob = await member(adminCookie, "bob@example.com");
    const userHeaders = (cookie: string) => ({ "Content-Type": "application/json", Origin: ORIGIN, Cookie: cookie });

    // Bob enrolls his own passkey from the PWA (his session is fresh).
    const bobKey = await softPasskey(ORIGIN);
    const options = await json<{ options: { challenge: string; rp: { id: string } } }>(
      await postJson("/api/account/passkeys/register/options", {}, userHeaders(bob), accountsEnv)
    );
    const enrolled = await postJson("/api/account/passkeys/register", { response: await bobKey.register(options.options) }, userHeaders(bob), accountsEnv);
    expect(enrolled.status).toBe(200);

    const { deviceSecret, deviceKey } = await subscribe("bob-phone", userHeaders(bob), accountsEnv);
    const id = await askId({ choices: ["Cancel", "Drop them"], requirePasskey: ["Drop them"], deviceKeys: [deviceKey] }, accountsEnv);

    // Another key (not Bob's) can't confirm, even with a challenge it signs.
    const stranger = await softPasskey(ORIGIN);
    const issued = await json<{ options: { challenge: string; rpId: string } }>(
      await challenge(id, deviceSecret, { choice: "Drop them" }, accountsEnv, { Cookie: bob })
    );
    const forged = await stranger.sign(issued.options);
    expect((await answer(id, deviceSecret, { choice: "Drop them", assertion: forged }, accountsEnv, { Cookie: bob })).status).toBe(403);

    const res = await confirmedAnswer(id, deviceSecret, bobKey, { choice: "Drop them" }, accountsEnv, { Cookie: bob });
    expect(res.status).toBe(200);

    // Deleting Bob deletes his passkeys.
    const bobId = await userId("bob@example.com");
    expect((await call(`/api/admin/users/${bobId}`, { method: "DELETE", headers: admin }, accountsEnv)).status).toBe(200);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM webauthn_credentials").first("n")).toBe(0);
  });

  it("labels an admin's passkey with their email, not their user id", async () => {
    const adminCookie = await bootstrap();
    const res = await postJson(
      "/api/admin/passkeys/register/options",
      {},
      { "Content-Type": "application/json", Origin: ORIGIN, Cookie: adminCookie },
      accountsEnv
    );
    expect(res.status).toBe(200);
    expect(await json<{ options: { user: { name: string } } }>(res)).toMatchObject({
      options: { user: { name: "admin@example.com" } },
    });
  });

  it("asks members to sign in again before enrolling on an old session", async () => {
    const adminCookie = await bootstrap();
    const bob = await member(adminCookie, "bob@example.com");
    await env.DB.prepare("UPDATE sessions SET created_at = ?").bind(Date.now() - 11 * 60_000).run();
    const res = await postJson(
      "/api/account/passkeys/register/options",
      {},
      { "Content-Type": "application/json", Origin: ORIGIN, Cookie: bob },
      accountsEnv
    );
    expect(res.status).toBe(403);
    expect(await json(res)).toMatchObject({ reason: "reauth_required" });
  });
});
