import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../workers/app";
import { normalizeAnswerWithin, normalizeChoices, normalizeMessage } from "../workers/message";
import { closeExpiredQuestions } from "../workers/scheduled";
import { waitForAnswer } from "../workers/store";
import type { Env } from "../workers/types";
import { FIXTURES, MASTER_KEY } from "./fixtures";

const ORIGIN = "https://pwa.test";
const realFetch = globalThis.fetch;
/** Push service endpoints hit, in order. */
let pushed: string[] = [];

/** Calls the worker and waits for its waitUntil work (e.g. closing pushes). */
async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const request = new Request(`${ORIGIN}${path}`, init);
  const ctx = createExecutionContext();
  const res = await worker.fetch(request as unknown as Parameters<typeof worker.fetch>[0], env as unknown as Env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function jsonCall<T>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  const res = await call(path, init);
  return { status: res.status, body: (await res.json().catch(() => ({}))) as T };
}

const admin = { Authorization: `Bearer ${MASTER_KEY}`, "Content-Type": "application/json" };

function deviceHeaders(secret: string): Record<string, string> {
  return { Authorization: `Device ${secret}`, "Content-Type": "application/json" };
}

/** Subscribes an approved device and returns its secret. */
async function subscribe(endpoint: string, name: string): Promise<string> {
  const { status, body } = await jsonCall<{ deviceSecret: string }>("/api/subscribe", {
    method: "POST",
    headers: admin,
    body: JSON.stringify({ endpoint, name, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }),
  });
  expect(status).toBe(200);
  return body.deviceSecret;
}

interface Question {
  id: string;
  choices: string[];
  allowText: boolean;
  answered: boolean;
  answer: string | null;
  answeredBy: string | null;
  deadlineAt: number | null;
  expired: boolean;
}

/** Moves a question's deadline into the past. */
async function expire(id: string): Promise<void> {
  await env.DB.prepare("UPDATE messages SET deadline_at = ? WHERE id = ?").bind(Date.now() - 1000, id).run();
}

async function ask(
  choices: unknown = ["Ship it", "Hold"],
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = admin
): Promise<string> {
  const { status, body } = await jsonCall<{ messageId: string; sent: number }>("/api/send", {
    method: "POST",
    headers,
    body: JSON.stringify({ title: "Deploy?", body: "v2 is ready", choices, ...extra }),
  });
  expect(status).toBe(200);
  expect(body.sent).toBeGreaterThan(0);
  return body.messageId;
}

function answer(id: string, secret: string, choice: string) {
  return jsonCall<{ success: boolean; question?: Question }>(`/api/me/messages/${id}/answer`, {
    method: "POST",
    headers: deviceHeaders(secret),
    body: JSON.stringify({ choice }),
  });
}

/** Headers for a new API token with these scopes. */
async function tokenHeaders(scopes: string[] = ["send"]): Promise<Record<string, string>> {
  const { body } = await jsonCall<{ token: string }>("/api/admin/tokens", {
    method: "POST",
    headers: admin,
    body: JSON.stringify({ name: "agent", scopes }),
  });
  return { Authorization: `Bearer ${body.token}`, "Content-Type": "application/json" };
}

function reply(id: string, secret: string, text: unknown) {
  return jsonCall<{ success: boolean; question?: Question; error?: string }>(`/api/me/messages/${id}/answer`, {
    method: "POST",
    headers: deviceHeaders(secret),
    body: JSON.stringify({ text }),
  });
}

function mcpTool(name: string, args: Record<string, unknown>, headers: Record<string, string> = admin) {
  return call("/mcp", {
    method: "POST",
    headers: { ...headers, Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  }).then(async (res) => {
    const body = (await res.json()) as { result?: { content?: Array<{ text?: string }>; isError?: boolean } };
    return { isError: Boolean(body.result?.isError), data: JSON.parse(body.result?.content?.[0]?.text ?? "{}") };
  });
}

beforeAll(() => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://push.example.com")) {
      pushed.push(url);
      return new Response(null, { status: 201 });
    }
    return realFetch(input as RequestInfo, init);
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  pushed = [];
  for (const table of ["devices", "messages", "push_logs", "scheduled", "api_tokens"]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
});

