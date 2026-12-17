import { env } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeAnswerWithin, normalizeChoices, normalizeMessage } from "../workers/message";
import { closeExpiredQuestions } from "../workers/scheduled";
import { waitForAnswer } from "../workers/store";
import type { Env } from "../workers/types";
import { authHeaders, callWorker, deviceHeaders, jsonCall, resetTables, stubPushFetch, subscribeTestDevice } from "./worker-helpers";

let pushed: string[] = [];
const admin = authHeaders();
const call = (path: string, init: RequestInit = {}) => callWorker(path, init, {}, true);
const json = <T>(path: string, init: RequestInit = {}) => jsonCall<T>(path, init, {}, true);
const subscribe = (endpoint: string, name: string) => subscribeTestDevice(endpoint, { name }).then((d) => d.deviceSecret!);

interface Question {
  id: string; choices: string[]; allowText: boolean; answered: boolean;
  answer: string | null; answeredBy: string | null; deadlineAt: number | null; expired: boolean;
}

const expire = (id: string) => env.DB.prepare("UPDATE messages SET deadline_at = ? WHERE id = ?").bind(Date.now() - 1000, id).run();

async function ask(choices: unknown = ["Ship it", "Hold"], extra: Record<string, unknown> = {}, headers: Record<string, string> = admin) {
  const { status, body } = await json<{ messageId: string; sent: number }>("/api/send", {
    method: "POST", headers, body: JSON.stringify({ title: "Deploy?", body: "v2 is ready", toGroup: "default", allowMultiple: true, choices, ...extra }),
  });
  expect(status).toBe(200);
  expect(body.sent).toBeGreaterThan(0);
  return body.messageId;
}

const answer = (id: string, secret: string, choice: string) =>
  json<{ success: boolean; question?: Question }>(`/api/me/messages/${id}/answer`, { method: "POST", headers: deviceHeaders(secret), body: JSON.stringify({ choice }) });

const reply = (id: string, secret: string, text: unknown) =>
  json<{ success: boolean; question?: Question; error?: string }>(`/api/me/messages/${id}/answer`, { method: "POST", headers: deviceHeaders(secret), body: JSON.stringify({ text }) });

async function tokenHeaders(scopes: string[] = ["send"]) {
  const { body } = await json<{ token: string }>("/api/admin/tokens", { method: "POST", headers: admin, body: JSON.stringify({ name: "agent", scopes }) });
  return { Authorization: `Bearer ${body.token}`, "Content-Type": "application/json" };
}

