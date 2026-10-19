import { env, createExecutionContext } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../workers/app";
import { applyTemplate, fillPlaceholders } from "../workers/templates";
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

function adminHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${MASTER_KEY}`, "Content-Type": "application/json" };
}

async function subscribe(name: string): Promise<string> {
  const res = await call("/api/subscribe", {
    method: "POST",
    headers: adminHeaders(),
    body: JSON.stringify({ endpoint: `${PUSH_HOST}/${name}`, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth } }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { deviceKey: string }).deviceKey;
}

interface MessageRow {
  title: string;
  subtitle: string;
  body: string;
  url: string | null;
  group_name: string;
  level: string;
  notif_id: string | null;
}

async function messages(): Promise<MessageRow[]> {
  const { results } = await env.DB.prepare(
    "SELECT title, subtitle, body, url, group_name, level, notif_id FROM messages ORDER BY created_at"
  ).all<MessageRow>();
  return results;
}

const json = { "Content-Type": "application/json" };

const ALERTMANAGER = {
  version: "4",
  status: "firing",
  groupKey: '{}:{alertname="HighLatency"}',
  groupLabels: { alertname: "HighLatency" },
  commonLabels: { alertname: "HighLatency", severity: "page" },
  externalURL: "https://am.example.com",
  alerts: [
    {
      status: "firing",
      labels: { alertname: "HighLatency", instance: "api-1" },
      annotations: { summary: "api-1 p99 above 2s" },
      generatorURL: "https://prom.example.com/graph?g0.expr=1",
    },
    {
      status: "firing",
      labels: { alertname: "HighLatency", instance: "api-2" },
      annotations: {},
    },
  ],
};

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

describe("placeholders", () => {
  it("fills dot paths, array indexes and objects; leaves missing paths empty", () => {
    const payload = { a: { b: "x" }, list: [{ n: 1 }], obj: { k: true } };
    expect(fillPlaceholders("{{a.b}}-{{ list.0.n }}-{{obj}}-[{{nope.x}}]", payload)).toBe('x-1-{"k":true}-[]');
  });

  it("does not reach into prototypes", () => {
    expect(fillPlaceholders("{{constructor.name}}|{{a.__proto__}}", { a: {} })).toBe("|");
  });
});

describe("templates", () => {
  const headers = (event: string) => new Headers({ "X-GitHub-Event": event });

  it("maps a GitHub push to its commits", () => {
    const params = applyTemplate(
      "github",
      {
        ref: "refs/heads/main",
        compare: "https://github.com/o/r/compare/a...b",
        pusher: { name: "dana" },
        repository: { full_name: "o/r", html_url: "https://github.com/o/r" },
        commits: [{ message: "fix: one\n\nlong body" }, { message: "feat: two" }],
      },
      headers("push"),
      {}
    );
    expect(params).toMatchObject({
      title: "o/r",
      subtitle: "dana pushed 2 commits to main",
      body: "- fix: one\n- feat: two",
      url: "https://github.com/o/r/compare/a...b",
      group: "github",
    });
  });

  it("says merged for a closed, merged pull request and keys the id by PR", () => {
    const params = applyTemplate(
      "github",
      {
        action: "closed",
        repository: { full_name: "o/r" },
        sender: { login: "dana" },
        pull_request: { number: 7, title: "Add webhooks", merged: true, html_url: "https://github.com/o/r/pull/7" },
      },
      headers("pull_request"),
      {}
    );
    expect(params).toMatchObject({ subtitle: "PR #7 merged by dana", body: "Add webhooks", id: "gh-o/r-7" });
  });

  it("makes a failed workflow run time-sensitive and replaces it in place", () => {
    const params = applyTemplate(
      "github",
      {
        action: "completed",
        repository: { full_name: "o/r" },
        workflow_run: { id: 42, name: "CI", status: "completed", conclusion: "failure", head_branch: "main", display_title: "bump deps" },
      },
      headers("workflow_run"),
      {}
    );
    expect(params).toMatchObject({ subtitle: "CI failure", level: "timeSensitive", id: "gh-run-42" });
  });

  it("keeps low-value GitHub actions quiet and words them plainly", () => {
    const repository = { full_name: "o/r" };
    const sender = { login: "dana" };
    const issue = { number: 1, title: "Typo" };
    expect(applyTemplate("github", { action: "labeled", repository, sender, issue }, headers("issues"), {})).toMatchObject({
      level: "passive",
    });
    expect(
      applyTemplate("github", { action: "synchronize", repository, sender, pull_request: { number: 2 } }, headers("pull_request"), {})
    ).toMatchObject({ subtitle: "PR #2 updated by dana", level: "passive" });
    expect(
      applyTemplate("github", { action: "edited", repository, sender, issue, comment: { body: "x" } }, headers("issue_comment"), {})
    ).toMatchObject({ subtitle: "dana edited a comment on #1: Typo", level: "passive" });
    expect(
      applyTemplate("github", { ref: "v1", ref_type: "tag", repository, sender }, headers("create"), {})
    ).toMatchObject({ body: "dana created tag v1" });
    expect(
      applyTemplate("github", { ref: "refs/tags/v1", deleted: true, pusher: { name: "dana" }, repository }, headers("push"), {})
    ).toMatchObject({ body: "dana deleted tag v1", level: "passive" });
  });

  it("collapses a release's events into one notification and names unnamed runs after their workflow", () => {
    const release = { id: 9, tag_name: "v1.0.0", name: "" };
    const published = applyTemplate("github", { action: "published", release }, headers("release"), {});
    const created = applyTemplate("github", { action: "created", release }, headers("release"), {});
    expect(published).toMatchObject({ body: "v1.0.0", id: "gh-release-9", level: "active" });
    expect(created).toMatchObject({ id: "gh-release-9", level: "passive" });

    const run = applyTemplate(
      "github",
      { workflow: { name: "test" }, workflow_run: { id: 1, name: "", status: "in_progress", conclusion: null } },
      headers("workflow_run"),
      {}
    );
    expect(run).toMatchObject({ subtitle: "test in progress", level: "passive" });
  });

  it("summarizes an Alertmanager group and gives firing and resolved the same id", () => {
    const firing = applyTemplate("alertmanager", ALERTMANAGER, new Headers(), {});
    expect(firing).toMatchObject({
      title: "[FIRING:2] HighLatency",
      body: "• api-1 p99 above 2s\n• HighLatency",
      level: "timeSensitive",
      group: "alerts",
      url: "https://prom.example.com/graph?g0.expr=1",
    });
    const resolved = applyTemplate(
      "alertmanager",
      { ...ALERTMANAGER, status: "resolved", alerts: ALERTMANAGER.alerts.map((a) => ({ ...a, status: "resolved" })) },
      new Headers(),
      {}
    );
    expect(resolved).toMatchObject({ title: "[RESOLVED:2] HighLatency", level: "active" });
    expect(resolved.id).toBe(firing.id);
  });

  it("uses Grafana's own title and panel link", () => {
    const params = applyTemplate(
      "grafana",
      {
        ...ALERTMANAGER,
        title: "[FIRING:1] Disk full",
        message: "long default message",
        alerts: [{ status: "firing", labels: {}, annotations: { summary: "disk 95%" }, panelURL: "https://g.example.com/p" }],
      },
      new Headers(),
      {}
    );
    expect(params).toMatchObject({ title: "[FIRING:1] Disk full", body: "• disk 95%", url: "https://g.example.com/p" });
    expect(params.id).toMatch(/^grafana-/);
  });

  it("reads a Slack attachment the way Grafana and Alertmanager send it", () => {
    const params = applyTemplate(
      "slack",
      {
        channel: "#test",
        username: "Grafana",
        icon_emoji: ":emoji:",
        attachments: [
          {
            title: "[FIRING:1]  (val1)",
            title_link: "http://localhost/alerting/list",
            text: "**Firing**\n\nLabels:\n - alertname = alert1",
            fallback: "[FIRING:1]  (val1)",
            fields: [{ title: "Severity", value: "page", short: true }],
            color: "#D63232",
          },
        ],
      },
      new Headers(),
      {}
    );
    expect(params).toMatchObject({
      title: "[FIRING:1] (val1)",
      body: "**Firing**\n\nLabels:\n - alertname = alert1\n\n**Severity**: page",
      url: "http://localhost/alerting/list",
      level: "timeSensitive",
      markdown: true,
      group: "slack",
    });
    expect(applyTemplate("slack", { attachments: [{ text: "ok", color: "good" }] }, new Headers(), {}).level).toBeUndefined();
  });

  it("renders Slack blocks and mrkdwn, using text only as a fallback", () => {
    const params = applyTemplate(
      "slack",
      {
        text: "fallback only",
        blocks: [
          { type: "header", text: { type: "plain_text", text: "Deploy finished" } },
          { type: "section", text: { type: "mrkdwn", text: "*v2.3.1* is live on <https://app.example.com|prod> <!here>" } },
          { type: "section", fields: [{ type: "mrkdwn", text: "~old~ &amp; new" }] },
          { type: "context", elements: [{ type: "mrkdwn", text: "by ci" }, { type: "image", image_url: "x", alt_text: "" }] },
          { type: "divider" },
          { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Rollback" } }] },
        ],
      },
      new Headers(),
      {}
    );
    expect(params).toMatchObject({
      title: "Deploy finished",
      body: "**v2.3.1** is live on [prod](https://app.example.com) @here\n\n~~old~~ & new\n\nby ci",
    });
    expect(applyTemplate("slack", { text: "plain <https://x.io>" }, new Headers(), {}).body).toBe("plain https://x.io");
    expect(applyTemplate("slack", { text: ":rocket: shipped :unknown_one:" }, new Headers(), {}).body).toBe(
      "🚀 shipped :unknown_one:"
    );
    // Alertmanager's default: no text, and a fallback that only repeats the title and link.
    expect(
      applyTemplate(
        "slack",
        { attachments: [{ title: "[FIRING:2] Down", text: "", fallback: "[FIRING:2] Down | http://am", color: "danger" }] },
        new Headers(),
        {}
      )
    ).toMatchObject({ title: "[FIRING:2] Down", body: "" });
  });

  it("reads Discord content and embeds", () => {
    const params = applyTemplate(
      "discord",
      {
        username: "Grafana",
        avatar_url: "https://grafana.com/a.png",
        content: "**Firing**\n\nPanel: <http://localhost/d/abcd>",
        embeds: [
          {
            title: "[FIRING:1]  (val1)",
            url: "http://localhost/alerting/list",
            color: 14037554,
            fields: [{ name: "Zone", value: "us-1", inline: true }],
            image: { url: "https://img.example.com/p.png" },
          },
          { title: "Second", description: "more" },
        ],
      },
      new Headers(),
      {}
    );
    expect(params).toMatchObject({
      title: "[FIRING:1] (val1)",
      body: "**Firing**\n\nPanel: http://localhost/d/abcd\n\n**Zone**: us-1\n\n**Second**\n\nmore",
      url: "http://localhost/alerting/list",
      image: "https://img.example.com/p.png",
      icon: "https://grafana.com/a.png",
      level: "timeSensitive",
      group: "discord",
    });
    expect(applyTemplate("discord", { username: "bot", content: "hi" }, new Headers(), {})).toMatchObject({
      title: "bot",
      body: "hi",
    });
  });

  it("lets query params override the template, with placeholders, but never picks the target", () => {
    const params = applyTemplate("custom", { job: { name: "backup", ok: false } }, new Headers(), {
      template: "custom",
      toGroup: "ops",
      title: "{{job.name}}",
      body: "ok={{job.ok}}",
      level: "passive",
    });
    expect(params).toEqual({ title: "backup", body: "ok=false", level: "passive", group: "webhook" });
  });
});

describe("webhook routes", () => {
  it("POST /:deviceKey?template= sends a mapped GitHub form payload and ignores the payload's own fields", async () => {
    const key = await subscribe("hook-1");
    const payload = {
      action: "opened",
      repository: { full_name: "o/r" },
      sender: { login: "dana" },
      issue: { number: 3, title: "Broken", html_url: "https://github.com/o/r/issues/3" },
    };
    const res = await call(`/${key}?template=github&group=repo`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "X-GitHub-Event": "issues" },
      body: new URLSearchParams({ payload: JSON.stringify(payload) }),
    });
    expect(res.status).toBe(200);
    expect(await messages()).toEqual([
      {
        title: "o/r",
        subtitle: "Issue #3 opened by dana",
        body: "Broken",
        url: "https://github.com/o/r/issues/3",
        group_name: "repo",
        level: "active",
        notif_id: "gh-o/r-3",
      },
    ]);
  });

  it("POST /api/send?template= needs the send scope and takes its target from the query", async () => {
    await subscribe("hook-2");
    const body = JSON.stringify(ALERTMANAGER);

    const anonymous = await call("/api/send?template=alertmanager", { method: "POST", headers: json, body });
    expect(anonymous.status).toBe(401);

    const res = await call("/api/send?template=alertmanager&toGroup=nobody", { method: "POST", headers: adminHeaders(), body });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { sent: number }).sent).toBe(0);

    const all = await call("/api/send?template=alertmanager", { method: "POST", headers: adminHeaders(), body });
    expect(((await all.json()) as { sent: number }).sent).toBe(1);
    expect((await messages()).at(-1)).toMatchObject({ title: "[FIRING:2] HighLatency", group_name: "alerts" });
  });

  it("reads a Discord multipart body's payload_json", async () => {
    const key = await subscribe("hook-4");
    const form = new FormData();
    form.set("payload_json", JSON.stringify({ username: "bot", content: "with a file" }));
    form.set("files[0]", new Blob(["x"]), "x.txt");
    const res = await call(`/${key}?template=discord`, { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect((await messages()).at(-1)).toMatchObject({ title: "bot", body: "with a file", group_name: "discord" });
  });

  it("rejects an unknown template, a non-JSON body and a GET", async () => {
    const key = await subscribe("hook-3");
    const unknown = await call(`/${key}?template=nope`, { method: "POST", headers: json, body: "{}" });
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { message: string }).message).toContain("github");

    const notJson = await call(`/${key}?template=custom`, { method: "POST", headers: json, body: "hi" });
    expect(notJson.status).toBe(400);

    const viaGet = await call(`/${key}?template=custom`);
    expect(viaGet.status).toBe(405);

    const api = await call("/api/send?template=nope", { method: "POST", headers: adminHeaders(), body: "{}" });
    expect(api.status).toBe(400);
    expect(await messages()).toEqual([]);
  });

  it("returns 404 for an unknown device key", async () => {
    const res = await call(`/${"x".repeat(22)}?template=custom`, { method: "POST", headers: json, body: "{}" });
    expect(res.status).toBe(404);
  });
});
