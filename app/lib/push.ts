import { I18nError } from "./i18n";
import { idbSet } from "./idb";
import { storageKey } from "./storage";

const USER_ID_KEY = () => storageKey("user-id");
const DEVICE_KEY_KEY = () => storageKey("device-key");
const GROUP_KEY = () => storageKey("group");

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

export function getDeviceKey(): string {
  return localStorage.getItem(DEVICE_KEY_KEY()) ?? "";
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

function rememberRegistration(userId: string, group: string, deviceKey: string): void {
  localStorage.setItem(DEVICE_KEY_KEY(), deviceKey);
  localStorage.setItem(GROUP_KEY(), group);
  // Mirror into IndexedDB so the service worker can re-register after
  // a push subscription change.
  idbSet("registration", { userId, group, deviceKey, name: deviceName() }).catch(() => {});
}

async function registerOnServer(
  subscription: PushSubscription,
  userId: string,
  group: string,
  deviceKey?: string
): Promise<string> {
  const res = await fetch("/api/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...subscription.toJSON(),
      userId,
      group,
      deviceKey: deviceKey || undefined,
      name: deviceName(),
      platform: navigator.platform || "",
    }),
  });
  const data = (await res.json()) as { deviceKey?: string; group?: string; error?: string };
  if (!res.ok || !data.deviceKey) {
    throw data.error ? new Error(data.error) : new I18nError("push.registerFailed");
  }
  rememberRegistration(userId, data.group || group, data.deviceKey);
  return data.deviceKey;
}

export async function subscribeToPush(
  userId: string,
  group: string
): Promise<{ subscription: PushSubscription; deviceKey: string }> {
  const registration = await navigator.serviceWorker.ready;
  const vapidKey = await getVapidKey();
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidKey),
  });
  const deviceKey = await registerOnServer(subscription, userId, group, getDeviceKey() || undefined);
  return { subscription, deviceKey };
}

export async function getExistingSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

export function getPermissionState(): NotificationPermission {
  if (typeof Notification === "undefined") return "denied";
  return Notification.permission;
}

/**
 * Re-registers an existing subscription with the server when the local
 * device key is missing (e.g. devices that subscribed before device keys existed).
 */
export async function ensureRegistration(userId: string): Promise<string | null> {
  const existing = await getExistingSubscription();
  if (!existing) return null;
  const stored = getDeviceKey();
  if (stored) return stored;
  try {
    return await registerOnServer(existing, userId, getStoredGroup());
  } catch {
    return null;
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
