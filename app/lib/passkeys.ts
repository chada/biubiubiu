import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { accountJson, apiJson, apiMe } from "./api";

/** A passkey as the server lists it. `ownerEmail` only in the accounts-mode admin list. */
export interface Passkey {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
  owner?: string;
  ownerEmail?: string | null;
}

/** Whose passkeys: the dashboard's (operator or admin) or the signed-in account's (PWA). */
export type PasskeyScope = "admin" | "account";

const webauthn = () => import("@simplewebauthn/browser");

/** False on browsers (or insecure origins) without WebAuthn. */
export async function passkeysSupported(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  return (await webauthn()).browserSupportsWebAuthn();
}

/** The user closed or cancelled the system passkey sheet: nothing to report. */
export function isPasskeyCancel(err: unknown): boolean {
  const names = [err, (err as { cause?: unknown } | null)?.cause].map((e) => (e as { name?: string } | null)?.name);
  return names.includes("NotAllowedError") || names.includes("AbortError");
}

function call<T>(scope: PasskeyScope, path: string, init?: RequestInit): Promise<T> {
  return scope === "admin" ? apiJson<T>(`/api/admin/passkeys${path}`, init) : accountJson<T>(`/passkeys${path}`, init);
}

export async function listPasskeys(scope: PasskeyScope): Promise<Passkey[]> {
  return (await call<{ passkeys: Passkey[] }>(scope, "")).passkeys;
}

export async function deletePasskey(scope: PasskeyScope, id: string): Promise<void> {
  await call(scope, `/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** A label for a new passkey, from the platform this browser runs on. */
function platformLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Mac OS X/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  if (/CrOS/.test(ua)) return "Chromebook";
  if (/Linux/.test(ua)) return "Linux";
  return "Passkey";
}

/** Creates a passkey on this device and enrolls it. Throws on failure, including cancel. */
export async function enrollPasskey(scope: PasskeyScope): Promise<Passkey> {
  const { options } = await call<{ options: PublicKeyCredentialCreationOptionsJSON }>(scope, "/register/options", {
    method: "POST",
    body: "{}",
  });
  const response = await (await webauthn()).startRegistration({ optionsJSON: options });
  const { passkey } = await call<{ passkey: Passkey }>(scope, "/register", {
    method: "POST",
    body: JSON.stringify({ response, name: platformLabel() }),
  });
  return passkey;
}

/**
 * Signs the server's challenge for this one answer with the user's passkey. The answer body
 * (`{choice}` or `{text}`) must be sent again, unchanged, with the returned assertion.
 */
export async function confirmAnswer(
  messageId: string,
  answer: { choice: string } | { text: string },
  isCurrent: () => boolean | Promise<boolean> = () => true
): Promise<AuthenticationResponseJSON> {
  const { options } = await apiMe<{ options: PublicKeyCredentialRequestOptionsJSON }>(
    `/messages/${encodeURIComponent(messageId)}/answer/challenge`,
    { method: "POST", body: JSON.stringify(answer) }
  );
  const browser = await webauthn();
  if (!(await isCurrent())) throw new DOMException("The answer view changed", "AbortError");
  return browser.startAuthentication({ optionsJSON: options });
}
