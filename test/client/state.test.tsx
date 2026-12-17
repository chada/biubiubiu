import { createHash } from "node:crypto";
import { subscriptionHash } from "../../app/lib/subscription";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startAuthentication } from "@simplewebauthn/browser";
import Layout from "../../app/routes/client/layout";
import Inbox from "../../app/routes/client/inbox";
import Message from "../../app/routes/client/message";
import MeAccount from "../../app/routes/client/me-account";
import Me from "../../app/routes/client/me";
import AdminDevices from "../../app/routes/admin/devices";
import Reset from "../../app/routes/reset";
import MeMuted from "../../app/routes/client/me-muted";
import { ToastProvider } from "../../app/components/ui/toast";
import { useClient, type ClientContext } from "../../app/lib/client";
import { getDeviceSecret, setDeviceSecret } from "../../app/lib/api";
import * as idb from "../../app/lib/idb";
import { lastPushEvent } from "../../app/lib/push-diagnostics";
import { closeNotification, ensureRegistration, getExistingSubscription, getPermissionState } from "../../app/lib/push";
import type { ApiMe, ApiMessage, ApiMessageList } from "../../app/lib/types";
import * as messageCrypto from "../../app/lib/crypto";

vi.mock("../../app/lib/push", async (actual) => ({
  ...await actual<typeof import("../../app/lib/push")>(),
  ensureRegistration: vi.fn(), getExistingSubscription: vi.fn(),
  getUserId: () => "browser", isPushSupported: () => true,
  subscribeToPush: vi.fn(async () => {}), syncAppBadge: vi.fn(), closeNotification: vi.fn(),
  getPermissionState: vi.fn(() => "granted"), isIos: () => false, isAndroid: () => false, isStandalone: () => true,
}));
vi.mock("../../app/components/client-corner", () => ({ ClientCorner: () => null }));
vi.mock("@simplewebauthn/browser", () => ({
  startAuthentication: vi.fn(), browserSupportsWebAuthn: () => true,
}));

interface Pending { path: string; method: string; init: RequestInit; resolve: (value: Response) => void; reject: (err: Error) => void }
let root: Root;
let host: HTMLDivElement;
let router: ReturnType<typeof createMemoryRouter>;
let client: ClientContext;
let device: ApiMe;
let list: ApiMessageList;
let open: ApiMessageList;
let detail: ApiMessage;
let hold: (path: string, method: string) => boolean;
let pending: Pending[];
let sw: EventTarget;
let serial = 0;

function Probe() { client = useClient(); return <output>{client.status}:{client.unread}</output>; }
function message(id: string, extra: Partial<ApiMessage> = {}): ApiMessage {
  return { id, notif_id: null, title: id, subtitle: "", body: "body", body_type: "text", url: null, group_name: "A",
    icon: null, image: null, level: "active", badge: null, copy_text: null, encrypted: 0, ciphertext: null,
    iv: null, created_at: Date.now(), read: 1, choices: null, ...extra };
}
function page(id: string, unread = 5, cursor: string | null = "next"): ApiMessageList {
  return { messages: [message(id)], unread, groups: ["A", "B"], nextCursor: cursor };
}
function json(data: unknown, status = 200) { return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } }); }
function take(fragment: string, method = "GET") {
  const index = pending.findIndex((p) => (fragment === "/api/me" ? p.path === fragment : p.path.includes(fragment)) && p.method === method);
  expect(index, `${method} ${fragment}: ${pending.map((p) => p.path)}`).toBeGreaterThanOrEqual(0);
  return pending.splice(index, 1)[0];
}
async function reply(req: Pending, data: unknown, status = 200) { await act(async () => req.resolve(json(data, status))); }
function button(label: string, within: HTMLElement = host) {
  const found = [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
  expect(found, `button ${label}`).toBeDefined();
  return found!;
}
async function click(label: string, within: HTMLElement = host) { await act(async () => button(label, within).click()); }
async function mount(path = "/") {
  router = createMemoryRouter([{ element: <Layout />, children: [
    { path: "/", element: <><Probe /><Inbox /></> },
    { path: "/messages/:id", element: <><Probe /><Message /></> },
    { path: "/me/account", element: <><Probe /><MeAccount /></> },
    { path: "/me", element: <><Probe /><Me /></> },
    { path: "/me/muted", element: <><Probe /><MeMuted /></> },
  ] }], { initialEntries: [path] });
  await act(async () => root.render(<ToastProvider><RouterProvider router={router} /></ToastProvider>));
}
async function push() { await act(async () => sw.dispatchEvent(new MessageEvent("message", { data: { type: "pushed" } }))); }
async function swipe(id: string) {
  const row = host.querySelector(`a[href="/messages/${id}"]`)!.closest("li")!;
  const target = row.querySelector(".touch-pan-y")!;
  await act(async () => target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 200, clientY: 10 })));
  await act(async () => target.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 20, clientY: 10 })));
  await act(async () => target.dispatchEvent(new MouseEvent("pointerup", { bubbles: true })));
  expect(row.querySelector('[aria-hidden="false"]')).not.toBeNull();
  return row;
}
async function tick(ms: number) { await act(async () => vi.advanceTimersByTimeAsync(ms)); }
async function typeReply(value: string) {
  const input = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function pullRefresh() {
  for (const [type, y] of [["touchstart", 0], ["touchmove", 180], ["touchend", 180]] as const) {
    await act(async () => {
      const event = new Event(type);
      Object.defineProperty(event, "touches", { value: [{ clientY: y }] });
      window.dispatchEvent(event);
    });
  }
}

beforeEach(() => {
  serial++;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  HTMLElement.prototype.setPointerCapture = () => {};
  window.scrollTo = vi.fn();
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.mocked(getPermissionState).mockReturnValue("granted");
  setDeviceSecret("valid-secret");
  vi.mocked(ensureRegistration).mockReset().mockResolvedValue({ deviceKey: "key", pending: false });
  vi.mocked(getExistingSubscription).mockReset().mockResolvedValue({} as PushSubscription);
  vi.mocked(closeNotification).mockClear();
  vi.mocked(startAuthentication).mockReset().mockResolvedValue({ id: "assertion" } as never);
  device = { claimVersion: 0, id: "device", name: "phone", deviceKey: "key", group: "A", groups: ["A", "B"], mutedGroups: [], pending: false, platform: "test", createdAt: 1, lastSeenAt: null };
  list = page("initial"); open = { ...list, messages: [], nextCursor: null }; detail = message("detail");
  pending = []; hold = () => false; sw = new EventTarget();
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: sw });
  vi.stubGlobal("fetch", vi.fn((path: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    if (hold(path, method)) return new Promise<Response>((resolve, reject) => pending.push({ path, method, init, resolve, reject }));
    if (path === "/api/me") return Promise.resolve(json({ device }));
    if (path === "/api/account/devices") return Promise.resolve(json({ devices: [] }));
    if (path === "/api/account/tokens") return Promise.resolve(json({ tokens: [] }));
    if (method === "POST" && path.endsWith("/answer/challenge")) return Promise.resolve(json({ options: { challenge: "test", rpId: "pwa.test" } }));
    if (method === "POST" && path.endsWith("/answer")) return Promise.resolve(json({ question: { answer: "yes", answeredAt: 1, answeredBy: "phone", verified: true }, unread: 0 }));
    if ((method === "POST" && (path.endsWith("/read-all") || path.endsWith("/read") || path.endsWith("/unread"))) || method === "DELETE") return Promise.resolve(json({ unread: path.endsWith("/unread") ? 6 : 0 }));
    if (path === "/api/me/summary") return Promise.resolve(json({ unread: list.unread, groups: list.groups }));
    if (path.startsWith("/api/me/messages?")) return Promise.resolve(json(path.includes("open=1") ? open : list));
    if (path.startsWith("/api/me/messages/")) return Promise.resolve(json({ message: detail }));
    throw new Error(`Unexpected request ${method} ${path}`);
  }));
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); router?.dispose(); host.remove();
  vi.restoreAllMocks();
  vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals();
});

describe("new-main inbox and shared unread ordering", () => {
  it("does not append an old page after A -> B including open questions", async () => {
    await mount();
    hold = (p) => p.includes("cursor=") || p.includes("group=B");
    await click("Load more"); const old = take("cursor=");
    await click("B"); const b = take("group=B"); const questions = take("open=1");
    await reply(old, page("old-page"));
    expect(host.textContent).not.toContain("old-page");
    await reply(b, page("B-current", 2)); await reply(questions, { ...open, messages: [message("B-question", { choices: '["yes","no"]' })] });
    expect(host.textContent).toContain("B-current"); expect(host.textContent).toContain("B-question");
  });
  it("does not restore an old layout unread after read-all", async () => {
    await mount(); hold = (p) => p === "/api/me/summary";
    await act(async () => { void client.refreshDevice(); }); const old = take("/summary");
    hold = () => false; list = page("initial", 0); await click("Mark all read");
    await reply(old, page("old", 8)); expect(client.unread).toBe(0);
  });
  it("isolates openQuestions after access becomes locked", async () => {
    await mount(); hold = (p) => p.includes("limit=50"); await push();
    const old = take("limit=50"); const oldOpen = take("open=1");
    device = { ...device, account: { signedIn: false, owner: "other" } };
    await act(async () => client.refreshDevice());
    await reply(old, page("private-old", 99)); await reply(oldOpen, { ...open, messages: [message("private-question", { allow_text: 1 })] });
    expect(client.status).toBe("locked"); expect(client.unread).toBe(0);
    expect(host.textContent).not.toContain("private-question");
  });
  it("does not let pushed reads undo a mark-unread mutation", async () => {
    await mount(); hold = (p) => p.includes("limit=50"); await push();
    const old = take("limit=50"); const oldOpen = take("open=1");
    const row = await swipe("initial"); hold = () => false; list = page("initial", 6); list.messages[0].read = 0;
    await click("Unread", row); await reply(old, page("stale", 0)); await reply(oldOpen, open);
    expect(client.unread).toBe(6); expect(host.textContent).not.toContain("stale");
  });
});