function mcpTool(name: string, args: Record<string, unknown>, headers: Record<string, string> = admin) {
  return call("/mcp", {
    method: "POST", headers: { ...headers, Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  }).then(async (res) => {
    const body = (await res.json()) as { result?: { content?: Array<{ text?: string }>; isError?: boolean } };
    return { isError: Boolean(body.result?.isError), data: body.result?.content?.[0]?.text?.startsWith("MCP error") ? {} : JSON.parse(body.result?.content?.[0]?.text ?? "{}") };
  });
}

beforeAll(() => stubPushFetch((url) => { pushed.push(url); return new Response(null, { status: 201 }); }));
afterAll(() => vi.unstubAllGlobals());
beforeEach(async () => { pushed = []; await resetTables(["devices", "messages", "push_logs", "scheduled", "api_tokens"], false); });

describe("normalizeChoices", () => {
  it("normalizes arrays/CSV, caps count/length, and forces archiving", () => {
    expect(normalizeChoices(["Yes", " No ", "Yes", ""])).toEqual(["Yes", "No"]);
    expect(normalizeChoices("Approve, Deny")).toEqual(["Approve", "Deny"]);
    expect(normalizeChoices(undefined)).toBeUndefined();
    expect(normalizeChoices([" ", ""])).toBeUndefined();
    expect(normalizeChoices(["a", "b", "c", "d", "e"])).toEqual(["a", "b", "c", "d"]);
    expect(normalizeChoices(["x".repeat(50)])?.[0]).toHaveLength(40);
    expect(normalizeMessage({ body: "q", choices: ["a", "b"], isArchive: false }).isArchive).toBe(true);
    expect(normalizeMessage({ body: "plain", isArchive: false }).isArchive).toBe(false);
  });
});

describe("answering a question", () => {
  it("never broadcasts an ambiguous approval or exposes device credentials and answers to readers", async () => {
    const a = await subscribeTestDevice("https://push.example.com/a");
    await subscribeTestDevice("https://push.example.com/c");
    for (const target of [{}, { device_keys: [] }, { to_group: "default" }, { group: "a" }]) {
      expect((await mcpTool("ask_human", { question: "Ship?", wait_seconds: 0, ...target })).isError).toBe(true);
    }
    expect((await mcpTool("ask_human", { question: "Ship?", device_keys: [a.deviceKey],
      requirePasskey: true, wait_seconds: 0 })).isError).toBe(true);
    const bad = { choices: ["Yes", "No"], body: "Ship?", require_passkey: true };
    expect((await call("/api/send", { method: "POST", headers: admin,
      body: JSON.stringify({ ...bad, deviceKeys: [a.deviceKey] }) })).status).toBe(400);
    const protectedBark = await call("/" + a.deviceKey, { method: "POST", headers: admin,
      body: JSON.stringify({ body: "Ship?", choices: ["Yes", "No"], requirePasskey: ["Yes"] }) });
    expect(protectedBark.status).toBe(409);
    expect(pushed).toEqual([]);
    const q = await mcpTool("ask_human", { question: "Ship?", device_keys: [a.deviceKey], wait_seconds: 0 });
    expect(pushed).toEqual(["https://push.example.com/a"]);
    expect((await answer(q.data.question_id, a.deviceSecret!, "Deny")).status).toBe(200);
    const audit = await env.DB.prepare("SELECT event, device_id FROM approval_audit WHERE message_id = ? ORDER BY id")
      .bind(q.data.question_id).all();
    expect(audit.results).toEqual([{event: "asked", device_id: null}, {event: "answered", device_id: a.id}]);
    const headers = await tokenHeaders(["read"]);
    for (const path of ["/api/devices", "/api/messages", "/api/messages/" + q.data.question_id]) {
      const response = await call(path, { headers });
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body).not.toContain(a.deviceKey);
      expect(body).not.toContain('"answer":"Deny"');
    }
  });
  it("records first answer, lists open=1, rejects invalid/plain/stranger reads", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const laptop = await subscribe("https://push.example.com/laptop", "Laptop");
    const id = await ask();

    const inbox = await json<{ messages: Array<{ id: string; choices: string; answer: string | null }> }>("/api/me/messages", { headers: deviceHeaders(phone) });
    expect(JSON.parse(inbox.body.messages[0].choices)).toEqual(["Ship it", "Hold"]);
    expect(inbox.body.messages[0].answer).toBeNull();

    const first = await answer(id, phone, "Hold");
    expect(first.status).toBe(200);
    expect(first.body.question).toMatchObject({ answered: true, answer: "Hold", answeredBy: "Phone" });
    const second = await answer(id, laptop, "Ship it");
    expect(second.status).toBe(409);
    expect(second.body.question?.answer).toBe("Hold");

    const open = await ask();
    const expired = await ask();
    await json("/api/send", { method: "POST", headers: admin, body: JSON.stringify({ body: "plain" }) });
    await expire(expired);
    const openList = await json<{ messages: Array<{ id: string }> }>("/api/me/messages?open=1", { headers: deviceHeaders(phone) });
    expect(openList.status).toBe(200);
    expect(openList.body.messages.map((m) => m.id)).toEqual([open]);

    expect((await answer(open, phone, "Maybe")).status).toBe(400);
    const plain = await json<{ messageId: string }>("/api/send", { method: "POST", headers: admin, body: JSON.stringify({ body: "just news" }) });
    expect((await answer(plain.body.messageId, phone, "Hold")).status).toBe(400);

    const before = await json<{ question: Question }>(`/api/questions/${open}`, { headers: admin });
    expect(before.body.question).toMatchObject({ answered: false, choices: ["Ship it", "Hold"] });
    await answer(open, phone, "Ship it");
    expect((await json<{ question: Question }>(`/api/questions/${open}?wait=5`, { headers: admin })).body.question).toMatchObject({ answered: true, answer: "Ship it" });
    expect((await call("/api/questions/nope", { headers: admin })).status).toBe(404);
  });

  it("lets only the asker withdraw a still-open question", async () => {
    const phone = await subscribe("https://push.example.com/cancel", "Phone");
    const owner = await tokenHeaders();
    const id = await ask(["Yes", "No"], {}, owner);
    const cancel = (headers: Record<string, string>) => call("/api/questions/" + id + "/cancel", { method: "POST", headers });
    expect((await cancel(await tokenHeaders())).status).toBe(404);
    expect((await cancel(owner)).status).toBe(200);
    expect((await answer(id, phone, "Yes")).status).toBe(410);
    expect((await cancel(owner)).status).toBe(404);
  });

  it("enforces asker ownership and admin fallback on /api/questions/:id", async () => {
    await subscribe("https://push.example.com/phone", "Phone");
    const asker = await tokenHeaders();
    const other = await tokenHeaders();
    const reader = await tokenHeaders(["send", "read"]);
    const id = await ask(undefined, { askedBy: "token:someone-else" }, asker);

    expect((await call(`/api/questions/${id}`, { headers: asker })).status).toBe(200);
    expect((await call(`/api/questions/${id}`, { headers: other })).status).toBe(404);
    expect((await call(`/api/questions/${id}`, { headers: reader })).status).toBe(404);
    expect((await call(`/api/questions/${id}`, { headers: admin })).status).toBe(200);
    expect((await call(`/api/questions/${id}`, { headers: await tokenHeaders(["admin"]) })).status).toBe(200);

    const masterQ = await ask();
    expect((await call(`/api/questions/${masterQ}`, { headers: other })).status).toBe(404);
    await env.DB.prepare("UPDATE messages SET asked_by = NULL WHERE id = ?").bind(masterQ).run();
    expect((await call(`/api/questions/${masterQ}`, { headers: other })).status).toBe(404);
    expect((await call(`/api/questions/${masterQ}`, { headers: admin })).status).toBe(200);
  });
});