describe("normalizeChoices", () => {
  it("accepts arrays and comma-separated strings, trimmed and de-duplicated", () => {
    expect(normalizeChoices(["Yes", " No ", "Yes", ""])).toEqual(["Yes", "No"]);
    expect(normalizeChoices("Approve, Deny")).toEqual(["Approve", "Deny"]);
    expect(normalizeChoices(undefined)).toBeUndefined();
    expect(normalizeChoices([" ", ""])).toBeUndefined();
  });

  it("caps the count and the length", () => {
    expect(normalizeChoices(["a", "b", "c", "d", "e"])).toEqual(["a", "b", "c", "d"]);
    expect(normalizeChoices(["x".repeat(50)])?.[0]).toHaveLength(40);
  });

  it("forces a question to be archived", () => {
    expect(normalizeMessage({ body: "q", choices: ["a", "b"], isArchive: false }).isArchive).toBe(true);
    expect(normalizeMessage({ body: "plain", isArchive: false }).isArchive).toBe(false);
  });
});

describe("answering a question", () => {
  it("records the first answer and rejects later ones", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const laptop = await subscribe("https://push.example.com/laptop", "Laptop");
    const id = await ask();

    const inbox = await jsonCall<{ messages: Array<{ id: string; choices: string; answer: string | null }> }>(
      "/api/me/messages",
      { headers: deviceHeaders(phone) }
    );
    expect(JSON.parse(inbox.body.messages[0].choices)).toEqual(["Ship it", "Hold"]);
    expect(inbox.body.messages[0].answer).toBeNull();

    const first = await answer(id, phone, "Hold");
    expect(first.status).toBe(200);
    expect(first.body.question).toMatchObject({ answered: true, answer: "Hold", answeredBy: "Phone" });

    const second = await answer(id, laptop, "Ship it");
    expect(second.status).toBe(409);
    expect(second.body.question?.answer).toBe("Hold");
  });

  it("lists only open questions with open=1", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const open = await ask();
    const answered = await ask();
    const expired = await ask();
    await jsonCall("/api/send", { method: "POST", headers: admin, body: JSON.stringify({ body: "plain" }) });
    await answer(answered, phone, "Hold");
    await expire(expired);

    const list = await jsonCall<{ messages: Array<{ id: string }> }>("/api/me/messages?open=1", {
      headers: deviceHeaders(phone),
    });
    expect(list.status).toBe(200);
    expect(list.body.messages.map((m) => m.id)).toEqual([open]);
  });

  it("rejects a choice that is not offered, and plain messages", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const id = await ask();
    expect((await answer(id, phone, "Maybe")).status).toBe(400);

    const plain = await jsonCall<{ messageId: string }>("/api/send", {
      method: "POST",
      headers: admin,
      body: JSON.stringify({ body: "just news" }),
    });
    expect((await answer(plain.body.messageId, phone, "Hold")).status).toBe(400);
  });

  it("lets the asker read the answer", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const id = await ask();

    const before = await jsonCall<{ question: Question }>(`/api/questions/${id}`, { headers: admin });
    expect(before.body.question).toMatchObject({ answered: false, choices: ["Ship it", "Hold"] });

    await answer(id, phone, "Ship it");
    const after = await jsonCall<{ question: Question }>(`/api/questions/${id}?wait=5`, { headers: admin });
    expect(after.body.question).toMatchObject({ answered: true, answer: "Ship it" });

    expect((await call("/api/questions/nope", { headers: admin })).status).toBe(404);
  });

  it("hides the answer from tokens that did not ask", async () => {
    await subscribe("https://push.example.com/phone", "Phone");
    const asker = await tokenHeaders();
    const other = await tokenHeaders();
    const reader = await tokenHeaders(["send", "read"]);
    // askedBy in the body is ignored: the server sets it from the credential.
    const id = await ask(undefined, { askedBy: "token:someone-else" }, asker);

    expect((await call(`/api/questions/${id}`, { headers: asker })).status).toBe(200);
    expect((await call(`/api/questions/${id}`, { headers: other })).status).toBe(404);
    expect((await call(`/api/questions/${id}`, { headers: reader })).status).toBe(404);
    // An instance admin can still read any question.
    expect((await call(`/api/questions/${id}`, { headers: admin })).status).toBe(200);
    expect((await call(`/api/questions/${id}`, { headers: await tokenHeaders(["admin"]) })).status).toBe(200);
  });

  it("keeps a master-key question from send tokens, and old unowned questions admin-only", async () => {
    await subscribe("https://push.example.com/phone", "Phone");
    const token = await tokenHeaders();
    const id = await ask();
    expect((await call(`/api/questions/${id}`, { headers: token })).status).toBe(404);

    await env.DB.prepare("UPDATE messages SET asked_by = NULL WHERE id = ?").bind(id).run();
    expect((await call(`/api/questions/${id}`, { headers: token })).status).toBe(404);
    expect((await call(`/api/questions/${id}`, { headers: admin })).status).toBe(200);
  });
});

