import type { MessageLevel } from './types';

/**
 * Id for a new device row, derived from its push endpoint. Rows created before this
 * scheme keep their old (truncated base64) ids; lookups go by endpoint, not by id.
 */
export async function endpointHashId(endpoint: string): Promise<string> {
  return (await sha256Hex(endpoint)).slice(0, 32);
}

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** 43-char random secret that lets a device rebind itself to a new endpoint. */
export function randomDeviceSecret(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(32)));
}

/** 22-char random key, same shape as Bark device keys. */
export function randomDeviceKey(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(16)));
}

const TEXT_ENCODER = new TextEncoder();

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time-ish credential comparison (both sides are hashed first). */
export async function credentialsEqual(a: string, b: string): Promise<boolean> {
  if (!a || !b) return false;
  const [ha, hb] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  let diff = ha.length ^ hb.length;
  for (let i = 0; i < ha.length && i < hb.length; i++) diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return diff === 0;
}

export function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function parseJsonArray(raw: string | null | undefined): string[] {
  const value = safeJson<unknown>(raw, []);
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

export function toInt(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

export function isTrue(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

/** Accepts ISO strings, unix seconds, unix milliseconds, or numeric strings. */
export function parseTime(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  const str = String(value).trim();
  if (/^\d+$/.test(str)) {
    const n = Number.parseInt(str, 10);
    return n < 1e12 ? n * 1000 : n;
  }
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) ? parsed : null;
}

export function normalizeLevel(value: unknown): MessageLevel {
  switch (String(value ?? '').toLowerCase()) {
    case 'timesensitive':
    case 'time-sensitive':
      return 'timeSensitive';
    case 'passive':
      return 'passive';
    case 'critical':
      return 'critical';
    default:
      return 'active';
  }
}

/** Web Push Urgency header mapping (best effort; iOS does not change system UI). */
export function urgencyForLevel(level: MessageLevel): 'very-low' | 'low' | 'normal' | 'high' {
  switch (level) {
    case 'passive':
      return 'low';
    case 'timeSensitive':
    case 'critical':
      return 'high';
    default:
      return 'normal';
  }
}

export const MAX_PUSH_TTL = 24 * 60 * 60; // pushforge caps VAPID JWT exp at 24h

export function pushTtlSeconds(messageTtl: number | undefined): number {
  if (!messageTtl || messageTtl <= 0) return MAX_PUSH_TTL;
  return Math.min(Math.max(messageTtl, 60), MAX_PUSH_TTL);
}

/**
 * The Web Push Topic for a notification id: always a 32-char hash. RFC 8030 makes the topic
 * base64url, and Apple rejects one that does not decode (any length of 4n+1, e.g.
 * "biubiubiu-dogfood") with 400 BadWebPushTopic, so ids are never passed through as-is.
 */
export async function topicForId(id: string): Promise<string> {
  return (await sha256Hex(id)).slice(0, 32);
}

export function truncate(value: string, max = 500): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export function utf8Length(value: string): number {
  return TEXT_ENCODER.encode(value).byteLength;
}

/** Runs `fn` over `items` with at most `limit` calls in flight; results keep input order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(limit, 1), items.length) }, worker));
  return results;
}

/** Parses a Retry-After header (delay seconds or HTTP date) into milliseconds; null when absent or invalid. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const str = value.trim();
  if (/^\d+$/.test(str)) return Number.parseInt(str, 10) * 1000;
  const date = Date.parse(str);
  return Number.isFinite(date) ? Math.max(date - now, 0) : null;
}

/** `group` (the first of `groups`) is kept for clients written before devices could be in several groups. */
export function groupFields(groups: string[]): { group: string; groups: string[] } {
  return { group: groups[0] ?? '', groups };
}
