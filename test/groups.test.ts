import { applyD1Migrations, env } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { putInGroups } from "./group-helpers";
import { PUSH_HOST, authHeaders, callWorker, jsonCall, resetTables, stubPushFetch, subscribeTestDevice } from "./worker-helpers";

const json = <T>(path: string, method = "GET", body?: unknown) =>
  jsonCall<T>(path, { method, headers: authHeaders(), body: body === undefined ? undefined : JSON.stringify(body) });
const subscribe = (name: string, extra: Record<string, unknown> = {}) => subscribeTestDevice(`${PUSH_HOST}/${name}`, extra);

interface Group { id: number; name: string; isDefault: boolean; deviceCount: number; }
const groups = async () => (await json<{ groups: Group[] }>("/api/groups")).body.groups;
const groupNamed = async (name: string) => { const g = (await groups()).find((x) => x.name === name); expect(g).toBeDefined(); return g!; };
const sendTo = async (toGroup: string) => (await json<{ total: number }>("/api/send", "POST", { body: "hi", toGroup })).body.total;
const deviceGroups = async (id: string) => {
  const d = (await json<{ devices: Array<{ id: string; group: string; groups: string[] }> }>("/api/devices")).body.devices.find((x) => x.id === id)!;
  return { group: d.group, groups: d.groups };
};

beforeAll(() => stubPushFetch());
afterAll(() => vi.unstubAllGlobals());
beforeEach(async () => {
  await resetTables(["devices", "messages", "push_logs", "scheduled", "api_tokens"]);
  await env.DB.prepare("UPDATE groups SET name = 'default' WHERE id = 1").run();
});

describe("0007_device_groups migration", () => {
  it("turns every group name and tag into a group, so toGroup reaches the same devices", async () => {
    const db = env.MIGRATION_DB;
    await applyD1Migrations(db, env.TEST_MIGRATIONS.filter((m) => m.name < "0007"));
    const devices: Array<[string, string, string]> = [["a", "vip", '["vip"]'], ["b", "default", '["default","beta"]'], ["c", "beta", '[" ops ","beta",""]'], ["d", "solo", "not json"]];
    for (const [id, group, tags] of devices) {
      await db.prepare("INSERT INTO devices (id, device_key, endpoint, p256dh, auth, group_name, tags, created_at, updated_at) VALUES (?, ?, ?, 'p', 'a', ?, ?, 0, 0)")
        .bind(id, `key-${id}`, `${PUSH_HOST}/${id}`, group, tags).run();
    }
    const oldMatch = (name: string) => devices.filter(([, g, tags]) => g === name || tags.includes(`"${name}"`)).map(([id]) => id).sort();
    await applyD1Migrations(db, env.TEST_MIGRATIONS);

    const groupRows = (await db.prepare("SELECT id, name FROM groups ORDER BY name").all<{ id: number; name: string }>()).results;
    expect(groupRows.map((g) => g.name)).toEqual(["beta", "default", "ops", "solo", "vip"]);
    expect(groupRows.find((g) => g.name === "default")?.id).toBe(1);
    const members = async (name: string) =>
      (await db.prepare("SELECT dg.device_id FROM device_groups dg JOIN groups g ON g.id = dg.group_id WHERE g.name = ? ORDER BY dg.device_id").bind(name).all<{ device_id: string }>()).results.map((r) => r.device_id);
    for (const name of ["vip", "beta", "default", "solo"]) expect(await members(name)).toEqual(oldMatch(name));
    expect(await members("ops")).toEqual(["c"]);
    const columns = (await db.prepare("PRAGMA table_info(devices)").all<{ name: string }>()).results.map((c) => c.name);
    expect(columns).not.toContain("group_name");
    expect(columns).not.toContain("tags");
  });
});

describe("registration & targeting", () => {
  it("joins default (ignoring client group/tags) and preserves existing groups on re-register", async () => {
    await json("/api/groups", "POST", { name: "vip" });
    const device = await subscribe("self-promoted", { group: "vip", tags: ["vip", "ops"] });
    expect(device.group).toBe("default");
    expect(await deviceGroups(device.id)).toEqual({ group: "default", groups: ["default"] });
    expect(await sendTo("vip")).toBe(0);
    expect((await groups()).map((g) => g.name)).toEqual(["default", "vip"]);

    await putInGroups(device.id, ["vip", "beta"]);
    const again = await subscribe("self-promoted", { group: "default", tags: [], deviceSecret: device.deviceSecret });
    expect(again.id).toBe(device.id);
    expect(again.group).toBe("beta");
    expect((await deviceGroups(device.id)).groups).toEqual(["beta", "vip"]);

    const anon = await subscribe("anon", { anonymous: true, group: "vip" });
    expect(anon.group).toBe("default");
  });

  it("targets devices across all their groups without LIKE wildcard bleed", async () => {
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
    expect((await json<{ total: number }>("/api/send", "POST", { body: "all" })).body.total).toBe(3);
    expect(await sendTo("v%")).toBe(0);
  });
});