describe("new-main authentication and registration", () => {
  it.each([[401, "sign_in_required"], [403, "claim_required"]] as const)("distinguishes %s %s from device deletion", async (code, reason) => {
    device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" };
    hold = (p) => p.includes("/messages?"); await mount();
    const reads = pending.splice(0);
    device = { ...device, account: { signedIn: code === 403, owner: "other", email: "bob@example.com" } };
    for (const req of reads) await reply(req, { error: "account changed", reason }, code);
    expect(client.status).toBe("locked"); expect(getDeviceSecret()).toBe("valid-secret");
    if (code === 403) { expect(host.textContent).toContain("bob@example.com"); expect(host.textContent).not.toContain("alice@example.com"); }
  });
  it("uses the real registration helper and retries missing credentials", async () => {
    localStorage.removeItem("biubiubiu-device-secret");
    const real = await vi.importActual<typeof import("../../app/lib/push")>("../../app/lib/push");
    Object.defineProperty(sw, "ready", { value: Promise.resolve({ pushManager: { getSubscription: async () => ({ toJSON: () => ({ endpoint: "https://push.test/one", keys: { p256dh: "p", auth: "a" } }) }) } }) });
    vi.mocked(getExistingSubscription).mockImplementation(real.getExistingSubscription);
    vi.mocked(ensureRegistration).mockImplementation(real.ensureRegistration);
    const previous = vi.mocked(fetch).getMockImplementation()!; let attempts = 0;
    vi.mocked(fetch).mockImplementation((p, init) => p === "/api/subscribe" ? (++attempts === 1 ? Promise.reject(new Error("registration offline")) : Promise.resolve(json({ deviceKey: "key", deviceSecret: "new-secret", pending: false }))) : previous(p, init));
    await mount(); expect(client.status).toBe("error"); await click("Try again");
    expect(attempts).toBe(2); expect(client.status).toBe("ready");
  });
  it.each([["Sign out", "/api/auth/sign-out"], ["Sign out everywhere", "/api/auth/revoke-sessions"]])("recovers after failed %s on real account settings", async (label, endpoint) => {
    device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" };
    await mount("/me/account"); hold = (p) => p === endpoint; await click(label);
    await reply(take(endpoint, "POST"), { error: "logout failed" }, 500);
    await act(async () => router.navigate("/"));
    expect(host.textContent).toContain("initial"); expect(button("Mark all read").disabled).toBe(false);
  });
});

describe("new-main detail, passkeys and deferred deletion", () => {
  it("keeps the new route when an old detail returns", async () => {
    hold = (p) => p === "/api/me/messages/first" || p === "/api/me/messages/second";
    await mount("/messages/first"); const first = take("/messages/first");
    await act(async () => router.navigate("/messages/second"));
    await reply(take("/messages/second"), { message: message("second") });
    await reply(first, { message: message("first") }); expect(host.textContent).not.toContain("first");
  });
  it("does not submit an old passkey answer after a route change", async () => {
    detail = message("risky", { choices: '["yes","no"]', passkey_choices: '["yes"]' });
    let resolve!: (value: never) => void;
    vi.mocked(startAuthentication).mockImplementation(() => new Promise((r) => { resolve = r; }));
    await mount("/messages/risky"); await click("yes");
    detail = message("new-route"); await act(async () => router.navigate("/messages/new-route"));
    await act(async () => resolve({ id: "late" } as never));
    expect(vi.mocked(fetch).mock.calls.some(([p]) => p === "/api/me/messages/risky/answer")).toBe(false);
    expect(closeNotification).not.toHaveBeenCalled();
  });
  it("preserves detail -> inbox -> Undo without sending a DELETE", async () => {
    vi.useFakeTimers(); const id = `undo-${serial}`; detail = message(id); list = page(id);
    await mount(`/messages/${id}`); await click("Delete");
    expect(router.state.location.pathname).toBe("/"); expect(button("Undo")).toBeDefined();
    await click("Undo"); await tick(5001);
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    expect(host.textContent).toContain(id);
  });
  it("does not send a queued deletion under another device secret", async () => {
    vi.useFakeTimers(); const id = `queued-${serial}`; detail = message(id); list = page(id);
    await mount(`/messages/${id}`); await click("Delete");
    setDeviceSecret("replacement"); device = { ...device, id: "replacement" }; list = page("new-device");
    await act(async () => client.refreshDevice()); await tick(5001);
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    expect(closeNotification).not.toHaveBeenCalled();
  });
});


describe("R1 verified claim identity", () => {
  async function deniedClaim() {
    device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" };
    await mount();
    hold = (path) => path.includes("limit=50") || path === "/api/me";
    await push();
    await reply(take("limit=50"), { error: "Claim required", reason: "claim_required" }, 403);
    return take("/api/me");
  }

  function noTransferFromAlice() {
    expect(host.textContent).not.toContain("alice@example.com");
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Use with my account")).toBe(false);
  }

  it("waits for B's verified identity before displaying and confirming a transfer to B", async () => {
    const check = await deniedClaim();
    noTransferFromAlice();
    device = { ...device, account: { signedIn: true, owner: "other", email: "bob@example.com", userId: "id-bob" } };
    await reply(check, { device });
    expect(host.textContent).toContain("bob@example.com");
    expect(host.textContent).not.toContain("alice@example.com");
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    await click("Use with my account");
    expect(confirm).not.toHaveBeenCalled();
    await reply(take("/api/me"), { device });
    expect(confirm).toHaveBeenCalledExactlyOnceWith("Remove the old registration and register for bob@example.com?");
  });

  it("cannot confirm a cached identity after verification fails; retry checks the current account", async () => {
    const check = await deniedClaim();
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    await act(async () => check.reject(new Error("identity check offline")));
    noTransferFromAlice();
    expect(client.status).toBe("locked");
    expect(host.textContent).toContain("identity check offline");
    expect(confirm).not.toHaveBeenCalled();
    expect(vi.mocked(fetch).mock.calls.some(([path]) => path === "/api/account/devices/claim")).toBe(false);
    device = { ...device, account: { signedIn: true, owner: "other", email: "bob@example.com", userId: "id-bob" } };
    hold = () => false;
    await click("Try again");
    expect(host.textContent).toContain("bob@example.com");
    expect(button("Use with my account").disabled).toBe(false);
  });

  it("does not invent a transfer when the fresh check reports ownership already restored", async () => {
    const check = await deniedClaim();
    await reply(check, { device });
    expect(client.status).toBe("locked");
    noTransferFromAlice();
    hold = () => false;
    await click("Try again");
    expect(client.status).toBe("ready");
  });

  it("disables an already displayed transfer while a new identity check is pending", async () => {
    device.account = { signedIn: true, owner: "other", email: "alice@example.com", userId: "id-alice" };
    await mount();
    expect(button("Use with my account").disabled).toBe(false);
    hold = (path) => path === "/api/me";
    await act(async () => { void client.refreshDevice(); });
    noTransferFromAlice();
    device.account = { signedIn: true, owner: "other", email: "bob@example.com", userId: "id-bob" };
    await reply(take("/api/me"), { device });
    expect(host.textContent).toContain("bob@example.com");
  });

  it("keeps a failed claim retryable after invalidating and rechecking access", async () => {
    device.account = { signedIn: true, owner: "other", email: "bob@example.com", userId: "id-bob" };
    await mount();
    hold = (path) => path === "/api/account/devices/claim";
    await click("Use with my account");
    await reply(take("/api/account/devices/claim", "POST"), { error: "claim failed" }, 500);
    expect(host.textContent).toContain("claim failed");
    expect(button("Use with my account").disabled).toBe(false);
    expect(client.requests.verified).toBe(true);
  });

  it("rechecks at the click and requires another click if the session changed while the prompt was open", async () => {
    device.account = { signedIn: true, owner: "other", email: "alice@example.com", userId: "id-alice" };
    await mount();
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    device = { ...device, account: { signedIn: true, owner: "other", email: "bob@example.com", userId: "id-bob" } };
    await click("Use with my account");
    expect(confirm).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("alice@example.com");
    expect(host.textContent).toContain("bob@example.com");
    await click("Use with my account");
    expect(confirm).toHaveBeenCalledExactlyOnceWith("Remove the old registration and register for bob@example.com?");
  });

  it("blocks confirmation when the click-time identity check fails", async () => {
    device.account = { signedIn: true, owner: "other", email: "alice@example.com", userId: "id-alice" };
    await mount();
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    hold = (path) => path === "/api/me";
    await click("Use with my account");
    noTransferFromAlice();
    await act(async () => take("/api/me").reject(new Error("preflight offline")));
    noTransferFromAlice();
    expect(host.textContent).toContain("preflight offline");
    expect(confirm).not.toHaveBeenCalled();
    expect(vi.mocked(fetch).mock.calls.some(([path]) => path === "/api/account/devices/claim")).toBe(false);
  });

  it("does not transfer if another tab switches accounts while the confirmation is open", async () => {
    device.account = { signedIn: true, owner: "other", email: "alice@example.com", userId: "id-alice" };
    await mount();
    const confirm = vi.fn(() => {
      device = { ...device, account: { signedIn: true, owner: "other", email: "bob@example.com", userId: "id-bob" } };
      return true;
    });
    vi.stubGlobal("confirm", confirm);
    await click("Use with my account");
    expect(confirm).toHaveBeenCalledExactlyOnceWith("Remove the old registration and register for alice@example.com?");
    expect(vi.mocked(fetch).mock.calls.some(([path]) => path === "/api/account/devices/claim")).toBe(false);
    expect(host.textContent).not.toContain("alice@example.com");
    expect(host.textContent).toContain("bob@example.com");
  });
});

