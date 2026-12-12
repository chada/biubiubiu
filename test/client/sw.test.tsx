import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

const source = readFileSync("public/sw.js", "utf8");

async function rotate(permission: NotificationPermission, status = 200) {
  const fetch = vi.fn(async (_path: string, _init: RequestInit) =>
    new Response(JSON.stringify({ subscriptionHash: "previous" }), { status }));
  const subscribe = vi.fn();
  const handlers: Record<string, (event: unknown) => void> = {};
  const context = {
    fetch, Notification: { permission },
    self: {
      registration: { pushManager: { getSubscription: async () => null, subscribe } },
      addEventListener(type: string, handler: (event: unknown) => void) { handlers[type] = handler; },
    },
  };
  runInNewContext(source, context);
  Object.assign(context, { idbGet: async () => ({ deviceSecret: "test" }) });
  const subscription = { endpoint: "https://push.test/new", keys: { auth: "a", p256dh: "p" } };
  const waitUntil = vi.fn((_promise: Promise<void>) => {});
  handlers.pushsubscriptionchange({ newSubscription: { toJSON: () => subscription }, waitUntil });
  await waitUntil.mock.calls[0][0];
  expect(subscribe).not.toHaveBeenCalled();
  return { fetch, subscription };
}

it("uses the browser's replacement subscription without requesting a new one", async () => {
  const { fetch, subscription } = await rotate("granted");
  expect(fetch.mock.calls.map(([path]) => path)).toEqual(["/api/me", "/api/me/subscription"]);
  const init = fetch.mock.calls[1][1];
  expect(init).toMatchObject({ method: "PUT", headers: { Authorization: "Device test" } });
  expect(JSON.parse(String(init.body))).toEqual({ ...subscription, previousHash: "previous" });
});

it("does not renew revoked permission or recreate a removed device", async () => {
  expect((await rotate("denied")).fetch).not.toHaveBeenCalled();
  expect((await rotate("granted", 401)).fetch).toHaveBeenCalledTimes(1);
});
