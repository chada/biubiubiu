import { env } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { applyTemplate, fillPlaceholders } from "../workers/templates";
import { authHeaders, callWorker, resetTables, stubPushFetch, subscribeTestDevice, PUSH_HOST } from "./worker-helpers";

const json = { "Content-Type": "application/json" };
const h = (event?: string) => new Headers(event ? { "X-GitHub-Event": event } : undefined);
const subscribe = (name: string) => subscribeTestDevice(`${PUSH_HOST}/${name}`).then((d) => d.deviceKey);
const messages = async () =>
  (await env.DB.prepare("SELECT title, subtitle, body, url, group_name, level, notif_id FROM messages ORDER BY created_at").all<{
    title: string; subtitle: string; body: string; url: string | null; group_name: string; level: string; notif_id: string | null;
  }>()).results;

const ALERTMANAGER = {
  version: "4", status: "firing", groupKey: '{}:{alertname="HighLatency"}',
  groupLabels: { alertname: "HighLatency" }, commonLabels: { alertname: "HighLatency", severity: "page" },
  externalURL: "https://am.example.com",
  alerts: [
    { status: "firing", labels: { alertname: "HighLatency", instance: "api-1" }, annotations: { summary: "api-1 p99 above 2s" }, generatorURL: "https://prom.example.com/graph?g0.expr=1" },
    { status: "firing", labels: { alertname: "HighLatency", instance: "api-2" }, annotations: {} },
  ],
};

beforeAll(() => stubPushFetch());
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => resetTables(["devices", "messages", "push_logs"]));

describe("placeholders", () => {
  it("fills dot paths, array indexes and objects; leaves missing paths empty and blocks prototypes", () => {
    expect(fillPlaceholders("{{a.b}}-{{ list.0.n }}-{{obj}}-[{{nope.x}}]", { a: { b: "x" }, list: [{ n: 1 }], obj: { k: true } })).toBe('x-1-{"k":true}-[]');
    expect(fillPlaceholders("{{constructor.name}}|{{a.__proto__}}", { a: {} })).toBe("|");
  });
});