describe("R3 actual registration contract", () => {
  it("discards old browser credentials, encryption key and notifications before registering again", async () => {
    const real = await vi.importActual<typeof import("../../app/lib/push")>("../../app/lib/push");
    const oldLabel = real.getUserId();
    const close = vi.fn(), unsubscribe = vi.fn(async () => true);
    const erased = vi.spyOn(idb, "idbDelete").mockResolvedValue();
    const mirror = vi.spyOn(idb, "idbSet").mockResolvedValue();
    const endpoint = "https://push.test/new";
    const pushManager = {
      getSubscription: async () => ({ endpoint: "https://push.test/old", unsubscribe }),
      subscribe: async () => ({ endpoint, toJSON: () => ({ endpoint }) }),
    };
    Object.defineProperty(sw, "ready", { value: Promise.resolve({ pushManager, getNotifications: async () => [{ close }] }) });
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (url === "/api/vapid-key") return json({ publicKey: "AQID" });
      expect(url).toBe("/api/subscribe");
      expect(unsubscribe).toHaveBeenCalledOnce();
      expect(close).toHaveBeenCalledOnce();
      expect(erased).toHaveBeenCalledWith("encryption-key");
      expect(mirror).toHaveBeenCalledWith("registration", {});
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({ expectedAccountId: "new-account", endpoint });
      expect(body.userId).not.toBe(oldLabel);
      expect(body.deviceSecret).toBeUndefined();
      return json({ deviceSecret: "new-secret", deviceKey: "new-key" });
    });
    await real.replaceRegistration("new-account", "valid-secret");
    expect(getDeviceSecret()).toBe("new-secret");
    expect(real.getDeviceKey()).toBe("new-key");
  });

  it("offers sign-in when a reinstallation has only the install cookie", async () => {
    setDeviceSecret("");
    await useRealRegistration();
    vi.mocked(fetch).mockResolvedValue(json({ reason: "claim_required", error: "Sign in" }, 403));
    await mount();
    expect(client.status).toBe("locked");
    expect(host.querySelector("input[type=password]")).not.toBeNull();
  });

  async function useRealRegistration(hasSubscription = true) {
    const real = await vi.importActual<typeof import("../../app/lib/push")>("../../app/lib/push");
    const subscription = hasSubscription ? {
      toJSON: () => ({ endpoint: "https://push.test/one", keys: { p256dh: "key", auth: "auth" } }),
    } : null;
    const getSubscription = vi.fn(async () => subscription);
    Object.defineProperty(sw, "ready", { value: Promise.resolve({ pushManager: { getSubscription } }) });
    vi.mocked(getExistingSubscription).mockImplementation(real.getExistingSubscription);
    vi.mocked(ensureRegistration).mockImplementation(real.ensureRegistration);
    return getSubscription;
  }

  it.each([false, true])("retries a real failed registration with stored key=%s and no secret", async (storedKey) => {
    localStorage.removeItem("biubiubiu-device-secret");
    if (storedKey) localStorage.setItem("biubiubiu-device-key", "legacy-key");
    const getSubscription = await useRealRegistration();
    let registrations = 0;
    const previousFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) => {
      if (input !== "/api/subscribe") return previousFetch(input, init);
      registrations++;
      return registrations === 1 ? Promise.reject(new Error("registration offline")) :
        Promise.resolve(json({ deviceKey: "key", deviceSecret: "issued-secret", pending: false }));
    });
    await mount();
    expect(client.status).toBe("error");
    expect(host.textContent).toContain("registration offline");
    expect(host.textContent).not.toContain("Enable notifications");
    expect(getDeviceSecret()).toBe("");
    await click("Try again");
    expect(registrations).toBe(2);
    expect(getSubscription).toHaveBeenCalledTimes(2);
    expect(getDeviceSecret()).toBe("issued-secret");
    expect(client.status).toBe("ready");
  });

  it("preserves the real offline fallback when both stored credentials are present", async () => {
    localStorage.setItem("biubiubiu-device-key", "key");
    localStorage.setItem("biubiubiu-device-pending", "1");
    await useRealRegistration();
    let registrations = 0;
    const previousFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) => {
      if (input !== "/api/subscribe") return previousFetch(input, init);
      registrations++;
      return Promise.reject(new Error("registration offline"));
    });
    await mount();
    expect(registrations).toBe(1);
    expect(client.status).toBe("ready");
    expect(getDeviceSecret()).toBe("valid-secret");
    expect(localStorage.getItem("biubiubiu-device-key")).toBe("key");
  });

  it("does not re-register an already synchronized valid subscription", async () => {
    localStorage.setItem("biubiubiu-device-key", "key");
    await useRealRegistration();
    await mount();
    expect(client.status).toBe("ready");
    expect(vi.mocked(fetch).mock.calls.some(([path]) => path === "/api/subscribe")).toBe(false);
  });

  function useDigest() {
    vi.stubGlobal("crypto", { randomUUID: crypto.randomUUID.bind(crypto), getRandomValues: crypto.getRandomValues.bind(crypto), subtle: {
      digest: async (_algorithm: string, bytes: Uint8Array) => createHash("sha256").update(bytes).digest(),
    } });
  }

  it("retries a missed rotation on foreground and stops writing once the keys match", async () => {
    useDigest();
    localStorage.setItem("biubiubiu-device-key", "key");
    await useRealRegistration();
    const endpoint = "https://push.test/one";
    let hash = await subscriptionHash(endpoint, "key", "old");
    const previous = vi.mocked(fetch).getMockImplementation()!;
    const repairs: RequestInit[] = [];
    vi.mocked(fetch).mockImplementation((path, init) => {
      if (path === "/api/me") return Promise.resolve(json({ device, subscriptionHash: hash }));
      if (path !== "/api/me/subscription") return previous(path, init);
      repairs.push(init!);
      return repairs.length === 1 ? Promise.reject(new Error("offline")) : Promise.resolve(json({}));
    });
    await mount();
    expect(repairs).toHaveLength(1);
    expect(client.status).toBe("ready");
    expect(repairs[0].method).toBe("PUT");
    expect(JSON.parse(String(repairs[0].body))).toEqual({ previousHash: hash, endpoint, keys: { p256dh: "key", auth: "auth" } });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    const resume = () => act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await resume();
    expect(repairs).toHaveLength(2);
    hash = await subscriptionHash(endpoint, "key", "auth");
    await resume();
    expect(repairs).toHaveLength(2);
    expect(client.status).toBe("ready");
    vi.mocked(getExistingSubscription).mockResolvedValueOnce(null);
    await resume();
    expect(client.status).toBe("unsubscribed");
    expect(repairs).toHaveLength(2);
  });

  function missingSubscription(status = 204, committed = status === 204) {
    useDigest();
    localStorage.setItem("biubiubiu-device-key", "key");
    vi.mocked(getExistingSubscription).mockResolvedValue(null);
    let synced = false;
    const subscription = {
      toJSON: () => ({ endpoint: "https://push.test/new", keys: { p256dh: "p", auth: "a" } }),
    };
    const subscribe = vi.fn(async () => {
      vi.mocked(getExistingSubscription).mockResolvedValue(subscription as unknown as PushSubscription);
      return subscription;
    });
    Object.defineProperty(sw, "ready", { value: Promise.resolve({ pushManager: { subscribe } }) });
    const previous = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((path, init) => {
      if (path === "/api/me" && !hold(path, "GET")) {
        return synced ? subscriptionHash("https://push.test/new", "p", "a").then(hash => json({ device, subscriptionHash: hash }))
          : Promise.resolve(json({ device, subscriptionHash: "old" }));
      }
      if (path === "/api/vapid-key" && !hold(path, "GET")) return Promise.resolve(json({ publicKey: "AQID" }));
      if (path === "/api/me/subscription") {
        synced = committed;
        return Promise.resolve(new Response(null, { status }));
      }
      return previous(path, init);
    });
    return subscribe;
  }

  it("recovers a missing subscription only after verifying the original device", async () => {
    const subscribe = missingSubscription();
    await mount();
    expect(subscribe).toHaveBeenCalledExactlyOnceWith({ userVisibleOnly: true, applicationServerKey: new Uint8Array([1, 2, 3]) });
    expect(client.status).toBe("ready");
    expect(vi.mocked(fetch).mock.calls.slice(0, 3).map(([url]) => url)).toEqual(["/api/me", "/api/vapid-key", "/api/me/subscription"]);
    const init = vi.mocked(fetch).mock.calls[2][1]!;
    expect(init.method).toBe("PUT");
    expect(new Headers(init.headers).get("Authorization")).toBe("Device valid-secret");
    expect(JSON.parse(String(init.body))).toEqual({ endpoint: "https://push.test/new", keys: { p256dh: "p", auth: "a" }, previousHash: "old", recovery: true });
    expect(lastPushEvent()).toEqual({ code: "recovered", at: expect.any(Number) });
    await act(async () => router.navigate("/me"));
    expect(host.textContent).toContain("Subscription restored automatically");
  });

  it("repairs stale worker keys without public registration when credentials match", async () => {
    localStorage.setItem("biubiubiu-device-key", "key");
    vi.spyOn(idb, "idbGet").mockResolvedValue({ deviceKey: "old", deviceSecret: "valid-secret" });
    await useRealRegistration();
    await mount();
    expect(client.status).toBe("ready");
    expect(vi.mocked(fetch).mock.calls.some(([path]) => path === "/api/subscribe")).toBe(false);
  });

  it("keeps a verified inbox usable when the local ID cache is full", async () => {
    localStorage.setItem("biubiubiu-device-key", "key");
    const write = localStorage.setItem;
    vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (key === "biubiubiu-device-id") throw new DOMException("full", "QuotaExceededError");
      write(key, value);
    });
    await mount();
    expect(client.status).toBe("ready");
  });

  it.each(["AbortError", "NotAllowedError"])("limits subscription retries for %s", async name => {
    vi.useFakeTimers();
    const subscribe = missingSubscription();
    subscribe.mockRejectedValueOnce(new DOMException("browser", name));
    await mount();
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(subscribe).toHaveBeenCalledTimes(name === "AbortError" ? 2 : 1);
    expect(client.status).toBe(name === "AbortError" ? "ready" : "unsubscribed");
  });

  it("accepts an identical worker update after 409 and restores a missing worker mirror", async () => {
    const mirror = vi.spyOn(idb, "idbUpdate").mockResolvedValue();
    missingSubscription(409, true);
    await mount();
    expect(client.status).toBe("ready");
    expect(lastPushEvent()?.code).toBe("recovered");
    const update = mirror.mock.calls[0][1];
    expect(update(undefined)).toMatchObject({ deviceSecret: "valid-secret", deviceKey: "key" });
    expect(update({ deviceSecret: "different" })).toBeUndefined();
    expect(update({ deviceKey: "different" })).toBeUndefined();
    setDeviceSecret("changed");
    expect(update(undefined)).toBeUndefined();
  });

  it("rejects a disabled device on final verification even after an accepted PUT", async () => {
    missingSubscription();
    hold = p => p === "/api/vapid-key";
    await mount();
    device = { ...device, approval: "disabled" };
    await reply(take("/api/vapid-key"), { publicKey: "AQID" });
    expect(client.status).toBe("unsubscribed");
    expect(lastPushEvent()?.code).toBe("sync-failed");
  });

  it("recognizes a rotated send key for the same authenticated device", async () => {
    localStorage.setItem("biubiubiu-device-key", "key");
    await mount();
    const subscribe = missingSubscription();
    device = { ...device, deviceKey: "rotated" };
    await act(async () => client.refreshDevice());
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(client.status).toBe("ready");
    expect(localStorage.getItem("biubiubiu-device-key")).toBe("rotated");
  });

  it("does not recover when the pinned device id changes", async () => {
    localStorage.setItem("biubiubiu-device-id", "different");
    const subscribe = missingSubscription();
    await mount();
    expect(subscribe).not.toHaveBeenCalled();
    expect(client.status).toBe("unsubscribed");
  });

  it("updates the diagnostic on Me after delayed authentication failure", async () => {
    missingSubscription();
    hold = p => p === "/api/me";
    await mount("/me");
    await reply(take("/api/me"), { error: "Invalid device secret." }, 401);
    expect(host.textContent).toContain("Device credentials rejected");
    localStorage.removeItem("biubiubiu-last-push-event");
    await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: "biubiubiu-last-push-event" })));
    expect(host.textContent).not.toContain("Device credentials rejected");
  });

  it("resumes a delayed network retry when visible without public registration", async () => {
    vi.useFakeTimers();
    const subscribe = missingSubscription();
    hold = p => p === "/api/vapid-key";
    await mount();
    await act(async () => take("/api/vapid-key").reject(new TypeError("offline")));
    hold = () => false;
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(subscribe).not.toHaveBeenCalled();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(client.status).toBe("ready");
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(ensureRegistration).not.toHaveBeenCalled();
  });

  it("bounds retries and reuses the browser subscription after temporary PUT errors", async () => {
    vi.useFakeTimers();
    const subscribe = missingSubscription(503);
    await mount();
    const puts = () => vi.mocked(fetch).mock.calls.filter(([path]) => path === "/api/me/subscription").length;
    let expected = 1;
    for (const ms of [5000, 30000, 120000]) {
      await act(async () => vi.advanceTimersByTimeAsync(ms - 1));
      expect(puts()).toBe(expected);
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(puts()).toBe(++expected);
    }
    await act(async () => vi.advanceTimersByTimeAsync(300000));
    expect(puts()).toBe(4);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(client.status).toBe("unsubscribed");
  });

  it("recovers after returning to the foreground without reloading the app", async () => {
    await mount();
    const subscribe = missingSubscription();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(lastPushEvent()?.code).toBe("recovered");
    expect(client.status).toBe("ready");
  });

  it("discards a stale recovery after a credential change", async () => {
    const subscribe = missingSubscription();
    hold = p => p === "/api/vapid-key";
    await mount();
    setDeviceSecret("");
    await reply(take("/api/vapid-key"), { publicKey: "AQID" });
    expect(subscribe).not.toHaveBeenCalled();
    expect(client.status).toBe("unsubscribed");
    expect(vi.mocked(fetch).mock.calls.some(([p]) => p === "/api/me/subscription")).toBe(false);
  });

  it.each(["denied", "default"] as const)("does not prompt with %s permission", async permission => {
    const subscribe = missingSubscription();
    vi.mocked(getPermissionState).mockReturnValue(permission);
    await mount();
    expect(fetch).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
    expect(lastPushEvent()?.code).toBe("permission-" + permission);
  });

  it.each([{ approval: "disabled" }, { approval: "pending" }, { deviceKey: "other" }] as const)(
    "skips automatic recovery when device verification fails %j", async fields => {
      const subscribe = missingSubscription();
      Object.assign(device, fields);
      await mount();
      expect(subscribe).not.toHaveBeenCalled();
      expect(client.status).toBe("unsubscribed");
    });

  it("never reenrolls a deleted device", async () => {
    const subscribe = missingSubscription();
    hold = p => p === "/api/me";
    await mount();
    await reply(take("/api/me"), { error: "Invalid device secret." }, 401);
    expect(subscribe).not.toHaveBeenCalled();
    expect(lastPushEvent()?.code).toBe("device-rejected");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not blame the device credential for a public VAPID gateway rejection", async () => {
    const subscribe = missingSubscription();
    hold = p => p === "/api/vapid-key";
    await mount();
    await reply(take("/api/vapid-key"), { error: "gateway" }, 401);
    expect(subscribe).not.toHaveBeenCalled();
    expect(lastPushEvent()?.code).toBe("subscribe-failed");
  });

  it("cancels pending retries after a device credential change", async () => {
    vi.useFakeTimers();
    const subscribe = missingSubscription();
    hold = p => p === "/api/vapid-key";
    await mount();
    await reply(take("/api/vapid-key"), {}, 503);
    hold = () => false;
    setDeviceSecret("replacement");
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(subscribe).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("rechecks permission before subscribing", async () => {
    const subscribe = missingSubscription();
    hold = p => p === "/api/vapid-key";
    await mount();
    vi.mocked(getPermissionState).mockReturnValue("denied");
    await reply(take("/api/vapid-key"), { publicKey: "AQID" });
    expect(subscribe).not.toHaveBeenCalled();
    expect(lastPushEvent()?.code).toBe("permission-denied");
  });

  it.each(["subscribe-failed", "sync-failed"])("keeps manual recovery after %s", async code => {
    const subscribe = missingSubscription(409);
    if (code === "subscribe-failed") subscribe.mockRejectedValueOnce(new Error("sensitive detail"));
    await mount();
    expect(client.status).toBe("unsubscribed");
    expect(host.textContent).toContain("Enable notifications");
    expect(lastPushEvent()).toEqual({ code, at: expect.any(Number) });
    expect(vi.mocked(fetch).mock.calls.some(([path]) => path === "/api/subscribe")).toBe(false);
  });

  it("shows onboarding only when the real browser subscription check returns none", async () => {
    await useRealRegistration(false);
    await mount();
    expect(client.status).toBe("unsubscribed");
    expect(host.textContent).toContain("Enable notifications");
    expect(ensureRegistration).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(getDeviceSecret()).toBe("valid-secret");
  });
});

