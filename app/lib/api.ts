import { I18nError } from "./i18n";
import { storageKey } from "./storage";

const MASTER_KEY_STORAGE = () => storageKey("master-key");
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

export function getMasterKey(): string {
  if (typeof localStorage === "undefined") return "";
  return localStorage.getItem(MASTER_KEY_STORAGE()) ?? "";
}

export function setMasterKey(key: string): void {
  localStorage.setItem(MASTER_KEY_STORAGE(), key.trim());
}

export function clearMasterKey(): void {
  localStorage.removeItem(MASTER_KEY_STORAGE());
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

async function readJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw data.error
      ? new ApiError(data.error, res.status)
      : new I18nError("common.requestFailed", { status: res.status });
  }
  return data;
}

/** Admin API call with the master key. */
export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const key = getMasterKey();
  return readJson<T>(await fetch(path, withHeaders(init, key ? `Bearer ${key}` : "")));
}

/** Device API call (`/api/me<path>`) with this browser's device secret. */
export async function apiMe<T>(path: string, init: RequestInit = {}): Promise<T> {
  const secret = getDeviceSecret();
  return readJson<T>(await fetch(`/api/me${path}`, withHeaders(init, secret ? `Device ${secret}` : "")));
}