describe("typed replies", () => {
  it("handles allowText validation, text-only questions, closure pushes, and ask_human", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    await subscribe("https://push.example.com/laptop", "Laptop");
    const buttonsOnly = await ask();
    expect((await reply(buttonsOnly, phone, "use staging")).status).toBe(400);

    const id = await ask(["Ship it", "Hold"], { allowText: true });
    expect((await reply(id, phone, "   ")).status).toBe(400);
    const res = await reply(id, phone, `  ${"x".repeat(1200)}  `);
    expect(res.status).toBe(200);
    expect(res.body.question).toMatchObject({ answered: true, allowText: true, answeredBy: "Phone", answer: "x".repeat(1000) });

    const textOnly = await ask(undefined, { choices: undefined, allowText: true });
    expect(await env.DB.prepare("SELECT choices, allow_text FROM messages WHERE id = ?").bind(textOnly).first()).toEqual({ choices: "[]", allow_text: 1 });
    expect((await answer(textOnly, phone, "anything")).status).toBe(400);
    expect((await reply(textOnly, phone, "release/2.4")).body.question?.answer).toBe("release/2.4");

    const closeQ = await ask(["Ship it"], { allowText: true });
    pushed = [];
    expect((await reply(closeQ, phone, "y".repeat(800))).status).toBe(200);
    expect(pushed).toEqual(["https://push.example.com/laptop"]);

    const asked = await mcpTool("ask_human", { to_group: "default", allow_multiple: true, question: "Which branch?", allow_text: true, wait_seconds: 0 });
    const mcpId = asked.data.question_id as string;
    expect(await env.DB.prepare("SELECT choices, allow_text FROM messages WHERE id = ?").bind(mcpId).first()).toEqual({ choices: "[]", allow_text: 1 });
    await reply(mcpId, phone, "release/2.4");
    expect((await mcpTool("get_answer", { question_id: mcpId, wait_seconds: 0 })).data).toMatchObject({ answered: true, answer: "release/2.4", typed: true });
  });
});