describe("templates", () => {
  it("maps GitHub events (push, pull_request, workflow_run, release, low-value actions)", () => {
    const repository = { full_name: "o/r", html_url: "https://github.com/o/r" };
    const sender = { login: "dana" };
    expect(applyTemplate("github", {
      ref: "refs/heads/main", compare: "https://github.com/o/r/compare/a...b", pusher: { name: "dana" }, repository,
      commits: [{ message: "fix: one\n\nlong body" }, { message: "feat: two" }],
    }, h("push"), {})).toMatchObject({ title: "o/r", subtitle: "dana pushed 2 commits to main", body: "- fix: one\n- feat: two", url: "https://github.com/o/r/compare/a...b", group: "github" });

    expect(applyTemplate("github", {
      action: "closed", repository, sender,
      pull_request: { number: 7, title: "Add webhooks", merged: true, html_url: "https://github.com/o/r/pull/7" },
    }, h("pull_request"), {})).toMatchObject({ subtitle: "PR #7 merged by dana", body: "Add webhooks", id: "gh-o/r-7" });

    expect(applyTemplate("github", {
      action: "completed", repository,
      workflow_run: { id: 42, name: "CI", status: "completed", conclusion: "failure", head_branch: "main", display_title: "bump deps" },
    }, h("workflow_run"), {})).toMatchObject({ subtitle: "CI failure", level: "timeSensitive", id: "gh-run-42" });

    const issue = { number: 1, title: "Typo" };
    expect(applyTemplate("github", { action: "labeled", repository, sender, issue }, h("issues"), {})).toMatchObject({ level: "passive" });
    expect(applyTemplate("github", { action: "synchronize", repository, sender, pull_request: { number: 2 } }, h("pull_request"), {})).toMatchObject({ subtitle: "PR #2 updated by dana", level: "passive" });
    expect(applyTemplate("github", { action: "edited", repository, sender, issue, comment: { body: "x" } }, h("issue_comment"), {})).toMatchObject({ subtitle: "dana edited a comment on #1: Typo", level: "passive" });
    expect(applyTemplate("github", { ref: "v1", ref_type: "tag", repository, sender }, h("create"), {})).toMatchObject({ body: "dana created tag v1" });
    expect(applyTemplate("github", { ref: "refs/tags/v1", deleted: true, pusher: { name: "dana" }, repository }, h("push"), {})).toMatchObject({ body: "dana deleted tag v1", level: "passive" });

    const release = { id: 9, tag_name: "v1.0.0", name: "" };
    expect(applyTemplate("github", { action: "published", release }, h("release"), {})).toMatchObject({ body: "v1.0.0", id: "gh-release-9", level: "active" });
    expect(applyTemplate("github", { action: "created", release }, h("release"), {})).toMatchObject({ id: "gh-release-9", level: "passive" });
    expect(applyTemplate("github", { workflow: { name: "test" }, workflow_run: { id: 1, name: "", status: "in_progress", conclusion: null } }, h("workflow_run"), {}))
      .toMatchObject({ subtitle: "test in progress", level: "passive" });
  });

  it("maps Alertmanager and Grafana payloads with stable firing/resolved ids", () => {
    const firing = applyTemplate("alertmanager", ALERTMANAGER, h(), {});
    expect(firing).toMatchObject({ title: "[FIRING:2] HighLatency", body: "• api-1 p99 above 2s\n• HighLatency", level: "timeSensitive", group: "alerts", url: "https://prom.example.com/graph?g0.expr=1" });
    const resolved = applyTemplate("alertmanager", { ...ALERTMANAGER, status: "resolved", alerts: ALERTMANAGER.alerts.map((a) => ({ ...a, status: "resolved" })) }, h(), {});
    expect(resolved).toMatchObject({ title: "[RESOLVED:2] HighLatency", level: "active" });
    expect(resolved.id).toBe(firing.id);

    const grafana = applyTemplate("grafana", {
      ...ALERTMANAGER, title: "[FIRING:1] Disk full", message: "long default message",
      alerts: [{ status: "firing", labels: {}, annotations: { summary: "disk 95%" }, panelURL: "https://g.example.com/p" }],
    }, h(), {});
    expect(grafana).toMatchObject({ title: "[FIRING:1] Disk full", body: "• disk 95%", url: "https://g.example.com/p" });
    expect(grafana.id).toMatch(/^grafana-/);
  });

  it("maps Slack attachments, blocks, and mrkdwn", () => {
    expect(applyTemplate("slack", {
      channel: "#test", username: "Grafana", icon_emoji: ":emoji:",
      attachments: [{ title: "[FIRING:1]  (val1)", title_link: "http://localhost/alerting/list", text: "**Firing**\n\nLabels:\n - alertname = alert1", fallback: "[FIRING:1]  (val1)", fields: [{ title: "Severity", value: "page", short: true }], color: "#D63232" }],
    }, h(), {})).toMatchObject({ title: "[FIRING:1] (val1)", body: "**Firing**\n\nLabels:\n - alertname = alert1\n\n**Severity**: page", url: "http://localhost/alerting/list", level: "timeSensitive", markdown: true, group: "slack" });
    expect(applyTemplate("slack", { attachments: [{ text: "ok", color: "good" }] }, h(), {}).level).toBeUndefined();

    expect(applyTemplate("slack", {
      text: "fallback only",
      blocks: [
        { type: "header", text: { type: "plain_text", text: "Deploy finished" } },
        { type: "section", text: { type: "mrkdwn", text: "*v2.3.1* is live on <https://app.example.com|prod> <!here>" } },
        { type: "section", fields: [{ type: "mrkdwn", text: "~old~ &amp; new" }] },
        { type: "context", elements: [{ type: "mrkdwn", text: "by ci" }, { type: "image", image_url: "x", alt_text: "" }] },
        { type: "divider" },
        { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Rollback" } }] },
      ],
    }, h(), {})).toMatchObject({ title: "Deploy finished", body: "**v2.3.1** is live on [prod](https://app.example.com) @here\n\n~~old~~ & new\n\nby ci" });
    expect(applyTemplate("slack", { text: "plain <https://x.io>" }, h(), {}).body).toBe("plain https://x.io");
    expect(applyTemplate("slack", { text: ":rocket: shipped :unknown_one:" }, h(), {}).body).toBe("🚀 shipped :unknown_one:");
    expect(applyTemplate("slack", { attachments: [{ title: "[FIRING:2] Down", text: "", fallback: "[FIRING:2] Down | http://am", color: "danger" }] }, h(), {}))
      .toMatchObject({ title: "[FIRING:2] Down", body: "" });
  });

  it("maps Discord content/embeds and allows placeholder query overrides without picking target", () => {
    expect(applyTemplate("discord", {
      username: "Grafana", avatar_url: "https://grafana.com/a.png", content: "**Firing**\n\nPanel: <http://localhost/d/abcd>",
      embeds: [
        { title: "[FIRING:1]  (val1)", url: "http://localhost/alerting/list", color: 14037554, fields: [{ name: "Zone", value: "us-1", inline: true }], image: { url: "https://img.example.com/p.png" } },
        { title: "Second", description: "more" },
      ],
    }, h(), {})).toMatchObject({
      title: "[FIRING:1] (val1)", body: "**Firing**\n\nPanel: http://localhost/d/abcd\n\n**Zone**: us-1\n\n**Second**\n\nmore",
      url: "http://localhost/alerting/list", image: "https://img.example.com/p.png", icon: "https://grafana.com/a.png", level: "timeSensitive", group: "discord",
    });
    expect(applyTemplate("discord", { username: "bot", content: "hi" }, h(), {})).toMatchObject({ title: "bot", body: "hi" });
    expect(applyTemplate("custom", { job: { name: "backup", ok: false } }, h(), {
      template: "custom", toGroup: "ops", title: "{{job.name}}", body: "ok={{job.ok}}", level: "passive",
    })).toEqual({ title: "backup", body: "ok=false", level: "passive", group: "webhook" });
  });
});

describe("webhook routes", () => {
  it("POST /:deviceKey?template= maps GitHub form payload and ignores payload fields", async () => {
    const key = await subscribe("hook-1");
    const payload = { action: "opened", repository: { full_name: "o/r" }, sender: { login: "dana" }, issue: { number: 3, title: "Broken", html_url: "https://github.com/o/r/issues/3" } };
    const res = await callWorker(`/${key}?template=github&group=repo`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-GitHub-Event": "issues" },
      body: new URLSearchParams({ payload: JSON.stringify(payload) }),
    });
    expect(res.status).toBe(200);
    expect(await messages()).toEqual([{ title: "o/r", subtitle: "Issue #3 opened by dana", body: "Broken", url: "https://github.com/o/r/issues/3", group_name: "repo", level: "active", notif_id: "gh-o/r-3" }]);
  });

  it("POST /api/send?template= requires send scope and reads target from query", async () => {
    await subscribe("hook-2");
    const body = JSON.stringify(ALERTMANAGER);
    expect((await callWorker("/api/send?template=alertmanager", { method: "POST", headers: json, body })).status).toBe(401);
    const ambiguous = await callWorker("/api/send?template=alertmanager&device_keys=unknown", { method: "POST", headers: adminHeaders(), body });
    expect(ambiguous.status).toBe(400);
    const miss = await callWorker("/api/send?template=alertmanager&toGroup=nobody", { method: "POST", headers: authHeaders(), body });
    expect(miss.status).toBe(200);
    expect(((await miss.json()) as { sent: number }).sent).toBe(0);
    const all = await callWorker("/api/send?template=alertmanager", { method: "POST", headers: adminHeaders(), body });
    expect(((await all.json()) as { sent: number }).sent).toBe(1);
    expect((await messages()).at(-1)).toMatchObject({ title: "[FIRING:2] HighLatency", group_name: "alerts" });
  });

  it("reads Discord multipart payload_json and rejects bad templates/bodies/keys", async () => {
    const key = await subscribe("hook-4");
    const form = new FormData();
    form.set("payload_json", JSON.stringify({ username: "bot", content: "with a file" }));
    form.set("files[0]", new Blob(["x"]), "x.txt");
    expect((await callWorker(`/${key}?template=discord`, { method: "POST", body: form })).status).toBe(200);
    expect((await messages()).at(-1)).toMatchObject({ title: "bot", body: "with a file", group_name: "discord" });

    const key3 = await subscribe("hook-3");
    const unknown = await callWorker(`/${key3}?template=nope`, { method: "POST", headers: json, body: "{}" });
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { message: string }).message).toContain("github");
    expect((await callWorker(`/${key3}?template=custom`, { method: "POST", headers: json, body: "hi" })).status).toBe(400);
    expect((await callWorker(`/${key3}?template=custom`)).status).toBe(405);
    expect((await callWorker("/api/send?template=nope", { method: "POST", headers: authHeaders(), body: "{}" })).status).toBe(400);
    expect((await callWorker(`/${"x".repeat(22)}?template=custom`, { method: "POST", headers: json, body: "{}" })).status).toBe(404);
  });
});

function adminHeaders() {
  return authHeaders();
}
