import { I18nError } from "./i18n";
import { idbDelete, idbGet, idbSet } from "./idb";

const ENCRYPTION_KEY = "encryption-key";

export async function getEncryptionKey(): Promise<string> {
  return (await idbGet<string>(ENCRYPTION_KEY)) ?? "";
}

export async function setEncryptionKey(key: string): Promise<void> {
  await idbSet(ENCRYPTION_KEY, key);
}

export async function clearEncryptionKey(): Promise<void> {
  await idbDelete(ENCRYPTION_KEY);
}

function toBuffer(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.length));
  copy.set(bytes);
  return copy;
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function hexToBytes(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[0-9a-fA-F]+$/.test(value) || value.length % 2 !== 0) return null;
  const bytes = new Uint8Array(new ArrayBuffer(value.length / 2));
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

/**
 * Decrypt a Bark-style encrypted payload: AES-CBC, PKCS#7 padding,
 * base64 ciphertext, key/IV as 16-char strings (or 32-hex-char IV).
 */
export async function decryptMessage(
  ciphertext: string,
  ivText: string,
  keyText: string
): Promise<string> {
  const keyBytes = new TextEncoder().encode(keyText);
  if (keyBytes.length !== 16 && keyBytes.length !== 32) {
    throw new I18nError("crypto.keyLength");
  }
  const ivBytes = hexToBytes(ivText) ?? toBuffer(new TextEncoder().encode(ivText));
  if (ivBytes.length !== 16) throw new I18nError("crypto.ivLength");
  const key = await crypto.subtle.importKey("raw", toBuffer(keyBytes), "AES-CBC", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-CBC", iv: ivBytes },
    key,
    base64ToBytes(ciphertext)
  );
  return new TextDecoder().decode(plain);
}