describe("waitForAnswer & instant wake-ups", () => {
  it("polls and wakes via DO for long-poll, ask_human, late waiters, and timeouts", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const id = await ask();
    let polls = 0;
    const state = await waitForAnswer(env.DB, id, 60_000, {
      pause: async () => { if (++polls === 2) await answer(id, phone, "Hold"); },
    });
    expect(polls).toBe(2);
    expect(state).toMatchObject({ answered: true, answer: "Hold" });

    const id2 = await ask();
    const started = Date.now();
    const waiting = json<{ question: Question }>(`/api/questions/${id2}?wait=60`, { headers: admin });
    await new Promise((r) => setTimeout(r, 300));
    await answer(id2, phone, "Ship it");
    expect((await waiting).body.question).toMatchObject({ answered: true, answer: "Ship it" });
    expect(Date.now() - started).toBeLessThan(5_000);

    const asking = mcpTool("ask_human", { to_group: "default", allow_multiple: true, question: "Deploy?", wait_seconds: 60 });
    let id3: string | undefined;
    for (let i = 0; i < 50 && !id3; i++) {
      await new Promise((r) => setTimeout(r, 50));
      id3 = (await env.DB.prepare("SELECT id FROM messages WHERE choices IS NOT NULL AND answer IS NULL").first<{ id: string }>())?.id;
    }
    await answer(id3!, phone, "Approve");
    expect((await asking).data).toMatchObject({ answered: true, answer: "Approve" });

    const lateStub = env.QUESTION_WAITER.get(env.QUESTION_WAITER.idFromName("late-waiter"));
    await lateStub.notify();
    expect(await lateStub.wait(10_000)).toBe(true);
    expect(await env.QUESTION_WAITER.get(env.QUESTION_WAITER.idFromName("nobody-answers")).wait(50)).toBe(false);
  });
});

describe("ask_human MCP tool & deadlines", () => {
  it("supports ask_human/get_answer lifecycle, defaults, and asker isolation", async () => {
    expect((await mcpTool("ask_human", { to_group: "default", allow_multiple: true, question: "Anyone?", wait_seconds: 0 })).isError).toBe(true);
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const asked = await mcpTool("ask_human", { to_group: "default", allow_multiple: true, question: "Drop 3 rows?", choices: ["Drop", "Keep"], wait_seconds: 0 });
    expect(asked.isError).toBe(false);
    expect(asked.data).toMatchObject({ answered: false });
    const id = asked.data.question_id as string;
    await answer(id, phone, "Drop");
    expect((await mcpTool("get_answer", { question_id: id, wait_seconds: 0 })).data).toMatchObject({ answered: true, answer: "Drop", typed: false, answered_by: "Phone" });

    const asker = await tokenHeaders();
    const q2 = (await mcpTool("ask_human", { to_group: "default", allow_multiple: true, question: "Deploy?", wait_seconds: 0 }, asker)).data.question_id as string;
    await answer(q2, phone, "Approve");
    expect(await mcpTool("get_answer", { question_id: q2, wait_seconds: 0 }, await tokenHeaders())).toMatchObject({ isError: true, data: { error: "question not found" } });
    expect((await mcpTool("get_answer", { question_id: q2, wait_seconds: 0 }, asker)).data).toMatchObject({ answered: true, answer: "Approve" });

    const defQ = await mcpTool("ask_human", { to_group: "default", allow_multiple: true, question: "Proceed?", wait_seconds: 0 });
    expect(await env.DB.prepare("SELECT choices, group_name, level FROM messages WHERE id = ?").bind(defQ.data.question_id).first())
      .toEqual({ choices: '["Deny","Approve"]', group_name: "questions", level: "timeSensitive" });
  });

  it("clamps answerWithin, rejects expired answers with 410, and stops waiting", async () => {
    expect(normalizeAnswerWithin(undefined)).toBe(24 * 3600);
    expect(normalizeAnswerWithin(5)).toBe(60);
    expect(normalizeAnswerWithin(30 * 24 * 3600)).toBe(7 * 24 * 3600);
    expect(normalizeMessage({ body: "plain" }).answerWithin).toBeUndefined();

    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const before = Date.now();
    const id = await ask(["Yes", "No"], { answerWithin: 600 });
    const q = (await json<{ question: Question }>(`/api/questions/${id}`, { headers: admin })).body.question;
    expect(q.deadlineAt).toBeGreaterThanOrEqual(before + 600_000);
    expect(q.deadlineAt).toBeLessThan(before + 610_000);
    expect(q.expired).toBe(false);

    await expire(id);
    const late = await answer(id, phone, "Yes");
    expect(late.status).toBe(410);
    expect(late.body.question).toMatchObject({ answered: false, expired: true });
    expect(await waitForAnswer(env.DB, id, 60_000, { pause: async () => { throw new Error("should not sleep"); } }))
      .toMatchObject({ answered: false, expired: true });

    const beforeMcp = Date.now();
    const asked = await mcpTool("ask_human", { to_group: "default", allow_multiple: true, question: "Proceed?", wait_seconds: 0 });
    const deadline = Date.parse(asked.data.deadline as string);
    expect(deadline).toBeGreaterThanOrEqual(beforeMcp + 3_599_000);
    expect(deadline).toBeLessThan(beforeMcp + 3_610_000);
    await expire(asked.data.question_id as string);
    expect((await mcpTool("get_answer", { question_id: asked.data.question_id, wait_seconds: 30 })).data).toMatchObject({ answered: false, expired: true });
  });
});

