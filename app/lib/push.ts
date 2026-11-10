import { getDeviceSecret, setDeviceSecret } from "./api";
import { I18nError } from "./i18n";
import { idbGet, idbSet } from "./idb";
import { storageKey } from "./storage";

const USER_ID_KEY = () => storageKey("user-id");
const DEVICE_KEY_KEY = () => storageKey("device-key");
const GROUP_KEY = () => storageKey("group");
const PENDING_KEY = () => storageKey("device-pending");

export interface Registration {
  deviceKey: string;
  /** Legacy inactive flag (pending OR disabled). The layout reads /me's explicit approval. */
  pending: boolean;
}

export async function getVapidKey(): Promise<string> {
  const res = await fetch("/api/vapid-key");
  const data = (await res.json()) as { publicKey: string };
  return data.publicKey;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const array = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; i++) {
    array[i] = rawData.charCodeAt(i);
  }
  return array;
}

export function getUserId(): string {
  let id = localStorage.getItem(USER_ID_KEY());
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(USER_ID_KEY(), id);
  }
  return id;
}

function getDeviceKey(): string {
  return localStorage.getItem(DEVICE_KEY_KEY()) ?? "";
}

function getStoredPending(): boolean {
  return localStorage.getItem(PENDING_KEY()) === "1";
}

export function getStoredGroup(): string {
  return localStorage.getItem(GROUP_KEY()) ?? "default";
}

export function deviceName(): string {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android";
  if (/Macintosh/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows";
  return "Browser";
}

function rememberRegistration(
  userId: string,
  group: string,
  deviceKey: string,
  deviceSecret: string,
  pending: boolean
): void {
  localStorage.setItem(DEVICE_KEY_KEY(), deviceKey);
  localStorage.setItem(GROUP_KEY(), group);
  localStorage.setItem(PENDING_KEY(), pending ? "1" : "0");
  if (deviceSecret) setDeviceSecret(deviceSecret);
  // Mirror into IndexedDB so the service worker can re-register after
  // a push subscription change.
  idbSet("registration", { userId, group, deviceKey, deviceSecret, name: deviceName() }).catch(() => {});
}

async function registerOnServer(
  subscription: PushSubscription,
  userId: string,
  group: string
): Promise<Registration> {
  // A browser signed in to the admin dashboard sends its session cookie, and the
  // server approves the device right away.
  const res = await fetch("/api/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({
      ...subscription.toJSON(),
      userId,
      group,
      deviceSecret: getDeviceSecret() || undefined,
      name: deviceName(),
      platform: navigator.platform || "",
    }),
  });
  const data = (await res.json()) as {
    deviceKey?: string;
    deviceSecret?: string;
    pending?: boolean;
    group?: string;
    error?: string;
  };
  if (!res.ok || !data.deviceKey) {
    throw data.error ? new Error(data.error) : new I18nError("push.registerFailed");
  }
  // The server only returns a secret when it issues a new one; keep the old one otherwise.
  const deviceSecret = data.deviceSecret || getDeviceSecret();
  const pending = Boolean(data.pending);
  rememberRegistration(userId, data.group || group, data.deviceKey, deviceSecret, pending);
  return { deviceKey: data.deviceKey, pending };
}

export async function subscribeToPush(
  userId: string,
  group: string
): Promise<{ subscription: PushSubscription } & Registration> {
  const registration = await navigator.serviceWorker.ready;
  const vapidKey = await getVapidKey();
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidKey),
  });
  const result = await registerOnServer(subscription, userId, group);
  return { subscription, ...result };
}

export async function getExistingSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

/** Web Push needs a service worker and the Push API (on iOS: only from the Home Screen). */
export function isPushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window;
}

export function isIos(): boolean {
  const nav = navigator as Navigator & { maxTouchPoints?: number };
  if (/Android/i.test(nav.userAgent)) return false;
  // iPadOS reports itself as a Mac; touch support gives it away.
  return /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1);
}

export function isAndroid(): boolean {
  return /Android/i.test(navigator.userAgent);
}

export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function getPermissionState(): NotificationPermission {
  if (typeof Notification === "undefined") return "denied";
  return Notification.permission;
}

/**
 * Re-registers an existing subscription with the server when the local device key
 * or device secret is missing (devices that subscribed before either existed), or
 * while the device is still pending so the approval state stays current.
 */
export async function ensureRegistration(userId: string): Promise<Registration | null> {
  const existing = await getExistingSubscription();
  if (!existing) return null;
  const stored = getDeviceKey();
  const pending = getStoredPending();
  // The service worker may have re-registered after an endpoint change.
  const mirrored = await idbGet<{ deviceKey?: string; deviceSecret?: string }>("registration").catch(
    () => undefined
  );
  const inSync = !mirrored?.deviceKey || mirrored.deviceKey === stored;
  if (stored && getDeviceSecret() && !pending && inSync) return { deviceKey: stored, pending };
  if (!inSync && mirrored?.deviceSecret) setDeviceSecret(mirrored.deviceSecret);
  try {
    return await registerOnServer(existing, userId, getStoredGroup());
  } catch (err) {
    // Offline fallback requires both credentials; otherwise registration must be retried.
    if (stored && getDeviceSecret()) return { deviceKey: stored, pending };
    throw err;
  }
}

/** Updates the home-screen app badge (iOS 16.4+ / Chromium). */
export async function syncAppBadge(unread: number): Promise<void> {
  try {
    if (typeof navigator === "undefined") return;
    const nav = navigator as Navigator & {
      setAppBadge?: (value?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (unread > 0) await nav.setAppBadge?.(unread);
    else await nav.clearAppBadge?.();
  } catch {
    // Badging API is best effort.
  }
}

/** Asks the service worker to close a notification by its tag. */
export function closeNotification(tag: string): void {
  navigator.serviceWorker?.controller?.postMessage({ type: "close-notification", tag });
}