describe("group management & PATCH /api/devices/:id", () => {
  it("lists, creates, renames, deletes, protects default, and enforces admin scope", async () => {
    expect((await callWorker("/api/groups")).status).toBe(401);
    expect((await callWorker("/api/groups", { method: "POST", body: JSON.stringify({ name: "x" }) })).status).toBe(401);

    const a = await subscribe("a");
    const b = await subscribe("b");
    await putInGroups(a.id, ["default", "vip"]);
    await putInGroups(b.id, ["default"]);
    await json("/api/groups", "POST", { name: "alpha" });
    expect((await groups()).map((g) => [g.name, g.deviceCount, g.isDefault])).toEqual([["default", 2, true], ["alpha", 0, false], ["vip", 1, false]]);

    const created = await json<{ group: Group }>("/api/groups", "POST", { name: "  beta  " });
    expect(created.status).toBe(200);
    expect(created.body.group).toMatchObject({ name: "beta", deviceCount: 0, isDefault: false });
    expect((await json("/api/groups", "POST", { name: "beta" })).status).toBe(409);
    expect((await json("/api/groups", "POST", { name: "   " })).status).toBe(400);
    expect((await json("/api/groups", "POST", { name: "x".repeat(65) })).status).toBe(400);

    const vip = await groupNamed("vip");
    expect((await json(`/api/groups/${vip.id}`, "PATCH", { name: "beta" })).status).toBe(409);
    const renamed = await json<{ group: Group }>(`/api/groups/${vip.id}`, "PATCH", { name: "gold" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.group).toMatchObject({ id: vip.id, name: "gold", deviceCount: 1 });
    expect(await sendTo("vip")).toBe(0);
    expect(await sendTo("gold")).toBe(1);
    expect((await deviceGroups(a.id)).groups).toEqual(["default", "gold"]);
    expect((await json("/api/groups/9999", "PATCH", { name: "x" })).status).toBe(404);

    expect((await json(`/api/groups/${vip.id}`, "DELETE")).status).toBe(200);
    expect((await deviceGroups(a.id)).groups).toEqual(["default"]);
    expect((await json(`/api/groups/${vip.id}`, "DELETE")).status).toBe(404);
    expect((await json("/api/groups/abc", "DELETE")).status).toBe(404);

    const def = await groupNamed("default");
    expect((await json(`/api/groups/${def.id}`, "DELETE")).status).toBe(400);
    expect((await json(`/api/groups/${def.id}`, "PATCH", { name: "everyone" })).status).toBe(200);
    expect((await subscribe("new")).group).toBe("everyone");
    expect(await sendTo("everyone")).toBe(3);
    expect((await json(`/api/groups/${def.id}`, "DELETE")).status).toBe(400);
  });

  it("PATCH /api/devices/:id sets groups by name and rejects unknown/tags", async () => {
    const device = await subscribe("d");
    await json("/api/groups", "POST", { name: "vip" });
    await json("/api/groups", "POST", { name: "beta" });

    const patched = await json<{ device: { group: string; groups: string[] } }>(`/api/devices/${device.id}`, "PATCH", { groups: ["vip", "beta", "vip"] });
    expect(patched.status).toBe(200);
    expect(patched.body.device).toMatchObject({ group: "beta", groups: ["beta", "vip"] });

    const unknown = await json<{ error: string }>(`/api/devices/${device.id}`, "PATCH", { groups: ["vip", "nope"] });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toContain("nope");
    expect((await deviceGroups(device.id)).groups).toEqual(["beta", "vip"]);

    expect((await json(`/api/devices/${device.id}`, "PATCH", { group: "vip" })).status).toBe(200);
    expect(await deviceGroups(device.id)).toEqual({ group: "vip", groups: ["vip"] });
    expect((await json(`/api/devices/${device.id}`, "PATCH", { group: "nope" })).status).toBe(400);
    expect((await json(`/api/devices/${device.id}`, "PATCH", { groups: [] })).status).toBe(200);
    expect(await deviceGroups(device.id)).toEqual({ group: "", groups: [] });
    expect((await json(`/api/devices/${device.id}`, "PATCH", { tags: ["x"] })).status).toBe(400);
    expect((await json(`/api/devices/${device.id}`, "PATCH", { groups: "vip" })).status).toBe(400);
  });
});