describe.each([
  ["Sign out", "/api/auth/sign-out"],
  ["Sign out everywhere", "/api/auth/revoke-sessions"],
])("R4 %s authoritative recovery", (label, endpoint) => {
  async function mountMe() {
    device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" };
    const previousFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) => {
      if (input === "/api/account/devices") return Promise.resolve(json({ devices: [] }));
      if (input === "/api/account/tokens") return Promise.resolve(json({ tokens: [] }));
      return previousFetch(input, init);
    });
    await mount("/me/account");
    expect(client.requests.verified).toBe(true);
  }

  it("locks when the server revoked the session but the sign-out response was lost", async () => {
    await mountMe();
    hold = (path) => path === endpoint;
    await click(label);
    const action = take(endpoint, "POST");
    device = { ...device, account: { signedIn: false, owner: "other" } };
    await act(async () => action.reject(new Error("sign-out response lost")));
    expect(host.textContent).toContain("sign-out response lost");
    expect(client.status).toBe("locked");
    expect(client.device?.account?.signedIn).toBe(false);
    expect(getDeviceSecret()).toBe("valid-secret");
    await act(async () => router.navigate("/"));
    expect(host.querySelector('input[type="email"]')).not.toBeNull();
    expect(host.textContent).not.toContain("initial");
    expect(host.textContent).not.toContain("Enable notifications");
  });

  it.each([false, true])("keeps a failed recheck visible across navigation and retries against actual revoked=%s state", async (revoked) => {
    await mountMe();
    hold = (path) => path === endpoint || path === "/api/me";
    await click(label);
    await reply(take(endpoint, "POST"), { error: "Sign out unavailable" }, 500);
    expect(host.textContent).toContain("Sign out unavailable");
    const recheck = take("/api/me");
    expect(client.requests.verified).toBe(false);
    if (revoked) device = { ...device, account: { signedIn: false, owner: "other" } };
    await act(async () => recheck.reject(new Error("access recheck offline")));
    expect(host.textContent).toContain("access recheck offline");
    expect(button("Try again").disabled).toBe(false);
    expect(client.requests.verified).toBe(false);
    await act(async () => router.navigate("/"));
    expect(host.textContent).toContain("access recheck offline");
    expect(button("Try again").disabled).toBe(false);
    // An ordinary pushed read cannot bypass the missing identity check.
    const calls = vi.mocked(fetch).mock.calls.length;
    await push();
    expect(vi.mocked(fetch).mock.calls.length).toBe(calls);
    hold = () => false;
    await click("Try again");
    expect(client.error).toBe("");
    expect(client.requests.verified).toBe(true);
    expect(client.status).toBe(revoked ? "locked" : "ready");
    if (revoked) {
      expect(host.querySelector('input[type="email"]')).not.toBeNull();
      expect(host.textContent).not.toContain("initial");
    } else {
      expect(host.textContent).toContain("initial");
      expect(button("Mark all read").disabled).toBe(false);
    }
    expect(getDeviceSecret()).toBe("valid-secret");
  });

  it("still checks the authoritative session after a successful sign-out response", async () => {
    await mountMe();
    hold = (path) => path === endpoint;
    await click(label);
    device = { ...device, account: { signedIn: false, owner: "other" } };
    await reply(take(endpoint, "POST"), { success: true });
    expect(client.status).toBe("locked");
    expect(client.requests.verified).toBe(true);
    expect(client.device?.account?.signedIn).toBe(false);
  });
});

