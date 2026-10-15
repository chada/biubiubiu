// Shared by the accounts-mode suites: requests against the Worker with AUTH_MODE=accounts.
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { expect } from "vitest";
import worker from "../workers/app";
import type { Env } from "../workers/types";
import { MASTER_KEY } from "./fixtures";
import { resetGroups } from "./group-helpers";

export const ORIGIN = "https://pwa.test";
export const PASSWORD = "correct horse battery";
export const accountsEnv = { ...(env as unknown as Env), AUTH_MODE: "accounts" } as Env;

/** Runs one request and waits for its background work (waitUntil), like a finished request. */
export async function call(path: string, init: RequestInit = {}, envOverrides: Partial<Env> = {}): Promise<Response> {
  const request = new Request(`${ORIGIN}${path}`, init);
  const testEnv = { ...accountsEnv, ...envOverrides };
  const ctx = createExecutionContext();
  const res = await worker.fetch(request as unknown as Parameters<typeof worker.fetch>[0], testEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

/** A same-origin JSON request, optionally carrying cookies. */
export function post(path: string, body: unknown, cookie = "", method = "POST"): Promise<Response> {
  return call(path, {
    method,
    headers: { "Content-Type": "application/json", Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
}

export function get(path: string, cookie = ""): Promise<Response> {
  return call(path, { headers: cookie ? { Cookie: cookie } : {} });
}

/** The `name=value` pairs from a response's Set-Cookie headers, ready for a Cookie header. */
export function cookiesFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((pair) => !pair.endsWith("="))
    .join("; ");
}

export async function bootstrap(email = "admin@example.com"): Promise<string> {
  const res = await post("/api/account/bootstrap", { masterKey: MASTER_KEY, email, name: "Admin", password: PASSWORD });
  expect(res.status).toBe(200);
  return cookiesFrom(res);
}

export async function invite(adminCookie: string, email: string, role = "user") {
  const res = await post("/api/admin/invites", { email, role }, adminCookie);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { url: string; code: string; invite: { id: string } };
  return { ...body, token: body.url.split("#")[1] };
}

/** Invites and redeems a member; returns the member's PWA session cookie. */
export async function member(adminCookie: string, email: string): Promise<string> {
  const { token } = await invite(adminCookie, email);
  const res = await post("/api/account/invite/redeem", { token, name: email.split("@")[0], password: PASSWORD });
  expect(res.status).toBe(200);
  return cookiesFrom(res);
}

export async function userId(email: string): Promise<string> {
  const row = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: string }>();
  return row!.id;
}


export async function resetAccounts(): Promise<void> {
  for (const table of ["sessions", "accounts", "invites", "verifications", "devices", "push_logs", "messages", "api_tokens", "users"]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
  await resetGroups();
}
