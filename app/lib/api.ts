import type { ApiMe } from "./types";
import { I18nError } from "./i18n";
import { storageKey } from "./storage";

/** Where older versions kept the master key in plain text; only read to migrate it away. */
const LEGACY_MASTER_KEY_STORAGE = () => storageKey("master-key");
const DEVICE_SECRET_STORAGE = () => storageKey("device-secret");

/** An API error that keeps the HTTP status, e.g. to tell a 401 from a network failure. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Accounts mode: what the user should do, e.g. "sign_in_required" or "owned_by_other". */
    readonly reason?: string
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
  // Our errors carry `error`; Better Auth's (/api/auth/*) carry `message`.
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string; reason?: string };
  if (!res.ok) {
    const message = data.error ?? data.message;
    throw message
      ? new ApiError(message, res.status, data.reason)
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

/** The signed-in account, when the dashboard session belongs to a user account. */
export interface AdminAccount {
  email: string;
  name: string;
}

/** Whether this browser holds a valid admin session, and whose it is. */
export async function getAdminSession(): Promise<{ authenticated: boolean; account?: AdminAccount }> {
  const res = await fetch("/api/admin/session", { credentials: "same-origin" });
  const data = (await res.json().catch(() => ({}))) as { authenticated?: boolean; account?: AdminAccount };
  return { authenticated: res.ok && data.authenticated === true, account: data.account };
}

/** "master": the master key signs in to the dashboard. "accounts": users sign in with email and password. */
export type AuthMode = { mode: "master" } | { mode: "accounts"; hasUsers: boolean; emailEnabled: boolean };

export async function getAuthMode(): Promise<AuthMode> {
  return readJson<AuthMode>(await fetch("/api/account/mode", { credentials: "same-origin" }));
}

async function postJson<T>(path: string, body: unknown, authorization = ""): Promise<T> {
  const res = await fetch(path, {
    ...withHeaders({ method: "POST", body: JSON.stringify(body) }, authorization),
    credentials: "same-origin",
  });
  return readJson<T>(res);
}

/** Dashboard sign-in with an admin account; sets a 12 h HttpOnly session cookie. */
export function signInAccount(email: string, password: string): Promise<unknown> {
  return postJson("/api/account/admin-session", { email: email.trim(), password });
}

/** Creates the first admin account, authorized by the master key, and signs it in. */
export function bootstrapAdmin(input: { masterKey: string; name: string; email: string; password: string }): Promise<unknown> {
  return postJson("/api/account/bootstrap", { ...input, masterKey: input.masterKey.trim(), email: input.email.trim() });
}

export interface InviteInfo {
  email: string;
  role: "admin" | "user";
  expiresAt: number;
}

/** An invite named by the link token (from /join#token) or a typed code. */
export type InviteRef = { token: string } | { code: string };

export async function lookupInvite(ref: InviteRef): Promise<InviteInfo> {
  return (await postJson<{ invite: InviteInfo }>("/api/account/invite/lookup", ref)).invite;
}

/** Asks for a reset link; the server answers the same whether or not the account exists. */
export function requestPasswordReset(email: string): Promise<unknown> {
  return postJson("/api/account/password-reset/request", { email: email.trim() });
}

function resetAuthorization(ref: InviteRef) {
  return 'token' in ref && ref.token?.startsWith('device:') ? 'Device ' + getDeviceSecret() : '';
}

export async function lookupReset(ref: InviteRef): Promise<{ email: string; expiresAt: number }> {
  return (await postJson<{ reset: { email: string; expiresAt: number } }>("/api/account/password-reset/lookup", ref, resetAuthorization(ref))).reset;
}

/** Sets a new password from a reset link or code; signs this browser in. */
export function resetPassword(ref: InviteRef, password: string): Promise<{ passwordReset?: boolean; signedIn?: boolean; user?: { id: string; role?: string } }> {
  return postJson("/api/account/password-reset", { ...ref, password }, resetAuthorization(ref));
}

/** Creates the invited account and signs this browser in. */
export function redeemInvite(ref: InviteRef, name: string, password: string): Promise<{ user: { id: string } }> {
  return postJson("/api/account/invite/redeem", { ...ref, name: name.trim(), password });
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

// ---------------------------------------------------------------- accounts on this device (PWA)

/** Signs this browser in with an account (a 90-day PWA session). */
export function signInClient(email: string, password: string): Promise<{ user: { id: string } }> {
  return postJson("/api/auth/sign-in/email", { email: email.trim(), password, rememberMe: true });
}

export function signOutClient(): Promise<unknown> {
  return postJson("/api/auth/sign-out", {});
}

/** Ends every session of this account, this one included. */
export function signOutEverywhere(): Promise<unknown> {
  return postJson("/api/auth/revoke-sessions", {});
}

/** Changes the password and signs out the account's other sessions. */
export function changePassword(currentPassword: string, newPassword: string): Promise<unknown> {
  return postJson("/api/auth/change-password", { currentPassword, newPassword, revokeOtherSessions: true });
}

/** Confirm the signed-in account and installation before first claim or retirement. */
export async function claimThisDevice(releaseForReplacement = false, confirmed?: ApiMe, expectedAccountId = confirmed?.account?.userId): Promise<{ claimed: boolean }> {
  const secret = getDeviceSecret();
  // An automatic ownerless claim can read a snapshot. Retirement must use the one
  // the user actually confirmed, never authorize a new target here.
  if (releaseForReplacement && !confirmed) throw new I18nError("claim.refreshRequired");
  const device = confirmed ?? (await apiMe<{ device: ApiMe }>("")).device;
  if (!device.account?.userId || !Number.isSafeInteger(device.claimVersion)) throw new I18nError("claim.refreshRequired");
  if (secret !== getDeviceSecret()) throw new I18nError("claim.changed");
  const expectation = {
    expectedAccountId: expectedAccountId ?? device.account.userId,
    expectedDeviceId: device.id,
    expectedClaimVersion: device.claimVersion,
  };
  const res = await fetch("/api/account/devices/claim", {
    ...withHeaders({ method: "POST", body: JSON.stringify({ releaseForReplacement, ...expectation }) }, secret ? `Device ${secret}` : ""),
    credentials: "same-origin",
  });
  const result = await readJson<{ claimed: boolean; released?: boolean }>(res);
  if (releaseForReplacement) {
    if (!result.released || getDeviceSecret() !== secret) throw new I18nError("claim.changed");
  }
  return result;
}

/** The signed-in account's devices. */
export async function accountJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  return readJson<T>(await fetch(`/api/account${path}`, { ...withHeaders(init, ""), credentials: "same-origin" }));
}