describe("closing a question on other devices", () => {
  it("recovers from closure ack failure and returns safe 503 on atomic commit failure", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    await subscribe("https://push.example.com/laptop", "Laptop");
    const id = await ask();
    await env.DB.prepare(`CREATE TRIGGER closure_ack_fault BEFORE UPDATE OF state ON question_closures
      WHEN NEW.state = 'delivered' BEGIN SELECT RAISE(ABORT, 'ack unavailable'); END;`).run();
    try {
      const waiting = json<{ question: Question }>(`/api/questions/${id}?wait=60`, { headers: admin });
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

    const id2 = await ask();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await env.DB.prepare(`CREATE TRIGGER closure_commit_fault BEFORE INSERT ON question_closures
      BEGIN SELECT RAISE(ABORT, 'PRIVATE SQL detail'); END;`).run();
    try {
      pushed = [];
      const result = await answer(id2, phone, "Hold");
      expect(result.status).toBe(503);
      expect(JSON.stringify(result)).not.toContain("PRIVATE");
      expect(warn).toHaveBeenCalledWith(JSON.stringify({ event: "question_closure_processor", result: "storage_or_processing_failure" }));
      expect(pushed).toEqual([]);
      expect(await env.DB.prepare("SELECT answer FROM messages WHERE id = ?").bind(id2).first("answer")).toBeNull();
    } finally { await env.DB.exec("DROP TRIGGER closure_commit_fault"); warn.mockRestore(); }
    expect((await answer(id2, phone, "Hold")).status).toBe(200);
  });

  it("notifies other devices on answer and closes expired questions once", async () => {
    const phone = await subscribe("https://push.example.com/phone", "Phone");
    const laptop = await subscribe("https://push.example.com/laptop", "Laptop");
    await subscribe("https://push.example.com/tablet", "Tablet");
    const id = await ask();
    pushed = [];
    expect((await answer(id, phone, "Hold")).status).toBe(200);
    expect(pushed.sort()).toEqual(["https://push.example.com/laptop", "https://push.example.com/tablet"]);
    pushed = [];
    expect((await answer(id, laptop, "Ship it")).status).toBe(409);
    expect(pushed).toEqual([]);

    const open = await ask();
    const before = await closeExpiredQuestions(env as unknown as Env);
    expect(before).toBe(0);
    await expire(open);
    await expire(id);
    pushed = [];
    expect(await closeExpiredQuestions(env as unknown as Env)).toBe(1);
    expect(pushed.sort()).toEqual(["https://push.example.com/laptop", "https://push.example.com/phone", "https://push.example.com/tablet"]);
    pushed = [];
    expect(await closeExpiredQuestions(env as unknown as Env)).toBe(0);
    expect(pushed).toEqual([]);
  });
});