describe("new-main query modes and gesture regressions", () => {
  it("keeps both B feeds ahead of late A feeds", async () => {
    await mount(); hold = (p) => p.includes("group=");
    await click("A"); const a = take("group=A"); const aq = take("group=A");
    await click("B"); const b = take("group=B"); const bq = take("group=B");
    await reply(b, page("B", 2)); await reply(bq, { ...open, messages: [message("B-needs", { allow_text: 1 })] });
    await reply(a, page("A-old", 9)); await reply(aq, { ...open, messages: [message("A-needs-old", { allow_text: 1 })] });
    expect(host.textContent).toContain("B-needs"); expect(host.textContent).not.toContain("A-old");
    expect(host.textContent).not.toContain("A-needs-old"); expect(client.unread).toBe(2);
  });
  it("does not append a grouped page to occurrences, and does not fetch open questions for occurrences", async () => {
    list = page("representative"); list.messages[0] = message("representative", { fingerprint: "repeat", aggregation: { count: 3, first_seen: 1, last_seen: 2 } });
    await mount(); await click("Group repeats");
    hold = (p) => p.includes("cursor=") || p.includes("occurrencesOf=");
    await click("Load more"); const oldPage = take("cursor=");
    const start = vi.mocked(fetch).mock.calls.length;
    await click("View 3 occurrences");
    expect(vi.mocked(fetch).mock.calls.slice(start).some(([p]) => String(p).includes("open=1"))).toBe(false);
    const occurrences = take("occurrencesOf=representative");
    expect(occurrences.path).not.toContain("grouped=true");
    await reply(occurrences, page("one-occurrence", 3, null));
    await reply(oldPage, page("grouped-old-page", 99));
    expect(host.textContent).toContain("one-occurrence"); expect(host.textContent).not.toContain("grouped-old-page");
    expect(client.unread).toBe(3);
  });
  it.each(["← Back", "Group repeats"])("isolates a pending occurrences response when leaving via %s", async (label) => {
    list = page("representative"); list.messages[0] = message("representative", { fingerprint: "repeat", aggregation: { count: 3, first_seen: 1, last_seen: 2 } });
    await mount(); await click("Group repeats"); hold = (p) => p.includes("occurrencesOf=");
    await click("View 3 occurrences"); const old = take("occurrencesOf=");
    list = page("returned-feed", 2); await click(label);
    await reply(old, page("stale-occurrence", 88));
    expect(host.textContent).toContain("returned-feed"); expect(host.textContent).not.toContain("stale-occurrence");
    expect(client.unread).toBe(2);
  });
  it("settles pagination errors and can retry without losing the current page", async () => {
    await mount(); hold = (p) => p.includes("cursor="); await click("Load more");
    await reply(take("cursor="), { error: "page offline" }, 500);
    expect(host.textContent).toContain("initial"); expect(host.textContent).toContain("page offline");
    expect(button("Load more").disabled).toBe(false);
    await click("Load more"); await reply(take("cursor="), page("next-page", 3, null));
    expect(host.textContent).toContain("next-page");
  });
  it("finishes pull-to-refresh on error and supports another gesture", async () => {
    await mount(); hold = (p) => p.includes("limit=50"); await pullRefresh();
    expect(host.querySelector('[aria-label="Refreshing…"]')).not.toBeNull();
    const main = take("limit=50"); const questions = take("open=1");
    await reply(main, { error: "refresh offline" }, 500); await reply(questions, open);
    expect(host.querySelector('[aria-label="Refreshing…"]')).toBeNull();
    expect(host.textContent).toContain("refresh offline");
    hold = () => false; list = page("pulled", 2); await pullRefresh();
    expect(host.textContent).toContain("pulled");
  });
  it("keeps a foreground refresh ahead of an older pushed read", async () => {
    await mount(); hold = (p) => p.includes("limit=50"); await push();
    const old = take("limit=50"); const oldOpen = take("open=1");
    hold = () => false; list = page("foreground", 2);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await reply(old, page("stale-push", 99)); await reply(oldOpen, open);
    expect(host.textContent).toContain("foreground"); expect(host.textContent).not.toContain("stale-push");
    expect(client.unread).toBe(2);
  });
  it("invalidates a main read waiting for its old openQuestions response at a read-all boundary", async () => {
    await mount(); hold = (p) => p.includes("open=1"); await push(); const old = take("open=1");
    hold = () => false; list = page("after-read-all", 0); await click("Mark all read");
    await reply(old, { ...open, messages: [message("old-question", { allow_text: 1 })] });
    expect(host.textContent).not.toContain("old-question"); expect(client.unread).toBe(0);
  });
  it("allows a new account's feeds to load while an old account's write is still pending", async () => {
    device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" }; await mount();
    hold = (p) => p.endsWith("/unread"); await click("Unread", await swipe("initial")); const old = take("/unread", "POST");
    device = { ...device, account: { signedIn: true, owner: "you", email: "bob@example.com", userId: "id-bob" } };
    list = page("bob-feed", 7); open = { ...open, messages: [message("bob-open", { allow_text: 1 })] };
    await act(async () => client.refreshDevice());
    expect(host.textContent).toContain("bob-feed"); expect(host.textContent).toContain("bob-open");
    await reply(old, { unread: 99 }); expect(client.unread).toBe(7);
  });
  it("invalidates an old unread count when a swipe marks a row read", async () => {
    list.messages[0].read = 0; await mount(); hold = (p) => p === "/api/me/summary";
    await act(async () => { void client.refreshDevice(); }); const old = take("/summary");
    hold = () => false; list = page("initial", 0); await click("Read", await swipe("initial"));
    await reply(old, page("stale-count", 9)); expect(client.unread).toBe(0);
  });
});

describe("new-main Undo and delayed mutation boundaries", () => {
  it("waits five seconds, then completes a DELETE across a same-identity refresh", async () => {
    vi.useFakeTimers(); const id = `delayed-${serial}`; detail = message(id); list = page(id);
    await mount(`/messages/${id}`); await click("Delete"); hold = (_p, method) => method === "DELETE";
    await tick(4999); expect(pending).toHaveLength(0); await tick(1); const deletion = take(`/messages/${id}`, "DELETE");
    await act(async () => client.refreshDevice()); list = page("remaining", 0);
    await reply(deletion, { unread: 0 });
    expect(closeNotification).toHaveBeenCalledExactlyOnceWith(`msg-${id}`);
    expect(router.state.location.pathname).toBe("/"); expect(client.unread).toBe(0);
    expect(host.textContent).not.toContain(id);
  });
  it("keeps Undo alive across inbox unmount/remount", async () => {
    vi.useFakeTimers(); const id = `remount-${serial}`; detail = message(id); list = page(id);
    await mount(`/messages/${id}`); await click("Delete");
    detail = message("other"); await act(async () => router.navigate("/messages/other"));
    await act(async () => router.navigate("/")); await click("Undo"); await tick(5001);
    expect(host.textContent).toContain(id);
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
  });
  it("executes the queued delete on another route without navigating that route away", async () => {
    vi.useFakeTimers(); const id = `away-${serial}`; detail = message(id); list = page(id);
    await mount(`/messages/${id}`); await click("Delete"); detail = message("other-route");
    await act(async () => router.navigate("/messages/other-route")); hold = (_p, method) => method === "DELETE";
    await tick(5000); await reply(take(`/messages/${id}`, "DELETE"), { unread: 0 });
    expect(router.state.location.pathname).toBe("/messages/other-route");
    expect(host.textContent).toContain("other-route"); expect(closeNotification).toHaveBeenCalledExactlyOnceWith(`msg-${id}`);
  });
  it("restores a swipe-deleted row when the actual delayed DELETE fails", async () => {
    vi.useFakeTimers(); const id = `failed-delete-${serial}`; list = page(id);
    await mount(); await click("Delete", await swipe(id)); hold = (_p, method) => method === "DELETE";
    await tick(5000); await reply(take(`/messages/${id}`, "DELETE"), { error: "delete offline" }, 500);
    expect(host.textContent).toContain(id); expect(host.textContent).toContain("Failed to delete");
    expect(closeNotification).not.toHaveBeenCalled();
  });
  it("does not hide the same id or close its notification for a new account after an old DELETE returns", async () => {
    vi.useFakeTimers(); const id = `shared-${serial}`; detail = message(id); list = page(id);
    device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" };
    await mount(`/messages/${id}`); await click("Delete"); hold = (_p, method) => method === "DELETE";
    await tick(5000); const old = take(`/messages/${id}`, "DELETE");
    device = { ...device, account: { signedIn: true, owner: "you", email: "bob@example.com", userId: "id-bob" } };
    list = page(id, 7); await act(async () => client.refreshDevice());
    expect(host.textContent).toContain(id);
    await reply(old, { unread: 99 }); expect(host.textContent).toContain(id); expect(client.unread).toBe(7);
    expect(closeNotification).not.toHaveBeenCalled();
  });
});

