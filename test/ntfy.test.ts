import { env, createExecutionContext } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../workers/app";
import { decodeHeader, levelForPriority } from "../workers/ntfy";
import type { Env } from "../workers/types";
import { FIXTURES, MASTER_KEY } from "./fixtures";
import { resetGroups } from "./group-helpers";

const ORIGIN = "https://pwa.test";
const PUSH_HOST = "https://push.example.com";

const realFetch = globalThis.fetch;

function call(path: string, init: RequestInit = {}): Promise<Response> {
  const request = new Request(`${ORIGIN}${path}`, init);
  return worker.fetch(
    request as unknown as Parameters<typeof worker.fetch>[0],
    env as unknown as Env,
    createExecutionContext()
  );
}

async function subscribe(name: string): Promise<string> {
  const res = await call("/api/subscribe", {
    method: "POST",
    headers: { Authorization: `Bearer ${MASTER_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint: `${PUSH_HOST}/${name}`, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { deviceKey: string }).deviceKey;
}

interface MessageRow {
  title: string;
  body: string;
  body_type: string;
  url: string | null;
  image: string | null;
  group_name: string;
  level: string;
}

async function lastMessage(): Promise<MessageRow | null> {
  return env.DB.prepare(
    "SELECT title, body, body_type, url, image, group_name, level FROM messages ORDER BY created_at DESC LIMIT 1"
  ).first<MessageRow>();
}

beforeAll(() => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(PUSH_HOST)) return new Response(null, { status: 201 });
    return realFetch(input as RequestInfo, init);
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  for (const table of ["devices", "messages", "push_logs"]) await env.DB.prepare(`DELETE FROM ${table}`).run();
  await resetGroups();
});

describe("ntfy helpers", () => {
  it("maps priorities to levels", () => {
    expect(["5", "urgent", "4", "high", "3", "2", "min", "x"].map(levelForPriority)).toEqual([
      "critical",
      "critical",
      "timeSensitive",
      "timeSensitive",
      "active",
      "passive",
      "passive",
      undefined,
    ]);
  });

  it("decodes RFC 2047 encoded headers", () => {
    expect(decodeHeader("=?UTF-8?B?w4lwaXNvZGUgdMOpbMOpY2hhcmfDqQ==?=")).toBe("Épisode téléchargé");
    expect(decodeHeader("=?utf-8?q?Caf=C3=A9_ouvert?=")).toBe("Café ouvert");
    expect(decodeHeader("plain")).toBe("plain");
  });
});

describe("ntfy-style publishing", () => {
  it("takes a plain-text body with ntfy headers", async () => {
    const key = await subscribe("n1");
    const res = await call(`/${key}`, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        "X-Title": "=?UTF-8?B?w4lwaXNvZGU=?=",
        "X-Priority": "4",
        "X-Tags": "warning,backup",
        "X-Click": "https://example.com/job",
        "X-Attach": "https://example.com/shot.png",
      },
      body: "Backup failed on nas-1",
    });
    expect(res.status).toBe(200);
    expect(await lastMessage()).toMatchObject({
      title: "⚠️ Épisode",
      body: "Backup failed on nas-1",
      body_type: "text",
      url: "https://example.com/job",
      image: "https://example.com/shot.png",
      level: "timeSensitive",
    });
  });

  it("treats `curl -d message` as text, but keeps Bark form sends working", async () => {
    const key = await subscribe("n2");
    const form = { "Content-Type": "application/x-www-form-urlencoded" };
    await call(`/${key}?title=Disk&priority=urgent&group=ops`, { method: "POST", headers: form, body: "CPU=95% on db" });
    expect(await lastMessage()).toMatchObject({ title: "Disk", body: "CPU=95% on db", level: "critical", group_name: "ops" });

    await call(`/${key}`, { method: "POST", headers: form, body: "title=Bark&body=still%20works" });
    expect(await lastMessage()).toMatchObject({ title: "Bark", body: "still works" });
  });

  it("reads Markdown from the header or content type, and sends an empty trigger as 'triggered'", async () => {
    const key = await subscribe("n3");
    await call(`/${key}`, { method: "POST", headers: { "Content-Type": "text/markdown" }, body: "**bold**" });
    expect(await lastMessage()).toMatchObject({ body: "**bold**", body_type: "markdown" });

    await call(`/${key}`, { method: "POST", headers: { Title: "Cron ran" } });
    expect(await lastMessage()).toMatchObject({ title: "Cron ran", body: "triggered" });
  });

  it("accepts ntfy's JSON publish to / with the device key as topic", async () => {
    const key = await subscribe("n4");
    const res = await call("/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: key, title: "Monitor", message: "api is down", priority: 5, tags: ["rotating_light"], click: "https://status.example.com" }),
    });
    expect(res.status).toBe(200);
    expect(await lastMessage()).toMatchObject({
      title: "🚨 Monitor",
      body: "api is down",
      level: "critical",
      url: "https://status.example.com",
    });

    await call("/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: key, message: "down", actions: [{ action: "http", url: "https://x" }, { action: "view", label: "Open", url: "https://api.example.com" }] }),
    });
    expect(await lastMessage()).toMatchObject({ url: "https://api.example.com" });

    const unknown = await call("/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: "x".repeat(22), message: "hi" }),
    });
    expect(unknown.status).toBe(404);
    const noTopic = await call("/", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(noTopic.status).toBe(400);
  });

  it("takes everything from the query, as Sonarr sends it", async () => {
    const key = await subscribe("n6");
    const query = new URLSearchParams({ title: "Sonarr", message: "Episode downloaded", priority: "2", tags: "tada,tv", click: "https://sonarr.local" });
    const res = await call(`/${key}?${query}`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(await lastMessage()).toMatchObject({ title: "🎉 Sonarr", body: "Episode downloaded", level: "passive", url: "https://sonarr.local" });
  });

  it("leaves JSON Bark sends alone", async () => {
    const key = await subscribe("n5");
    await call(`/${key}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "json", body: "bark" }) });
    expect(await lastMessage()).toMatchObject({ title: "json", body: "bark" });
  });
});