describe("typed replies", () => {
  it("takes text, trimmed and capped, only when the question allows it", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const buttonsOnly = await ask();
    expect((await reply(buttonsOnly, phone, "use staging")).status).toBe(400);

    const id = await ask(["Ship it", "Hold"], { allowText: true });
    expect((await reply(id, phone, "   ")).status).toBe(400);
    const res = await reply(id, phone, `  ${"x".repeat(1200)}  `);
    expect(res.status).toBe(200);
    expect(res.body.question?.answer).toBe("x".repeat(1000));
    expect(res.body.question).toMatchObject({ answered: true, allowText: true, answeredBy: "Phone" });
  });

  it("allows a text-only question with no buttons", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const id = await ask(undefined, { choices: undefined, allowText: true });
    const row = await env.DB.prepare("SELECT choices, allow_text FROM messages WHERE id = ?").bind(id).first();
    expect(row).toEqual({ choices: "[]", allow_text: 1 });
    expect((await answer(id, phone, "anything")).status).toBe(400);
    expect((await reply(id, phone, "release/2.4")).body.question?.answer).toBe("release/2.4");
  });

  it("closes a typed answer on the other devices", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    await subscribe("https://push.example.com/laptop", "Laptop");
    const id = await ask(["Ship it"], { allowText: true });
    pushed = [];
    expect((await reply(id, phone, "y".repeat(800))).status).toBe(200);
    expect(pushed).toEqual(["https://push.example.com/laptop"]);
  });

  it("lets ask_human take a typed reply and flags it as typed", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const asked = await mcpTool("ask_human", { question: "Which branch?", allow_text: true, wait_seconds: 0 });
    const id = asked.data.question_id as string;
    const row = await env.DB.prepare("SELECT choices, allow_text FROM messages WHERE id = ?").bind(id).first();
    expect(row).toEqual({ choices: "[]", allow_text: 1 });

    await reply(id, phone, "release/2.4");
    const got = await mcpTool("get_answer", { question_id: id, wait_seconds: 0 });
    expect(got.data).toMatchObject({ answered: true, answer: "release/2.4", typed: true });
  });
});

describe("waitForAnswer", () => {
  it("polls until the answer arrives", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const id = await ask();
    let polls = 0;
    const state = await waitForAnswer(env.DB, id, 60_000, {
      pause: async () => {
        polls++;
        if (polls === 2) await answer(id, phone, "Hold");
      },
    });
    expect(polls).toBe(2);
    expect(state).toMatchObject({ answered: true, answer: "Hold" });
  });
});

describe("instant wake-ups", () => {
  it("returns a long-poll as soon as the answer lands, not at the next poll", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const id = await ask();
    const started = Date.now();
    const waiting = jsonCall<{ question: Question }>(`/api/questions/${id}?wait=60`, { headers: admin });
    await new Promise((r) => setTimeout(r, 300));
    await answer(id, phone, "Ship it");
    const { body } = await waiting;
    expect(body.question).toMatchObject({ answered: true, answer: "Ship it" });
    // The waiter re-checks D1 only every WAKE_POLL_MS (30 s); only a wake-up gets here this fast.
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("wakes ask_human while it waits", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const asking = mcpTool("ask_human", { question: "Deploy?", wait_seconds: 60 });
    // Find the question once it is archived, then answer it.
    let id: string | undefined;
    for (let i = 0; i < 50 && !id; i++) {
      await new Promise((r) => setTimeout(r, 50));
      id = (await env.DB.prepare("SELECT id FROM messages WHERE choices IS NOT NULL").first<{ id: string }>())?.id;
    }
    await answer(id!, phone, "Approve");
    expect((await asking).data).toMatchObject({ answered: true, answer: "Approve" });
  });

  it("remembers an answer for a waiter that arrives after the wake-up", async () => {
    const stub = env.QUESTION_WAITER.get(env.QUESTION_WAITER.idFromName("late-waiter"));
    await stub.notify();
    expect(await stub.wait(10_000)).toBe(true);
  });

  it("times out without a wake-up", async () => {
    const stub = env.QUESTION_WAITER.get(env.QUESTION_WAITER.idFromName("nobody-answers"));
    expect(await stub.wait(50)).toBe(false);
  });
});