describe("new-main typed/passkey reply and detail safety", () => {
  it("keeps reply=1 autofocus and sends typed text through the real answer bar", async () => {
    detail = message("typed", { choices: "[]", allow_text: 1 }); await mount("/messages/typed?reply=1");
    expect(document.activeElement).toBe(host.querySelector("textarea"));
    await typeReply("  my reply  "); hold = (p) => p.endsWith("/answer"); await click("Send reply");
    const answer = take("/answer", "POST"); expect(JSON.parse(String(answer.init.body))).toEqual({ text: "my reply" });
    expect(startAuthentication).not.toHaveBeenCalled(); detail = { ...detail, answer: "my reply" }; list = page("typed", 0);
    await reply(answer, { question: { answer: "my reply", answeredAt: 1, answeredBy: "phone", deadlineAt: null }, unread: 0 });
    expect(host.textContent).toContain("my reply"); expect(client.unread).toBe(0);
    expect(closeNotification).toHaveBeenCalledExactlyOnceWith("q-typed");
  });
  it.each([false, true])("keeps high-risk typed=%s confirmation and successful completion across a refresh", async (typed) => {
    detail = message("verified", { choices: typed ? "[]" : '["yes","no"]', allow_text: typed ? 1 : 0, passkey_text: typed ? 1 : 0, passkey_choices: '["yes"]' });
    await mount("/messages/verified"); hold = (p) => p.endsWith("/answer");
    if (typed) { await typeReply("yes"); await click("Send reply"); } else await click("yes");
    const answer = take("/answer", "POST");
    expect(startAuthentication).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(answer.init.body))).toEqual({ ...(typed ? { text: "yes" } : { choice: "yes" }), assertion: { id: "assertion" } });
    await act(async () => client.refreshDevice());
    detail = { ...detail, answer: "yes", answer_verified: 1 }; list = page("verified", 0);
    await reply(answer, { question: { answer: "yes", answeredAt: 1, answeredBy: "phone", deadlineAt: null, verified: true }, unread: 0 });
    expect(host.textContent).toContain("passkey"); expect(closeNotification).toHaveBeenCalledExactlyOnceWith("q-verified");
    expect(client.unread).toBe(0);
  });
  it("does not show native authentication after an old challenge arrives on a different route", async () => {
    detail = message("challenge", { choices: '["yes","no"]', passkey_choices: '["yes"]' });
    hold = (p) => p.endsWith("/answer/challenge"); await mount("/messages/challenge"); await click("yes");
    const challenge = take("/answer/challenge", "POST"); detail = message("new");
    await act(async () => router.navigate("/messages/new")); await reply(challenge, { options: { challenge: "old" } });
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(vi.mocked(fetch).mock.calls.some(([p]) => p === "/api/me/messages/challenge/answer")).toBe(false);
  });
  it.each(["NotAllowedError", "AbortError"])("settles a %s passkey cancellation without sending or an error toast", async (name) => {
    detail = message("cancel", { choices: '["yes","no"]', passkey_choices: '["yes"]' });
    vi.mocked(startAuthentication).mockRejectedValue(new DOMException("cancelled", name));
    await mount("/messages/cancel"); await click("yes");
    expect(button("yes").disabled).toBe(false); expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([p]) => p === "/api/me/messages/cancel/answer")).toBe(false);
    expect(client.requests.blocked).toBe(false);
  });
  it("does not let an old native prompt submit after a new account has loaded", async () => {
    device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" };
    detail = message("old-risk", { choices: '["yes","no"]', passkey_choices: '["yes"]' });
    let resolve!: (v: never) => void; vi.mocked(startAuthentication).mockImplementation(() => new Promise((r) => { resolve = r; }));
    await mount("/messages/old-risk"); await click("yes");
    device = { ...device, account: { signedIn: true, owner: "you", email: "bob@example.com", userId: "id-bob" } }; detail = message("bob-detail");
    await act(async () => client.refreshDevice()); expect(host.textContent).toContain("bob-detail");
    await act(async () => resolve({ id: "old" } as never));
    expect(vi.mocked(fetch).mock.calls.some(([p]) => p === "/api/me/messages/old-risk/answer")).toBe(false);
    expect(closeNotification).not.toHaveBeenCalled();
  });
  it("waits for a same-identity access check before submitting the native assertion", async () => {
    detail = message("checking", { choices: '["yes","no"]', passkey_choices: '["yes"]' });
    let resolve!: (v: never) => void; vi.mocked(startAuthentication).mockImplementation(() => new Promise((r) => { resolve = r; }));
    await mount("/messages/checking"); await click("yes"); hold = (p) => p === "/api/me" || p.endsWith("/answer");
    await act(async () => { void client.refreshDevice(); }); const check = take("/api/me");
    await act(async () => resolve({ id: "assertion" } as never));
    expect(pending.some((p) => p.path.endsWith("/answer"))).toBe(false);
    await reply(check, { device }); const answer = take("/answer", "POST");
    detail = { ...detail, answer: "yes", answer_verified: 1 }; list = page("checking", 0);
    await reply(answer, { question: { answer: "yes", verified: true }, unread: 0 });
    expect(closeNotification).toHaveBeenCalledExactlyOnceWith("q-checking");
  });
  it("does not navigate away from a new route when an old detail mark-unread succeeds", async () => {
    detail = message("first"); await mount("/messages/first"); hold = (p) => p.endsWith("/unread");
    await click("Unread"); const write = take("/unread", "POST");
    detail = message("second"); await act(async () => router.navigate("/messages/second"));
    await reply(write, { unread: 6 }); expect(router.state.location.pathname).toBe("/messages/second");
    expect(host.textContent).toContain("second");
  });
  it("preserves the action sheet and its unread action on an open question", async () => {
    detail = message("sheet", { choices: '["yes","no"]' }); await mount("/messages/sheet");
    await click("More actions"); hold = (p) => p.endsWith("/unread"); await click("Unread", document.body);
    const write = take("/unread", "POST"); list = page("sheet", 6); await reply(write, { unread: 6 });
    expect(router.state.location.pathname).toBe("/");
  });
  it("clears a confirmed unavailable message without showing its previous body", async () => {
    detail = message("vanished"); await mount("/messages/vanished"); hold = (p) => p === "/api/me/messages/vanished";
    await push(); await reply(take("/messages/vanished"), { error: "not found" }, 404);
    expect(host.textContent).not.toContain("vanished"); expect(host.textContent).toContain("isn't available");
  });
  it("retains a read receipt across same-identity refresh and invalidates earlier counts", async () => {
    await mount(); expect(client.unread).toBe(5); detail = message("unread", { read: 0 });
    hold = (p) => p.endsWith("/read"); await act(async () => router.navigate("/messages/unread"));
    const receipt = take("/read", "POST"); await act(async () => client.refreshDevice());
    hold = (p) => p.startsWith("/api/me/messages") || p === "/api/me/summary"; await reply(receipt, { unread: 0 });
    expect(client.unread).toBe(0); expect(client.requests.blocked).toBe(false);
  });
});

describe("migration authentication recovery and pending verification", () => {
  it("only treats a device endpoint 401 as an invalid device", async () => {
    hold = (p) => p === "/api/me"; await mount();
    await reply(take("/api/me"), { error: "Invalid device secret." }, 401);
    expect(client.status).toBe("unsubscribed"); expect(client.device).toBeNull();
  });
  it("keeps a valid subscription when a bare inbox 401 is not confirmed by the device endpoint", async () => {
    await mount(); hold = (p) => p.includes("limit=50"); await push();
    const read = take("limit=50"); const oldOpen = take("open=1"); hold = () => false;
    await reply(read, { error: "Unauthorized" }, 401); await reply(oldOpen, open);
    expect(client.status).toBe("ready"); expect(getDeviceSecret()).toBe("valid-secret");
    expect(host.textContent).toContain("initial");
  });
  it("can retry a failed startup subscription inspection", async () => {
    vi.mocked(getExistingSubscription).mockRejectedValueOnce(new Error("startup offline"));
    await mount(); expect(client.status).toBe("error"); await click("Try again");
    expect(client.status).toBe("ready"); expect(getDeviceSecret()).toBe("valid-secret");
  });
  it("does not let an older device refresh unlock a newly locked account", async () => {
    await mount(); hold = (p) => p === "/api/me";
    await act(async () => { void client.refreshDevice(); }); const old = take("/api/me");
    await act(async () => { void client.refreshDevice(); }); const current = take("/api/me");
    await reply(current, { device: { ...device, account: { signedIn: false, owner: "other" } } });
    await reply(old, { device }); expect(client.status).toBe("locked"); expect(client.unread).toBe(0);
  });
  it("retains a visible retry path for a failed foreground identity check", async () => {
    await mount(); hold = (p) => p === "/api/me";
    await act(async () => { void client.refreshDevice(); }); await act(async () => take("/api/me").reject(new Error("identity offline")));
    expect(host.textContent).toContain("identity offline"); expect(client.status).toBe("ready");
    expect(client.requests.verified).toBe(false);
    hold = () => false; await click("Try again"); expect(client.requests.verified).toBe(true);
    expect(host.textContent).toContain("initial");
  });
  it.each([false, true])("waits for identity verification before showing a native passkey prompt (changed=%s)", async (changed) => {
    device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" };
    detail = message("pre-prompt", { choices: '["yes","no"]', passkey_choices: '["yes"]' });
    await mount("/messages/pre-prompt"); hold = (p) => p.endsWith("/answer/challenge") || p === "/api/me" || p.endsWith("/answer");
    await click("yes"); const challenge = take("/answer/challenge", "POST");
    await act(async () => { void client.refreshDevice(); }); const check = take("/api/me");
    await reply(challenge, { options: { challenge: "held" } });
    expect(startAuthentication).not.toHaveBeenCalled();
    if (changed) {
      device = { ...device, account: { signedIn: true, owner: "you", email: "bob@example.com", userId: "id-bob" } };
      detail = message("bob");
    }
    await reply(check, { device });
    expect(startAuthentication).toHaveBeenCalledTimes(changed ? 0 : 1);
    if (!changed) {
      detail = { ...detail, answer: "yes" }; list = page("pre-prompt", 0);
      await reply(take("/answer", "POST"), { question: { answer: "yes", verified: true }, unread: 0 });
    } else expect(vi.mocked(fetch).mock.calls.some(([p]) => p === "/api/me/messages/pre-prompt/answer")).toBe(false);
  });
});

