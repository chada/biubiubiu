import { env, createExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../workers/app";
import { DEVICE_DISABLED, DEVICE_PENDING } from "../workers/store";
import type { Env } from "../workers/types";
import { FIXTURES, MASTER_KEY } from "./fixtures";
import { putInGroups, resetGroups } from "./group-helpers";
import { bootstrap, member, post, resetAccounts, userId } from "./account-helpers";

const ORIGIN = "https://pwa.test";

function call(path: string, init: RequestInit = {}): Promise<Response> {
  const request = new Request(`${ORIGIN}${path}`, init);
  return worker.fetch(
    request as unknown as Parameters<typeof worker.fetch>[0],
    env as unknown as Env,
    createExecutionContext()
  );
}

const adminHeaders = { Authorization: `Bearer ${MASTER_KEY}`, "Content-Type": "application/json" };

async function bulk(body: unknown, headers: Record<string, string> = adminHeaders) {
  const res = await call("/api/devices/bulk", { method: "POST", headers, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as { changed: number; missing: string[]; error?: string } };
}

/** Inserts a device directly, so tests control its approval state. */
async function device(id: string, disabled = 0): Promise<string> {
  await env.DB.prepare(
    `INSERT INTO devices (id, device_key, endpoint, p256dh, auth, disabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0)`
  )
    .bind(id, `key-${id}`, `https://push.example.com/${id}`, FIXTURES.p256dh, FIXTURES.auth, disabled)
    .run();
  await putInGroups(id, ["default"]);
  return id;
}

async function row(id: string) {
  return env.DB.prepare("SELECT disabled, owner_id, updated_at FROM devices WHERE id = ?")
    .bind(id)
    .first<{ disabled: number; owner_id: string | null; updated_at: number }>();
}

async function groupsOf(id: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    "SELECT g.name FROM device_groups dg JOIN groups g ON g.id = dg.group_id WHERE dg.device_id = ? ORDER BY g.name"
  )
    .bind(id)
    .all<{ name: string }>();
  return results.map((r) => r.name);
}

beforeEach(async () => {
  for (const table of ["devices", "messages", "push_logs", "api_tokens"]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
  await resetGroups();
});

describe("POST /api/devices/bulk", () => {
  it("approves and disables the selected devices only", async () => {
    await device("a", DEVICE_PENDING);
    await device("b", DEVICE_PENDING);
    await device("c", DEVICE_PENDING);

    const approved = await bulk({ ids: ["a", "b"], action: "approve" });
    expect(approved).toMatchObject({ status: 200, body: { changed: 2, missing: [] } });
    expect((await row("a"))?.disabled).toBe(0);
    expect((await row("b"))?.disabled).toBe(0);
    expect((await row("c"))?.disabled).toBe(DEVICE_PENDING);
    expect((await row("a"))?.updated_at).toBeGreaterThan(0);

    await bulk({ ids: ["b"], action: "disable" });
    expect((await row("b"))?.disabled).toBe(DEVICE_DISABLED);
  });

  it("tells devices waiting for approval apart from ones an admin disabled", async () => {
    await device("waiting", DEVICE_PENDING);
    await device("blocked");
    await bulk({ ids: ["blocked"], action: "disable" });

    const res = await call("/api/devices", { headers: adminHeaders });
    const { devices } = (await res.json()) as { devices: Array<{ id: string; disabled: boolean; pending: boolean }> };
    expect(devices.find((d) => d.id === "waiting")).toMatchObject({ disabled: true, pending: true });
    expect(devices.find((d) => d.id === "blocked")).toMatchObject({ disabled: true, pending: false });

    // Both still count as disabled on the overview.
    const stats = (await (await call("/api/admin/stats", { headers: adminHeaders })).json()) as {
      devices: { total: number; disabled: number };
    };
    expect(stats.devices).toEqual({ total: 2, disabled: 2 });
  });

  it("deletes devices and reports ids that matched nothing", async () => {
    await device("a");
    await device("b");
    const res = await bulk({ ids: ["a", "gone", "a"], action: "delete" });
    expect(res).toMatchObject({ status: 200, body: { changed: 1, missing: ["gone"] } });
    expect(await row("a")).toBeNull();
    expect(await row("b")).not.toBeNull();
  });

  it("adds devices to a group, keeping the groups they are already in", async () => {
    await device("a");
    await device("b");
    await putInGroups("b", ["default", "ops"]);

    const res = await bulk({ ids: ["a", "b", "gone"], action: "addToGroup", group: "ops" });
    expect(res).toMatchObject({ status: 200, body: { changed: 2, missing: ["gone"] } });
    expect(await groupsOf("a")).toEqual(["default", "ops"]);
    expect(await groupsOf("b")).toEqual(["default", "ops"]);
    const orphans = await env.DB.prepare("SELECT COUNT(*) AS n FROM device_groups WHERE device_id = 'gone'").first<{ n: number }>();
    expect(orphans?.n).toBe(0);

    expect((await bulk({ ids: ["a"], action: "addToGroup", group: "nope" })).status).toBe(400);
  });

  it("validates the request", async () => {
    await device("a");
    expect((await bulk({ ids: ["a"], action: "explode" })).status).toBe(400);
    expect((await bulk({ ids: [], action: "approve" })).status).toBe(400);
    expect((await bulk({ ids: [1], action: "approve" })).status).toBe(400);
    expect((await bulk({ ids: Array.from({ length: 501 }, (_, i) => `d${i}`), action: "approve" })).status).toBe(400);
    // Reassigning owners needs accounts mode.
    expect((await bulk({ ids: ["a"], action: "setOwner", ownerId: null })).status).toBe(400);
  });

  it("needs the admin scope", async () => {
    await device("a", DEVICE_PENDING);
    const unauthenticated = await bulk({ ids: ["a"], action: "approve" }, { "Content-Type": "application/json" });
    expect(unauthenticated.status).toBe(401);
    expect((await row("a"))?.disabled).toBe(DEVICE_PENDING);
  });
});

describe("POST /api/devices/bulk in accounts mode", () => {
  beforeEach(resetAccounts);

  it("rejects reassigning devices to a user or to nobody", async () => {
    const admin = await bootstrap();
    await member(admin, "bob@example.com");
    const bob = await userId("bob@example.com");
    await device("a");
    await device("b");

    const assign = await post("/api/devices/bulk", { ids: ["a", "b"], action: "setOwner", ownerId: bob }, admin);
    expect(assign.status).toBe(400);
    expect((await row("a"))?.owner_id).toBeNull();
    expect((await row("b"))?.owner_id).toBeNull();

    await post("/api/devices/bulk", { ids: ["a"], action: "setOwner", ownerId: null }, admin);
    expect((await row("a"))?.owner_id).toBeNull();

    const unknown = await post("/api/devices/bulk", { ids: ["a"], action: "setOwner", ownerId: "nobody" }, admin);
    expect(unknown.status).toBe(400);
  });
});
