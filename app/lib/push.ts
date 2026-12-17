import { ApiError, getDeviceSecret, setDeviceSecret } from "./api";
import { clearEncryptionKey } from "./crypto";
import { I18nError } from "./i18n";
import { idbGet, idbSet, idbUpdate } from "./idb";
import { storageKey } from "./storage";

const USER_ID_KEY = () => storageKey("user-id");
const DEVICE_KEY_KEY = () => storageKey("device-key");
const PENDING_KEY = () => storageKey("device-pending");

export interface Registration {
  deviceKey: string;
  /** Legacy inactive flag (pending OR disabled). The layout reads /me's explicit approval. */
  pending: boolean;
}

export async function getVapidKey(): Promise<string> {
  const res = await fetch("/api/vapid-key");
  if (!res.ok) throw new ApiError("VAPID key unavailable", res.status);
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

// The send key can rotate independently of the authenticated device ID.
// Older installations pin the ID on the first verified, matching snapshot.
const DEVICE_ID_KEY = storageKey("device-id");

export function matchesRegistration(device: { id: string; deviceKey: string }) {
  const id = localStorage.getItem(DEVICE_ID_KEY);
  return id ? id === device.id : getDeviceKey() === device.deviceKey;
}

export async function syncRegistration(device: { id: string; deviceKey: string }, current: () => boolean) {
  if (!current() || !device.deviceKey || !matchesRegistration(device)) return;
  const deviceSecret = getDeviceSecret();
  if (!deviceSecret) return;
  const oldKey = getDeviceKey();
  localStorage.setItem(DEVICE_ID_KEY, device.id);
  localStorage.setItem(DEVICE_KEY_KEY(), device.deviceKey);
  const registration = { userId: getUserId(), deviceSecret, deviceKey: device.deviceKey, name: deviceName() };
  await idbUpdate<Partial<typeof registration>>("registration", old => {
    if (!current() || deviceSecret !== getDeviceSecret() || device.deviceKey !== getDeviceKey()) return;
    if (old?.deviceSecret && old.deviceSecret !== deviceSecret) return;
    if (!old?.deviceSecret && old?.deviceKey && old.deviceKey !== oldKey && old.deviceKey !== device.deviceKey) return;
    if (old?.deviceSecret === deviceSecret && old.deviceKey === device.deviceKey) return;
    return registration;
  });
}

function getStoredPending(): boolean {
  return localStorage.getItem(PENDING_KEY()) === "1";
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
  deviceKey: string,
  deviceSecret: string,
  pending: boolean
): void {
  localStorage.setItem(DEVICE_KEY_KEY(), deviceKey);
  localStorage.setItem(PENDING_KEY(), pending ? "1" : "0");
  if (deviceSecret) setDeviceSecret(deviceSecret);
  // Mirror into IndexedDB so the service worker can re-register after
  // a push subscription change.
  idbSet("registration", { userId, deviceKey, deviceSecret, name: deviceName() }).catch(() => {});
}

async function registerOnServer(
  subscription: PushSubscription,
  userId: string, expectedAccountId?: string
): Promise<Registration> {
  // A browser signed in to the admin dashboard sends its session cookie, and the
  // server approves the device right away.
  const res = await fetch("/api/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({
      ...subscription.toJSON(), expectedAccountId,
      userId,
      deviceSecret: getDeviceSecret() || undefined,
      name: deviceName(),
      platform: navigator.platform || "",
    }),
  });
  const data = (await res.json()) as {
    deviceKey?: string;
    deviceSecret?: string;
    pending?: boolean;
    error?: string;
    reason?: string;
  };
  if (!res.ok || !data.deviceKey) {
    if (data.reason) throw new ApiError(data.error ?? data.reason, res.status, data.reason);
    throw data.error ? new Error(data.error) : new I18nError("push.registerFailed");
  }
  // The server only returns a secret when it issues a new one; keep the old one otherwise.
  const deviceSecret = data.deviceSecret || getDeviceSecret();
  const pending = Boolean(data.pending);
  localStorage.removeItem(DEVICE_ID_KEY);
  rememberRegistration(userId, data.deviceKey, deviceSecret, pending);
  return { deviceKey: data.deviceKey, pending };
}

/** Called only after the server has permanently retired the old registration. */
export async function replaceRegistration(accountId: string, oldSecret: string) {
  if (getDeviceSecret() !== oldSecret) throw new I18nError("claim.changed");
  setDeviceSecret("");
  for (const key of [DEVICE_ID_KEY, DEVICE_KEY_KEY(), PENDING_KEY(), USER_ID_KEY()]) localStorage.removeItem(key);
  await Promise.all([idbSet("registration", {}), clearEncryptionKey()]);
  const registration = await navigator.serviceWorker.ready;
  for (const notification of await registration.getNotifications?.().catch(() => []) ?? []) notification.close();
  await syncAppBadge(0);
  const old = await registration.pushManager.getSubscription();
  if (old && !await old.unsubscribe()) throw new I18nError("push.registerFailed");
  const fresh = await createBrowserSubscription(() => !getDeviceSecret());
  if (fresh.endpoint === old?.endpoint || getDeviceSecret()) throw new I18nError("claim.changed");
  await registerOnServer(fresh, getUserId(), accountId);
}

export async function subscribeToPush(
  userId: string
): Promise<{ subscription: PushSubscription } & Registration> {
  const subscription = await createBrowserSubscription();
  const result = await registerOnServer(subscription, userId);
  return { subscription, ...result };
}

export async function createBrowserSubscription(canSubscribe?: () => boolean): Promise<PushSubscription> {
  const registration = await navigator.serviceWorker.ready;
  const vapidKey = await getVapidKey();
  // Permission or device identity may have changed during the key fetch.
  if (canSubscribe && !canSubscribe()) throw new DOMException("Recovery canceled", "AbortError");
  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidKey),
  });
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
export async function ensureRegistration(userId: string, existing: PushSubscription): Promise<Registration> {
  const stored = getDeviceKey();
  const pending = getStoredPending();
  // The service worker may have re-registered after an endpoint change.
  const mirrored = await idbGet<{ deviceKey?: string; deviceSecret?: string }>("registration").catch(
    () => undefined
  );
  // A stale send key in the worker mirror is harmless when the credential
  // agrees. Let the authenticated snapshot update both caches in place.
  const inSync = !mirrored?.deviceKey || mirrored.deviceKey === stored ||
    Boolean(mirrored.deviceSecret && mirrored.deviceSecret === getDeviceSecret());
  if (stored && getDeviceSecret() && !pending && inSync) return { deviceKey: stored, pending };
  if (!inSync && mirrored?.deviceSecret) setDeviceSecret(mirrored.deviceSecret);
  try {
    return await registerOnServer(existing, userId);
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