describe("new-main settings intersections", () => {
  it("protects late group discovery when the account changes on muted settings", async () => {
    device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" };
    hold = (p) => p === "/api/me/summary"; await mount("/me/muted"); const reads = pending.splice(0);
    device = { ...device, account: { signedIn: true, owner: "you", email: "bob@example.com", userId: "id-bob" } };
    list = { ...list, groups: ["Bob-only"], unread: 7 }; hold = () => false;
    await act(async () => client.refreshDevice());
    for (const read of reads) await reply(read, { ...list, groups: ["Alice-private"], unread: 99 });
    expect(host.textContent).toContain("Bob-only"); expect(host.textContent).not.toContain("Alice-private");
    expect(client.unread).toBe(7);
  });
  it("ignores a late muted-groups save from the previous identity", async () => {
    device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" };
    await mount("/me/muted"); const oldDevice = device; hold = (p, method) => p === "/api/me" && method === "PATCH";
    await click("AMute"); const save = take("/api/me", "PATCH");
    device = { ...device, account: { signedIn: true, owner: "you", email: "bob@example.com", userId: "id-bob" }, mutedGroups: ["Bob-only"] };
    await act(async () => client.refreshDevice()); const before = vi.mocked(fetch).mock.calls.length;
    await reply(save, { device: { ...oldDevice, mutedGroups: ["A"] } });
    expect(client.device?.account?.email).toBe("bob@example.com");
    expect(client.device?.mutedGroups).toEqual(["Bob-only"]); expect(host.textContent).not.toContain("Saved");
    expect(vi.mocked(fetch).mock.calls.length).toBe(before);
  });
  it("does not display the previous account's late device list on the new account settings", async () => {
    device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" };
    hold = (p) => p === "/api/account/devices"; await mount("/me/account"); const old = take("/api/account/devices");
    device = { ...device, account: { signedIn: true, owner: "you", email: "bob@example.com", userId: "id-bob" } }; hold = () => false;
    await act(async () => client.refreshDevice());
    await reply(old, { devices: [{ id: "alice-private", name: "Alice-private-phone", groups: [] }] });
    expect(host.textContent).toContain("bob@example.com"); expect(host.textContent).not.toContain("Alice-private-phone");
  });
  it("keeps the new Settings root's sign-out recovery and --top-edge inset", async () => {
    device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" };
    await mount("/me"); expect(host.querySelector("main")?.style.paddingTop).toBe("var(--top-edge)");
    hold = (p) => p === "/api/auth/sign-out"; await click("Sign out");
    await reply(take("/api/auth/sign-out", "POST"), { error: "root logout offline" }, 500);
    await act(async () => router.navigate("/")); expect(host.textContent).toContain("initial");
    expect(client.requests.verified).toBe(true);
  });
  it("does not restore an old name or report an old save failure under a new identity", async () => {
    device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" };
    await mount("/me"); const input = host.querySelector<HTMLInputElement>('input[aria-label="Name"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "renamed");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    hold = (p, method) => p === "/api/me" && method === "PATCH";
    await act(async () => input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    const save = take("/api/me", "PATCH"); device = { ...device, name: "Bob phone", account: { signedIn: true, owner: "you", email: "bob@example.com", userId: "id-bob" } };
    await act(async () => client.refreshDevice()); await reply(save, { error: "old metadata failure" }, 500);
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Name"]')?.value).toBe("Bob phone");
    expect(host.textContent).not.toContain("old metadata failure");
  });
});

it("retains a typed reply after native cancellation and lets the user retry", async () => {
  detail = message("typed-cancel", { choices: "[]", allow_text: 1, passkey_text: 1 });
  vi.mocked(startAuthentication).mockRejectedValue(new DOMException("cancelled", "NotAllowedError"));
  await mount("/messages/typed-cancel?reply=1"); await typeReply("keep this draft"); await click("Send reply");
  expect(host.querySelector("textarea")?.value).toBe("keep this draft");
  expect(button("Send reply").disabled).toBe(false); expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(vi.mocked(fetch).mock.calls.some(([p]) => p === "/api/me/messages/typed-cancel/answer")).toBe(false);
});

it.each(["route", "account"])("isolates an old local decryption after a %s change", async (change) => {
  vi.spyOn(messageCrypto, "getEncryptionKey").mockResolvedValue("test-key");
  let resolve!: (value: string) => void;
  vi.spyOn(messageCrypto, "decryptMessage").mockImplementation(() => new Promise((r) => { resolve = r; }));
  device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" };
  detail = message("encrypted", { encrypted: 1, ciphertext: "cipher", iv: "iv" });
  await mount("/messages/encrypted");
  detail = message(change === "route" ? "current" : "encrypted", { title: "Current public title" });
  if (change === "route") await act(async () => router.navigate("/messages/current"));
  else {
    device = { ...device, account: { signedIn: true, owner: "you", email: "bob@example.com", userId: "id-bob" } };
    await act(async () => client.refreshDevice());
  }
  await act(async () => resolve(JSON.stringify({ title: "Previous private title", body: "Previous private body" })));
  expect(host.textContent).toContain("Current public title");
  expect(host.textContent).not.toContain("Previous private");
});

it("refreshes shared unread on a detail-page push without accepting the pre-push count", async () => {
  await mount("/messages/detail"); expect(client.unread).toBe(5);
  hold = (p) => p === "/api/me/summary";
  await act(async () => { void client.refreshDevice(); }); const oldCount = take("/summary");
  list = page("remote-change", 0); hold = () => false;
  await push(); expect(client.unread).toBe(0);
  await reply(oldCount, page("old-count", 7)); expect(client.unread).toBe(0);
});

it("does not replay another layout lifetime's deletion from retained history state", async () => {
  vi.useFakeTimers(); device.account = { signedIn: true, owner: "you", email: "alice@example.com", userId: "id-alice" };
  detail = message(`history-${serial}`); list = page(detail.id); await mount(`/messages/${detail.id}`);
  const stale = { deleted: detail, accessScope: client.requests.scopeKey };
  await act(async () => root.unmount()); router.dispose(); root = createRoot(host);
  device = { ...device, account: { signedIn: true, owner: "you", email: "bob@example.com", userId: "id-bob" } };
  await mount(); expect(client.requests.scopeKey).not.toBe(stale.accessScope);
  await act(async () => router.navigate("/", { state: stale })); await tick(5001);
  expect(host.textContent).toContain(detail.id);
  expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
});

it("preserves rapid swipe reads of different rows and reconciles out-of-order mutation counts", async () => {
  list = { ...page("first", 2, null), messages: [message("first", { read: 0 }), message("second", { read: 0 })] };
  await mount(); hold = (p, method) => method === "POST" && p.endsWith("/read");
  await click("Read", await swipe("first")); const first = take("/first/read", "POST");
  await click("Read", await swipe("second")); const second = take("/second/read", "POST");
  list = { ...list, unread: 0, messages: list.messages.map((m) => ({ ...m, read: 1 })) };
  await reply(second, { unread: 0 }); await reply(first, { unread: 1 });
  expect(client.unread).toBe(0); expect(client.requests.blocked).toBe(false);
});

it("does not let an older same-row mutation undo the latest read state", async () => {
  await mount(); hold = (p, method) => method === "POST" && (p.endsWith("/read") || p.endsWith("/unread"));
  await click("Unread", await swipe("initial")); const old = take("/unread", "POST");
  await click("Unread", await swipe("initial")); const newer = take("/unread", "POST");
  await reply(newer, { unread: 6 });
  await click("Read", await swipe("initial")); const latest = take("/read", "POST");
  await reply(latest, { unread: 5 });
  hold = (p) => p.startsWith("/api/me/messages") || p === "/api/me/summary"; await reply(old, { unread: 6 });
  expect(button("Unread", await swipe("initial"))).toBeDefined();
});

it("does not let an older read-all response overwrite a newer row unread result", async () => {
  list = { ...page("first", 1, null), messages: [message("first", { read: 1 }), message("second", { read: 0 })] };
  await mount(); hold = (p, method) => method === "POST" && (p.endsWith("/read-all") || p.endsWith("/unread"));
  await click("Mark all read"); const bulk = take("/read-all", "POST");
  await click("Unread", await swipe("first")); const newer = take("/unread", "POST");
  await reply(newer, { unread: 1 }); hold = (p) => p.startsWith("/api/me/messages") || p === "/api/me/summary"; await reply(bulk, { unread: 0 });
  expect(button("Read", await swipe("first"))).toBeDefined();
});


describe("batch 2 approval and confirmed claim components", () => {
  it("polls only pending, shows disabled separately, and follows admin approval changes", async () => {
    vi.useFakeTimers();
    device = { ...device, pending: true, approval: "pending" };
    await mount();
    expect(client.status).toBe("pending");
    const count = () => vi.mocked(fetch).mock.calls.filter(([path]) => path === "/api/me").length;
    const start = count();
    await tick(10_000);
    expect(count()).toBe(start + 1);
    device = { ...device, approval: "disabled" };
    await tick(10_000);
    expect(client.status).toBe("disabled");
    expect(host.textContent).toContain("An administrator disabled this device");
    expect(host.textContent).not.toContain("Checking for approval");
    const stopped = count();
    await tick(30_000);
    expect(count()).toBe(stopped);
    device = { ...device, pending: false, approval: "active" };
    await click("Check again");
    expect(client.status).toBe("ready");
    device = { ...device, pending: true, approval: "disabled" };
    await act(async () => client.refreshDevice());
    expect(client.status).toBe("disabled");
    expect(client.unread).toBe(0);
    expect(host.textContent).not.toContain("initial");
  });

  it("keeps same stable account metadata refresh in the same write/Undo identity", async () => {
    device.account = { userId: "same-account", signedIn: true, owner: "you", email: "old@example.com" };
    await mount();
    const scope = client.requests.scopeKey;
    const write = client.requests.beginWrite()!;
    device = { ...device, name: "renamed", account: { ...device.account, email: "new@example.com" } };
    await act(async () => client.refreshDevice());
    expect(client.requests.scopeKey).toBe(scope);
    let committed = false;
    await act(async () => { await write.commit(() => { committed = true; }); write.finish(); });
    expect(committed).toBe(true);
    expect(client.device?.account?.email).toBe("new@example.com");
  });

  it("sends the confirmed stable account and snapshot, then requires another click on rejection", async () => {
    device.account = { userId: "a", signedIn: true, owner: "other", email: "a@example.com" };
    device.claimVersion = 7;
    await mount();
    hold = p => p === "/api/account/devices/claim";
    await click("Use with my account");
    const request = take("/api/account/devices/claim", "POST");
    expect(JSON.parse(String(request.init.body))).toEqual({ releaseForReplacement: true, expectedAccountId: "a", expectedDeviceId: "device", expectedClaimVersion: 7 });
    device = { ...device, account: { ...device.account, userId: "b", email: "b@example.com" } };
    await reply(request, { error: "changed", reason: "account_changed" }, 409);
    expect(host.textContent).toContain("b@example.com");
    expect(host.textContent).toContain("confirm again");
    expect(pending.filter(p => p.path === "/api/account/devices/claim")).toHaveLength(0);
    await click("Use with my account");
    expect(JSON.parse(String(take("/api/account/devices/claim", "POST").init.body)).expectedAccountId).toBe("b");
  });

  it("requires a new confirmation when ownership changes while the native dialog is open", async () => {
    device.account = { userId: "a", signedIn: true, owner: "other", email: "a@example.com" };
    device.claimVersion = 3;
    await mount();
    vi.stubGlobal("confirm", vi.fn(() => { device = { ...device, claimVersion: 4 }; return true; }));
    await click("Use with my account");
    expect(vi.mocked(fetch).mock.calls.some(([path]) => path === "/api/account/devices/claim")).toBe(false);
    expect(client.device?.claimVersion).toBe(4);
  });

  it("reads legacy device state but refuses a transfer without a stable server identity", async () => {
    device.account = { signedIn: true, owner: "other", email: "legacy@example.com" };
    delete device.claimVersion;
    await mount();
    await click("Use with my account");
    expect(host.textContent).toContain("Refresh or update the app");
    expect(vi.mocked(fetch).mock.calls.some(([path]) => path === "/api/account/devices/claim")).toBe(false);
  });

  it("shows disabled rather than pending in the real account device list", async () => {
    device.account = { userId: "a", signedIn: true, owner: "you", email: "a@example.com" };
    hold = p => p === "/api/account/devices";
    await mount("/me/account");
    await reply(take("/api/account/devices"), { devices: [{ ...device, id: "another-disabled-device", pending: true, approval: "disabled" }] });
    expect(host.textContent).toContain("Disabled");
    expect(host.textContent).toContain("An administrator disabled this device");
    expect(button("Remove").disabled).toBe(true);
    expect(host.textContent).not.toContain("Waiting for approval");
  });
});

describe("password reset completed with separate login", () => {
  it.each([true, false])("renders completed recovery for signedIn=%s and never resubmits the token", async (signedIn) => {
    history.replaceState(null, "", "/reset#test-reset-token");
    vi.mocked(fetch).mockImplementation(async (path) => {
      if (path === "/api/account/mode") return json({ mode: "accounts", emailEnabled: false });
      if (path === "/api/account/password-reset/lookup") return json({ reset: { email: "reset@example.com", expiresAt: Date.now() + 10000 } });
      if (path === "/api/account/password-reset") return json({ success: true, passwordReset: true, signedIn, ...(signedIn ? { user: { id: "reset-user", role: "user" } } : {}) });
      if (path === "/api/me") return json({ device: { ...device, account: { signedIn: true, userId: "reset-user", owner: "none" } } });
      if (path === "/api/account/devices/claim") return json({ claimed: true });
      throw new Error(`Unexpected reset call ${path}`);
    });
    router = createMemoryRouter([{ path: "/reset", element: <Reset /> }], { initialEntries: ["/reset"] });
    await act(async () => root.render(<RouterProvider router={router} />));
    expect(location.hash).toBe("");
    for (const input of host.querySelectorAll<HTMLInputElement>('input[type="password"]')) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "new valid password");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(host.textContent).toContain(signedIn ? "You're signed in on this browser" : "Your password has been updated");
    if (!signedIn) expect(host.textContent).toContain("Please sign in again");
    expect(host.querySelector("form")).toBeNull();
    expect(vi.mocked(fetch).mock.calls.filter(([path]) => path === "/api/account/password-reset")).toHaveLength(1);
    const claims = vi.mocked(fetch).mock.calls.filter(([path]) => path === "/api/account/devices/claim");
    expect(claims).toHaveLength(signedIn ? 1 : 0);
    if (signedIn) expect(JSON.parse(String(claims[0][1]?.body)).expectedAccountId).toBe("reset-user");
    history.replaceState(null, "", "/");
  });
});


describe("additional batch 2 real routes", () => {
  it("shows disabled instructions on a notification detail route instead of a generic unavailable message", async () => {
    device = { ...device, approval: "disabled", pending: true };
    await mount("/messages/detail");
    expect(host.textContent).toContain("An administrator disabled this device");
    expect(host.textContent).not.toContain("Waiting for approval");
    expect(host.textContent).not.toContain("body");
    expect(vi.mocked(fetch).mock.calls.some(([path]) => String(path).startsWith("/api/me/messages"))).toBe(false);
  });

  it("invalidates the old access scope for different stable IDs even if displayed emails match", async () => {
    device.account = { signedIn: true, owner: "you", email: "same@example.com", userId: "a" };
    await mount();
    const scope = client.requests.scopeKey;
    device = { ...device, account: { ...device.account, userId: "b" } };
    await act(async () => client.refreshDevice());
    expect(client.requests.scopeKey).not.toBe(scope);
    expect(client.device?.account?.userId).toBe("b");
  });

  it("keeps automatic ownerless claims bound to the account returned by sign-in and rechecks rejection", async () => {
    device.account = { signedIn: false, owner: "none" };
    await mount();
    for (const input of host.querySelectorAll<HTMLInputElement>("input")) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, input.type === "email" ? "a@example.com" : "new valid password");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    hold = p => p === "/api/auth/sign-in/email" || p === "/api/account/devices/claim";
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    device = { ...device, account: { signedIn: true, owner: "none", userId: "b", email: "b@example.com" } };
    await reply(take("/api/auth/sign-in/email", "POST"), { user: { id: "a" } });
    const claim = take("/api/account/devices/claim", "POST");
    expect(JSON.parse(String(claim.init.body)).expectedAccountId).toBe("a");
    await reply(claim, { reason: "account_changed", error: "account changed" }, 409);
    expect(client.requests.verified).toBe(true);
    expect(host.textContent).toContain("b@example.com");
    expect(pending.filter(p => p.path === "/api/account/devices/claim")).toHaveLength(0);
  });

  it("uses explicit and legacy statuses in the real admin table and status filter", async () => {
    const devices = [
      { ...device, id: "active-row", name: "Active phone", approval: "active", disabled: false, pending: false },
      { ...device, id: "pending-row", name: "Pending phone", disabled: true, pending: true },
      { ...device, id: "disabled-row", name: "Disabled phone", approval: "disabled", disabled: true, pending: true },
    ];
    vi.mocked(fetch).mockImplementation(async (path) => {
      if (path === "/api/devices") return json({ devices });
      if (path === "/api/groups") return json({ groups: [] });
      throw new Error(`Unexpected admin request ${path}`);
    });
    router = createMemoryRouter([{ path: "/admin/devices", element: <AdminDevices /> }], { initialEntries: ["/admin/devices"] });
    await act(async () => root.render(<RouterProvider router={router} />));
    const rows = [...host.querySelectorAll("tbody tr")];
    expect(rows).toHaveLength(3);
    expect(rows.find(row => row.textContent?.includes("Disabled phone"))?.textContent).toContain("Disabled");
    await act(async () => router.navigate("/admin/devices?status=disabled"));
    expect(host.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(host.querySelector("tbody")?.textContent).toContain("Disabled phone");
    expect(host.querySelector("tbody")?.textContent).not.toContain("Pending phone");
  });
});
