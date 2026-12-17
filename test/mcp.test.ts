import { env, createExecutionContext } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../workers/app";
import type { Env } from "../workers/types";
import { sha256Hex } from "../workers/util";
import { FIXTURES, MASTER_KEY } from "./fixtures";

/** Calls /mcp with `credential` as the Bearer (the master key by default; "" for none). */
function mcpCall(body: unknown, credential = MASTER_KEY, envOverrides: Partial<Env> = {}): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (credential) headers.Authorization = `Bearer ${credential}`;
  const ctx = createExecutionContext();
  const request = new Request("https://pwa.test/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const testEnv = { ...(env as unknown as Env), ...envOverrides };
  return worker.fetch(request as unknown as Parameters<typeof worker.fetch>[0], testEnv, ctx);
}

type ToolResult = { result?: { content?: Array<{ text?: string }>; isError?: boolean } };

function toolCall(name: string, args: Record<string, unknown>, credential?: string, envOverrides?: Partial<Env>) {
  return mcpCall({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name, arguments: args } }, credential, envOverrides);
}

async function createToken(scopes: string[]): Promise<string> {
  const res = await worker.fetch(
    new Request("https://pwa.test/api/admin/tokens", {
      method: "POST",
      headers: { Authorization: `Bearer ${MASTER_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: `mcp ${scopes.join("+")}`, scopes }),
    }) as unknown as Parameters<typeof worker.fetch>[0],
    env as unknown as Env,
    createExecutionContext()
  );
  return ((await res.json()) as { token: string }).token;
}

async function registerDevice(): Promise<void> {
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
  for (const table of ["devices", "messages", "push_logs", "scheduled", "api_tokens"]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
});

describe("mcp endpoint", () => {
  it("requires a master key or API token", async () => {
    const missing = await mcpCall({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, "");
    expect(missing.status).toBe(401);
    const wrong = await mcpCall({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, "bb_not-a-token");
    expect(wrong.status).toBe(401);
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
    expect(names).toContain("search_messages");
    expect(names).toContain("get_message");
    expect(names).toContain("get_message_group");
  });

  it("sends a notification through the send_notification tool", async () => {
    // Register a device; outbound push is mocked to succeed.
    await registerDevice();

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

  it("re-alerts a critical send_notification with retry, counted against the caller's limit", async () => {
    await registerDevice();
    const res = await toolCall("send_notification", { body: "prod down", level: "critical", retry: 30, expire: 600 });
    const body = (await res.json()) as ToolResult;
    expect(body.result?.isError).toBeFalsy();
    const row = await env.DB.prepare("SELECT payload, retry_seconds FROM realerts").first<{ payload: string; retry_seconds: number }>();
    expect(row?.retry_seconds).toBe(60);
    expect(JSON.parse(row!.payload).input.rateKey).toBe(await sha256Hex(MASTER_KEY));
  });
});

describe("mcp empty sends", () => {
  it("rejects an empty body in send_notification and schedule_notification", async () => {
    await registerDevice();
    for (const [name, args] of [
      ["send_notification", { body: "" }],
      ["schedule_notification", { body: "  ", at: String(Date.now() + 60_000) }],
    ] as const) {
      const body = (await (await toolCall(name, args)).json()) as ToolResult;
      expect(body.result?.isError).toBe(true);
      expect(body.result?.content?.[0]?.text).toMatch(/title or body is required/);
    }
    for (const table of ["messages", "push_logs", "scheduled"]) {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first<{ count: number }>();
      expect(row?.count).toBe(0);
    }
  });
});

describe("mcp scopes", () => {
  it("lets a send-only token send but not list", async () => {
    await registerDevice();
    const token = await createToken(["send"]);

    const sent = (await (await toolCall("send_notification", { body: "scoped" }, token)).json()) as ToolResult;
    expect(sent.result?.isError).toBeFalsy();
    expect(JSON.parse(sent.result?.content?.[0]?.text ?? "{}").total).toBe(1);

    for (const [name, args] of [
      ["list_devices", {}], ["list_messages", {}], ["list_scheduled", {}],
      ["search_messages", { query: "scoped" }], ["get_message", { id: "missing" }],
      ["get_message_group", { message_id: "missing" }],
    ] as const) {
      const res = await toolCall(name, args, token);
      expect(res.status).toBe(200);
      const body = (await res.json()) as ToolResult;
      expect(body.result?.isError).toBe(true);
      expect(body.result?.content?.[0]?.text).toMatch(/missing scope: read/);
    }
  });

  it("lets a read-only token list but not send or schedule", async () => {
    await registerDevice();
    const token = await createToken(["read"]);

    const list = (await (await toolCall("list_devices", {}, token)).json()) as ToolResult;
    expect(list.result?.isError).toBeFalsy();
    expect(JSON.parse(list.result?.content?.[0]?.text ?? "[]")).toHaveLength(1);
    expect(list.result?.content?.[0]?.text).not.toContain("device_key");

    for (const [name, args] of [
      ["send_notification", { body: "nope" }],
      ["schedule_notification", { body: "nope", at: String(Date.now() + 60_000) }],
    ] as const) {
      const body = (await (await toolCall(name, args, token)).json()) as ToolResult;
      expect(body.result?.isError).toBe(true);
      expect(body.result?.content?.[0]?.text).toMatch(/missing scope: notify/);
    }
    const messages = await env.DB.prepare("SELECT COUNT(*) AS count FROM messages").first<{ count: number }>();
    expect(messages?.count).toBe(0);
  });
});

describe("mcp event reads", () => {
  it("returns bounded searchable summaries and full detail only in get_message", async () => {
    await env.DB.prepare(`INSERT INTO messages
      (id, title, body, group_name, created_at, source, severity, fingerprint, data)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind("event-1", "T".repeat(300), "B".repeat(700), "G".repeat(500), Date.now(), "ci", "error", "build", '{"safe":"detail"}')
      .run();
    const searched = (await (await toolCall("search_messages", { query: "build", grouped: true })).json()) as ToolResult;
    expect(searched.result?.isError).toBeFalsy();
    const payload = JSON.parse(searched.result?.content?.[0]?.text ?? "{}") as { messages: Array<Record<string, unknown>>; nextCursor: string | null };
    expect(payload.messages).toHaveLength(1);
    expect(payload.messages[0].title).toHaveLength(200);
    expect(payload.messages[0].body).toHaveLength(500);
    expect(payload.messages[0].group_name).toHaveLength(200);
    expect(payload.messages[0]).not.toHaveProperty("data");
    expect(payload.messages[0]).not.toHaveProperty("ciphertext");
    expect(payload.messages[0].aggregation).toMatchObject({ count: 1 });
    const detail = (await (await toolCall("get_message", { id: "event-1" })).json()) as ToolResult;
    expect(JSON.parse(detail.result?.content?.[0]?.text ?? "{}").message.data).toBe('{"safe":"detail"}');
    const occurrences = (await (await toolCall("get_message_group", { message_id: "event-1" })).json()) as ToolResult;
    expect(JSON.parse(occurrences.result?.content?.[0]?.text ?? "{}").messages).toHaveLength(1);
  });
});

describe("mcp rate limiting", () => {
  it("rate limits send_notification and schedule_notification", async () => {
    const keys: string[] = [];
    const SEND_LIMITER = {
      limit: async ({ key }: { key: string }) => {
        keys.push(key);
        return { success: false };
      },
    };

    for (const [name, args] of [
      ["send_notification", { body: "too many" }],
      ["schedule_notification", { body: "too many", at: String(Date.now() + 60_000) }],
    ] as const) {
      const res = await toolCall(name, args, MASTER_KEY, { SEND_LIMITER });
      const body = (await res.json()) as ToolResult;
      expect(body.result?.isError).toBe(true);
      expect(body.result?.content?.[0]?.text).toMatch(/rate limit/);
    }
    // Keyed by the credential's hash, never the credential itself.
    expect(keys).toEqual(Array(2).fill(`send:${await sha256Hex(MASTER_KEY)}`));

    const scheduled = await env.DB.prepare("SELECT COUNT(*) AS count FROM scheduled").first<{ count: number }>();
    expect(scheduled?.count).toBe(0);
    const messages = await env.DB.prepare("SELECT COUNT(*) AS count FROM messages").first<{ count: number }>();
    expect(messages?.count).toBe(0);
  });
});
