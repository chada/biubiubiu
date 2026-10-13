import { env, createExecutionContext } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../workers/app";
import { RATE_LIMIT_PER_MINUTE } from "../workers/auth";
import type { Env } from "../workers/types";
import { sha256Hex } from "../workers/util";
import { FIXTURES, MASTER_KEY } from "./fixtures";

function mcpCall(body: unknown, withAuth = true): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (withAuth) headers.Authorization = `Bearer ${MASTER_KEY}`;
  const ctx = createExecutionContext();
  const request = new Request("https://pwa.test/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return worker.fetch(request as unknown as Parameters<typeof worker.fetch>[0], env as unknown as Env, ctx);
}

const realFetch = globalThis.fetch;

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
  for (const table of ["devices", "messages", "push_logs", "scheduled", "rate_limits"]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
});

describe("mcp endpoint", () => {
  it("requires the master key", async () => {
    const res = await mcpCall({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, false);
    expect(res.status).toBe(401);
  });

  it("initializes and lists the push tools", async () => {
    const init = await mcpCall({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest", version: "1.0.0" },
      },
    });
    expect(init.status).toBe(200);
    const initBody = (await init.json()) as { result?: { serverInfo?: { name?: string } } };
    expect(initBody.result?.serverInfo?.name).toBe("biubiubiu");

    const list = await mcpCall({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as { result?: { tools?: Array<{ name: string }> } };
    const names = listBody.result?.tools?.map((t) => t.name) ?? [];
    expect(names).toContain("send_notification");
    expect(names).toContain("schedule_notification");
    expect(names).toContain("list_devices");
  });

  it("sends a notification through the send_notification tool", async () => {
    // Register a device; outbound push is mocked to succeed.
    const subscribeRequest = new Request("https://pwa.test/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint: "https://push.example.com/mcp-device",
        keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth },
        userId: "mcp-user",
      }),
    });
    await worker.fetch(
      subscribeRequest as unknown as Parameters<typeof worker.fetch>[0],
      env as unknown as Env,
      createExecutionContext()
    );

    const call = await mcpCall({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "send_notification", arguments: { body: "hello from mcp" } },
    });
    expect(call.status).toBe(200);
    const body = (await call.json()) as {
      result?: { content?: Array<{ text?: string }>; isError?: boolean };
    };
    expect(body.result?.isError).toBeFalsy();
    const payload = JSON.parse(body.result?.content?.[0]?.text ?? "{}") as { total: number };
    expect(payload.total).toBe(1);
  });
});

describe("mcp rate limiting", () => {
  it("rate limits send_notification and schedule_notification", async () => {
    const hash = await sha256Hex(MASTER_KEY);
    const window = Math.floor(Date.now() / 60000) * 60000;
    // Fill the current and next window so a minute rollover cannot flake the test.
    for (const start of [window, window + 60000]) {
      await env.DB.prepare("INSERT INTO rate_limits (credential, window_start, count) VALUES (?, ?, ?)")
        .bind(hash, start, RATE_LIMIT_PER_MINUTE)
        .run();
    }

    for (const [name, args] of [
      ["send_notification", { body: "too many" }],
      ["schedule_notification", { body: "too many", at: String(Date.now() + 60_000) }],
    ] as const) {
      const res = await mcpCall({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name, arguments: args } });
      const body = (await res.json()) as { result?: { content?: Array<{ text?: string }>; isError?: boolean } };
      expect(body.result?.isError).toBe(true);
      expect(body.result?.content?.[0]?.text).toMatch(/rate limit/);
    }

    const scheduled = await env.DB.prepare("SELECT COUNT(*) AS count FROM scheduled").first<{ count: number }>();
    expect(scheduled?.count).toBe(0);
    const messages = await env.DB.prepare("SELECT COUNT(*) AS count FROM messages").first<{ count: number }>();
    expect(messages?.count).toBe(0);
  });
});