describe("ask_human MCP tool", () => {
  it("asks, then returns the answer through get_answer", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");

    const asked = await mcpTool("ask_human", {
      question: "Drop the 3 duplicate rows?",
      choices: ["Drop", "Keep"],
      wait_seconds: 0,
    });
    expect(asked.isError).toBe(false);
    expect(asked.data).toMatchObject({ answered: false });
    const id = asked.data.question_id as string;

    await answer(id, phone, "Drop");
    const got = await mcpTool("get_answer", { question_id: id, wait_seconds: 0 });
    expect(got.data).toMatchObject({ answered: true, answer: "Drop", typed: false, answered_by: "Phone" });
  });

  it("answers get_answer only for the token that asked", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const asker = await tokenHeaders();
    const asked = await mcpTool("ask_human", { question: "Deploy?", wait_seconds: 0 }, asker);
    const id = asked.data.question_id as string;
    await answer(id, phone, "Approve");

    const stranger = await mcpTool("get_answer", { question_id: id, wait_seconds: 0 }, await tokenHeaders());
    expect(stranger).toMatchObject({ isError: true, data: { error: "question not found" } });
    const mine = await mcpTool("get_answer", { question_id: id, wait_seconds: 0 }, asker);
    expect(mine.data).toMatchObject({ answered: true, answer: "Approve" });
  });

  it("defaults to Approve / Deny and fails when no device is reached", async () => {
    const none = await mcpTool("ask_human", { question: "Anyone?", wait_seconds: 0 });
    expect(none.isError).toBe(true);

    await subscribe("https://push.example.com/phone", "Phone");
    const asked = await mcpTool("ask_human", { question: "Proceed?", wait_seconds: 0 });
    const row = await env.DB.prepare("SELECT choices, group_name, level FROM messages WHERE id = ?")
      .bind(asked.data.question_id)
      .first<{ choices: string; group_name: string; level: string }>();
    expect(row).toEqual({ choices: '["Approve","Deny"]', group_name: "questions", level: "timeSensitive" });
  });
});

describe("question deadlines", () => {
  it("defaults to 24 hours and clamps answerWithin", async () => {
    expect(normalizeAnswerWithin(undefined)).toBe(24 * 3600);
    expect(normalizeAnswerWithin(5)).toBe(60);
    expect(normalizeAnswerWithin(30 * 24 * 3600)).toBe(7 * 24 * 3600);
    expect(normalizeMessage({ body: "plain" }).answerWithin).toBeUndefined();

    await subscribe("https://push.example.com/phone", "Phone");
    const before = Date.now();
    const id = await ask(["Yes", "No"], { answerWithin: 600 });
    const { body } = await jsonCall<{ question: Question }>(`/api/questions/${id}`, { headers: admin });
    expect(body.question.deadlineAt).toBeGreaterThanOrEqual(before + 600_000);
    expect(body.question.deadlineAt).toBeLessThan(before + 610_000);
    expect(body.question.expired).toBe(false);
  });

  it("rejects an answer after the deadline with 410", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const id = await ask();
    await expire(id);

    const late = await answer(id, phone, "Ship it");
    expect(late.status).toBe(410);
    expect(late.body.question).toMatchObject({ answered: false, expired: true });
  });

  it("stops waiting when the question expires", async () => {
    await subscribe("https://push.example.com/phone", "Phone");
    const id = await ask();
    await expire(id);
    const state = await waitForAnswer(env.DB, id, 60_000, {
      pause: async () => {
        throw new Error("should not sleep");
      },
    });
    expect(state).toMatchObject({ answered: false, expired: true });
  });

  it("gives ask_human a 1 hour default and reports expiry through get_answer", async () => {
    await subscribe("https://push.example.com/phone", "Phone");
    const before = Date.now();
    const asked = await mcpTool("ask_human", { question: "Proceed?", wait_seconds: 0 });
    const deadline = Date.parse(asked.data.deadline as string);
    expect(deadline).toBeGreaterThanOrEqual(before + 3_599_000);
    expect(deadline).toBeLessThan(before + 3_610_000);

    await expire(asked.data.question_id as string);
    const got = await mcpTool("get_answer", { question_id: asked.data.question_id, wait_seconds: 30 });
    expect(got.data).toMatchObject({ answered: false, expired: true });
  });
});

