import { applyD1Migrations, env, createExecutionContext } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../workers/app";
import type { Env } from "../workers/types";
import { FIXTURES, MASTER_KEY } from "./fixtures";
import { putInGroups, resetGroups } from "./group-helpers";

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

async function json<T>(path: string, method = "GET", body?: unknown, headers = adminHeaders()) {
  const res = await call(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as T };
}

function adminHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${MASTER_KEY}`, "Content-Type": "application/json" };
}

async function subscribe(name: string, extra: Record<string, unknown> = {}) {
  const { status, body } = await json<{ id: string; deviceKey: string; group: string; deviceSecret?: string }>(
    "/api/subscribe",
    "POST",
    { endpoint: `${PUSH_HOST}/${name}`, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth }, ...extra }
  );
  expect(status).toBe(200);
  return body;
}

interface Group {
  id: number;
  name: string;
  isDefault: boolean;
  deviceCount: number;
}

async function groups(): Promise<Group[]> {
  return (await json<{ groups: Group[] }>("/api/groups")).body.groups;
}

async function groupNamed(name: string): Promise<Group> {
  const group = (await groups()).find((g) => g.name === name);
  expect(group).toBeDefined();
  return group!;
}

async function sendTo(toGroup: string): Promise<number> {
  const { body } = await json<{ total: number }>("/api/send", "POST", { body: "hi", toGroup });
  return body.total;
}

async function deviceGroups(id: string): Promise<{ group: string; groups: string[] }> {
  const { body } = await json<{ devices: Array<{ id: string; group: string; groups: string[] }> }>("/api/devices");
  const device = body.devices.find((d) => d.id === id)!;
  return { group: device.group, groups: device.groups };
}

beforeAll(() => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return url.startsWith(PUSH_HOST) ? new Response(null, { status: 201 }) : realFetch(input as RequestInfo, init);
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  for (const table of ["devices", "messages", "push_logs", "scheduled", "api_tokens"]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
  await resetGroups();
  await env.DB.prepare("UPDATE groups SET name = 'default' WHERE id = 1").run();
});

describe("0007_device_groups migration", () => {
  it("turns every group name and tag into a group, so toGroup reaches the same devices", async () => {
    const db = env.MIGRATION_DB;
    const before = env.TEST_MIGRATIONS.filter((m) => m.name < "0007");
    await applyD1Migrations(db, before);

    const devices: Array<[string, string, string]> = [
      ["a", "vip", '["vip"]'],
      ["b", "default", '["default","beta"]'],
      ["c", "beta", '[" ops ","beta",""]'],
      ["d", "solo", "not json"],
    ];
    for (const [id, group, tags] of devices) {
      await db
        .prepare(
          `INSERT INTO devices (id, device_key, endpoint, p256dh, auth, group_name, tags, created_at, updated_at)
           VALUES (?, ?, ?, 'p', 'a', ?, ?, 0, 0)`
        )
        .bind(id, `key-${id}`, `${PUSH_HOST}/${id}`, group, tags)
        .run();
    }
    // What the old `toGroup` matched: group_name = ? OR the tag list contains it.
    const oldMatch = (name: string) =>
      devices
        .filter(([, group, tags]) => group === name || tags.includes(`"${name}"`))
        .map(([id]) => id)
        .sort();

    await applyD1Migrations(db, env.TEST_MIGRATIONS);

    const { results: groupRows } = await db
      .prepare("SELECT id, name FROM groups ORDER BY name")
      .all<{ id: number; name: string }>();
    expect(groupRows.map((g) => g.name)).toEqual(["beta", "default", "ops", "solo", "vip"]);
    expect(groupRows.find((g) => g.name === "default")?.id).toBe(1);

    const members = async (name: string) =>
      (
        await db
          .prepare(
            `SELECT dg.device_id FROM device_groups dg JOIN groups g ON g.id = dg.group_id
             WHERE g.name = ? ORDER BY dg.device_id`
          )
          .bind(name)
          .all<{ device_id: string }>()
      ).results.map((r) => r.device_id);

    for (const name of ["vip", "beta", "default", "solo"]) {
      expect(await members(name)).toEqual(oldMatch(name));
    }
    // Tags are trimmed, so " ops " became "ops" (the old LIKE match needed the exact string).
    expect(await members("ops")).toEqual(["c"]);

    const columns = (await db.prepare("PRAGMA table_info(devices)").all<{ name: string }>()).results.map(
      (c) => c.name
    );
    expect(columns).not.toContain("group_name");
    expect(columns).not.toContain("tags");
  });
});

describe("registration", () => {
  it("ignores a client-supplied group and tags and joins default", async () => {
    await json("/api/groups", "POST", { name: "vip" });
    const device = await subscribe("self-promoted", { group: "vip", tags: ["vip", "ops"] });
    expect(device.group).toBe("default");
    expect(await deviceGroups(device.id)).toEqual({ group: "default", groups: ["default"] });
    expect(await sendTo("vip")).toBe(0);
    expect((await groups()).map((g) => g.name)).toEqual(["default", "vip"]);
  });

  it("keeps an existing device's groups when it registers again", async () => {
    const device = await subscribe("phone");
    await putInGroups(device.id, ["vip", "beta"]);
    const again = await subscribe("phone", { group: "default", tags: [] });
    expect(again.id).toBe(device.id);
    expect(again.group).toBe("beta");
    expect((await deviceGroups(device.id)).groups).toEqual(["beta", "vip"]);
  });

  it("does not let an anonymous device pick its group either", async () => {
    await subscribe("first");
    await json("/api/groups", "POST", { name: "vip" });
    const res = await call("/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: `${PUSH_HOST}/anon`, keys: { p256dh: FIXTURES.p256dh, auth: FIXTURES.auth }, group: "vip" }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { group: string }).group).toBe("default");
  });
});

describe("targeting", () => {
  it("reaches a device through each of its groups", async () => {
    const both = await subscribe("both");
    const vipOnly = await subscribe("vip-only");
    const none = await subscribe("none");
    await putInGroups(both.id, ["vip", "beta"]);
    await putInGroups(vipOnly.id, ["vip"]);
    await putInGroups(none.id, []);

    expect(await sendTo("vip")).toBe(2);
    expect(await sendTo("beta")).toBe(1);
    expect(await sendTo("default")).toBe(0);
    expect(await sendTo("missing")).toBe(0);
    // No target still means every approved device, grouped or not.
    expect((await json<{ total: number }>("/api/send", "POST", { body: "all" })).body.total).toBe(3);
    // A group name with LIKE wildcards matches only itself.
    expect(await sendTo("v%")).toBe(0);
  });
});

describe("group management", () => {
  it("lists groups with device counts, default first, including empty groups", async () => {
    const a = await subscribe("a");
    const b = await subscribe("b");
    await putInGroups(a.id, ["default", "vip"]);
    await putInGroups(b.id, ["default"]);
    await json("/api/groups", "POST", { name: "alpha" });

    expect((await groups()).map((g) => [g.name, g.deviceCount, g.isDefault])).toEqual([
      ["default", 2, true],
      ["alpha", 0, false],
      ["vip", 1, false],
    ]);
  });

  it("creates groups with unique, trimmed names", async () => {
    const created = await json<{ group: Group }>("/api/groups", "POST", { name: "  vip  " });
    expect(created.status).toBe(200);
    expect(created.body.group).toMatchObject({ name: "vip", deviceCount: 0, isDefault: false });
    expect((await json("/api/groups", "POST", { name: "vip" })).status).toBe(409);
    expect((await json("/api/groups", "POST", { name: "   " })).status).toBe(400);
    expect((await json("/api/groups", "POST", { name: "x".repeat(65) })).status).toBe(400);
  });

  it("renames a group, and its devices follow it to the new name", async () => {
    const device = await subscribe("d");
    await putInGroups(device.id, ["vip", "beta"]);
    const vip = await groupNamed("vip");

    expect((await json(`/api/groups/${vip.id}`, "PATCH", { name: "beta" })).status).toBe(409);
    const renamed = await json<{ group: Group }>(`/api/groups/${vip.id}`, "PATCH", { name: "gold" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.group).toMatchObject({ id: vip.id, name: "gold", deviceCount: 1 });

    expect(await sendTo("vip")).toBe(0);
    expect(await sendTo("gold")).toBe(1);
    expect((await deviceGroups(device.id)).groups).toEqual(["beta", "gold"]);
    expect((await json(`/api/groups/9999`, "PATCH", { name: "x" })).status).toBe(404);
  });

  it("deletes a group's memberships but never its devices", async () => {
    const device = await subscribe("d");
    await putInGroups(device.id, ["vip", "default"]);
    const vip = await groupNamed("vip");

    expect((await json(`/api/groups/${vip.id}`, "DELETE")).status).toBe(200);
    expect((await groups()).map((g) => g.name)).toEqual(["default"]);
    expect(await deviceGroups(device.id)).toEqual({ group: "default", groups: ["default"] });
    expect((await json(`/api/groups/${vip.id}`, "DELETE")).status).toBe(404);
    expect((await json(`/api/groups/abc`, "DELETE")).status).toBe(404);
  });

  it("protects default: it can be renamed but not deleted, and new devices still join it", async () => {
    const def = await groupNamed("default");
    expect(def.isDefault).toBe(true);
    expect((await json(`/api/groups/${def.id}`, "DELETE")).status).toBe(400);

    expect((await json(`/api/groups/${def.id}`, "PATCH", { name: "everyone" })).status).toBe(200);
    const device = await subscribe("new");
    expect(device.group).toBe("everyone");
    expect(await sendTo("everyone")).toBe(1);
    expect((await json(`/api/groups/${def.id}`, "DELETE")).status).toBe(400);
  });

  it("needs the admin scope", async () => {
    expect((await call("/api/groups")).status).toBe(401);
    expect((await call("/api/groups", { method: "POST", body: JSON.stringify({ name: "x" }) })).status).toBe(401);
  });
});

describe("PATCH /api/devices/:id", () => {
  it("sets groups by name, existing groups only", async () => {
    const device = await subscribe("d");
    await json("/api/groups", "POST", { name: "vip" });
    await json("/api/groups", "POST", { name: "beta" });

    const patched = await json<{ device: { group: string; groups: string[] } }>(
      `/api/devices/${device.id}`,
      "PATCH",
      { groups: ["vip", "beta", "vip"] }
    );
    expect(patched.status).toBe(200);
    expect(patched.body.device).toMatchObject({ group: "beta", groups: ["beta", "vip"] });

    const unknown = await json<{ error: string }>(`/api/devices/${device.id}`, "PATCH", { groups: ["vip", "nope"] });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toContain("nope");
    expect((await deviceGroups(device.id)).groups).toEqual(["beta", "vip"]);

    // The older single `group` still works, for existing groups.
    expect((await json(`/api/devices/${device.id}`, "PATCH", { group: "vip" })).status).toBe(200);
    expect(await deviceGroups(device.id)).toEqual({ group: "vip", groups: ["vip"] });
    expect((await json(`/api/devices/${device.id}`, "PATCH", { group: "nope" })).status).toBe(400);

    expect((await json(`/api/devices/${device.id}`, "PATCH", { groups: [] })).status).toBe(200);
    expect(await deviceGroups(device.id)).toEqual({ group: "", groups: [] });

    expect((await json(`/api/devices/${device.id}`, "PATCH", { tags: ["x"] })).status).toBe(400);
    expect((await json(`/api/devices/${device.id}`, "PATCH", { groups: "vip" })).status).toBe(400);
  });
});
