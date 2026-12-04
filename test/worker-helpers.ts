import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { expect, vi } from "vitest";
import worker from "../workers/app";
import type { Env } from "../workers/types";
import { FIXTURES, MASTER_KEY } from "./fixtures";
import { resetGroups } from "./group-helpers";

export const ORIGIN = "https://pwa.test";
export const PUSH_HOST = "https://push.example.com";

export function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { Authorization: `Bearer ${MASTER_KEY}`, "Content-Type": "application/json", ...extra };
}

export function deviceHeaders(secret: string | undefined): Record<string, string> {
  return { Authorization: `Device ${secret}`, "Content-Type": "application/json" };
}

export async function callWorker(
  path: string,
  init: RequestInit = {},
  envOverrides: Partial<Env> = {},
  wait = false
): Promise<Response> {
  const ctx = createExecutionContext();
  const request = new Request(`${ORIGIN}${path}`, init);
  const testEnv = { ...(env as unknown as Env), ...envOverrides };
  const res = await worker.fetch(request as unknown as Parameters<typeof worker.fetch>[0], testEnv, ctx);
  if (wait) await waitOnExecutionContext(ctx);
  return res;
}

export async function jsonCall<T>(
  path: string,
  init: RequestInit = {},
  envOverrides: Partial<Env> = {},
  wait = false
): Promise<{ status: number; body: T }> {
  const res = await callWorker(path, init, envOverrides, wait);
  const body = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, body };
}

export async function resetTables(tables: readonly string[], withGroups = true): Promise<void> {
  for (const table of tables) await env.DB.prepare(`DELETE FROM ${table}`).run();
  if (withGroups) await resetGroups();
}

export function stubPushFetch(handler?: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(PUSH_HOST)) {
      return handler ? handler(url, init) : new Response(null, { status: 201 });
    }
    return realFetch(input as RequestInfo, init);
  });
}

export async function subscribeTestDevice(
  endpoint: string,
  options: {
    userId?: string;
    group?: string;
    name?: string;
    deviceKey?: string;
    deviceSecret?: string;
    keys?: { p256dh: string; auth: string };
    anonymous?: boolean;
    installId?: string;
    headers?: Record<string, string>;
  } = {},
  envOverrides: Partial<Env> = {}
) {
  const { anonymous, installId, headers: customHeaders, ...fields } = options;
  const headers: Record<string, string> = customHeaders ?? (anonymous ? { "Content-Type": "application/json" } : authHeaders());
  if (installId) headers.Cookie = `bb.install=${installId}`;
  const { status, body } = await jsonCall<{
    id: string;
    deviceKey: string;
    group: string;
    pending: boolean;
    deviceSecret?: string;
  }>(
    "/api/subscribe",
    {
      method: "POST",
      headers,
      body: JSON.stringify({ endpoint, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth }, ...fields }),
    },
    envOverrides
  );
  expect(status).toBe(200);
  return body;
}