describe("closing a question on other devices", () => {
  it("keeps a committed answer HTTP-successful and wakes its DO when closure acknowledgement fails", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    await subscribe("https://push.example.com/laptop", "Laptop");
    const id = await ask();
    await env.DB.prepare(`CREATE TRIGGER closure_ack_fault BEFORE UPDATE OF state ON question_closures
      WHEN NEW.state = 'delivered' BEGIN SELECT RAISE(ABORT, 'ack unavailable'); END;`).run();
    try {
      const waiting = jsonCall<{ question: Question }>(`/api/questions/${id}?wait=60`, { headers: admin });
      expect((await answer(id, phone, "Hold")).status).toBe(200);
      expect((await waiting).body.question.answer).toBe("Hold");
      expect(await env.DB.prepare("SELECT state FROM question_closures WHERE message_id = ?").bind(id).first("state")).toBe("leased");
    } finally { await env.DB.exec("DROP TRIGGER closure_ack_fault"); }
    await env.DB.prepare("UPDATE question_closures SET due_at = 0, lease_until = 0 WHERE message_id = ?").bind(id).run();
    pushed = [];
    await closeExpiredQuestions(env as unknown as Env);
    expect(pushed).toEqual(["https://push.example.com/laptop"]);
    expect(await env.DB.prepare("SELECT state FROM question_closures WHERE message_id = ?").bind(id).first("state")).toBe("delivered");
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM push_logs WHERE message_id = ?").bind(id).first("n")).toBe(2);
  });

  it("returns a safe retryable error when atomic closure fails, without forwarding SQL details", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    await subscribe("https://push.example.com/laptop", "Laptop");
    const id = await ask();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await env.DB.prepare(`CREATE TRIGGER closure_commit_fault BEFORE INSERT ON question_closures
      BEGIN SELECT RAISE(ABORT, 'PRIVATE SQL detail'); END;`).run();
    try {
      pushed = [];
      const result = await answer(id, phone, "Hold");
      expect(result.status).toBe(503); expect(JSON.stringify(result)).not.toContain("PRIVATE");
      expect(JSON.stringify(warn.mock.calls)).not.toContain("PRIVATE");
      expect(warn).toHaveBeenCalledWith(JSON.stringify({ event: "question_closure_processor", result: "storage_or_processing_failure" }));
      expect(pushed).toEqual([]);
      expect(await env.DB.prepare("SELECT answer FROM messages WHERE id = ?").bind(id).first("answer")).toBeNull();
    } finally { await env.DB.exec("DROP TRIGGER closure_commit_fault"); warn.mockRestore(); }
    expect((await answer(id, phone, "Hold")).status).toBe(200);
  });

  it("pushes an update to every other recipient once answered", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const laptop = await subscribe("https://push.example.com/laptop", "Laptop");
    await subscribe("https://push.example.com/tablet", "Tablet");
    const id = await ask();
    pushed = [];

    expect((await answer(id, phone, "Hold")).status).toBe(200);
    expect(pushed.sort()).toEqual(["https://push.example.com/laptop", "https://push.example.com/tablet"]);

    // A rejected (second) answer pushes nothing.
    pushed = [];
    expect((await answer(id, laptop, "Ship it")).status).toBe(409);
    expect(pushed).toEqual([]);
  });

  it("closes expired questions once from the cron, and leaves answered ones alone", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    await subscribe("https://push.example.com/laptop", "Laptop");
    const open = await ask();
    const answered = await ask();
    await answer(answered, phone, "Hold");
    await expire(open);
    await expire(answered);
    pushed = [];

    expect(await closeExpiredQuestions(env as unknown as Env)).toBe(1);
    expect(pushed.sort()).toEqual(["https://push.example.com/laptop", "https://push.example.com/phone"]);

    pushed = [];
    expect(await closeExpiredQuestions(env as unknown as Env)).toBe(0);
    expect(pushed).toEqual([]);
  });

  it("leaves questions before their deadline open", async () => {
    await subscribe("https://push.example.com/phone", "Phone");
    await ask();
    expect(await closeExpiredQuestions(env as unknown as Env)).toBe(0);
  });
});
