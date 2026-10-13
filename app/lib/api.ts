import { I18nError } from "./i18n";
import { storageKey } from "./storage";

/** Where older versions kept the master key in plain text; only read to migrate it away. */
const LEGACY_MASTER_KEY_STORAGE = () => storageKey("master-key");
const DEVICE_SECRET_STORAGE = () => storageKey("device-secret");

/** An API error that keeps the HTTP status, e.g. to tell a 401 from a network failure. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** The device secret issued at subscribe time; authenticates /api/me. */
export function getDeviceSecret(): string {
  if (typeof localStorage === "undefined") return "";
  return localStorage.getItem(DEVICE_SECRET_STORAGE()) ?? "";
}

export function setDeviceSecret(secret: string): void {
  localStorage.setItem(DEVICE_SECRET_STORAGE(), secret);
}

function withHeaders(init: RequestInit, authorization: string): RequestInit {
  const headers = new Headers(init.headers);
  if (authorization) headers.set("Authorization", authorization);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return { ...init, headers };
}

/** Fired when an admin call gets a 401, e.g. after the session cookie expired. */
export const ADMIN_UNAUTHORIZED_EVENT = "biubiubiu:admin-unauthorized";

async function readJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw data.error
      ? new ApiError(data.error, res.status)
      : new I18nError("common.requestFailed", { status: res.status });
  }
  return data;
}

/** Admin API call, authenticated by the HttpOnly admin session cookie. */
export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, { ...withHeaders(init, ""), credentials: "same-origin" });
  if (res.status === 401) window.dispatchEvent(new Event(ADMIN_UNAUTHORIZED_EVENT));
  return readJson<T>(res);
}

/** Whether this browser holds a valid admin session. */
export async function getAdminSession(): Promise<boolean> {
  const res = await fetch("/api/admin/session", { credentials: "same-origin" });
  const data = (await res.json().catch(() => ({}))) as { authenticated?: boolean };
  return res.ok && data.authenticated === true;
}

/** Exchanges the master key for a session cookie; the key itself is never stored. */
export async function signInAdmin(masterKey: string): Promise<void> {
  const res = await fetch("/api/admin/session", {
    ...withHeaders({ method: "POST", body: JSON.stringify({ masterKey: masterKey.trim() }) }, ""),
    credentials: "same-origin",
  });
  await readJson(res);
}

export async function signOutAdmin(): Promise<void> {
  await fetch("/api/admin/session", { method: "DELETE", credentials: "same-origin" });
}

/**
 * One-time migration: older versions stored the master key in localStorage. Exchange it
 * for a session cookie, then delete it whether or not the exchange worked.
 */
export async function migrateLegacyMasterKey(): Promise<void> {
  if (typeof localStorage === "undefined") return;
  const legacy = localStorage.getItem(LEGACY_MASTER_KEY_STORAGE());
  if (legacy === null) return;
  try {
    if (legacy.trim()) await signInAdmin(legacy);
  } catch {
    /* a stale key just means signing in again */
  } finally {
    localStorage.removeItem(LEGACY_MASTER_KEY_STORAGE());
  }
}

/** Device API call (`/api/me<path>`) with this browser's device secret. */
export async function apiMe<T>(path: string, init: RequestInit = {}): Promise<T> {
  const secret = getDeviceSecret();
  return readJson<T>(await fetch(`/api/me${path}`, withHeaders(init, secret ? `Device ${secret}` : "")));
}
