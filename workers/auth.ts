import type { MiddlewareHandler } from 'hono';
import { ADMIN_SESSION_TTL_MS, getUserSession, hasUserSessionCookie, isAccountsMode, type UserSession } from './accounts';
import type { DeviceRow, Env, Scope, SendTarget } from './types';
import { getActiveApiTokenByHash, getDeviceBySecretHash, touchApiToken, touchDeviceActivity } from './store';
import { b64url, b64urlDecode, credentialsEqual, parseJsonArray, sha256Hex } from './util';

/** SEND_LIMITER's limit; keep in sync with wrangler.jsonc. */
export const RATE_LIMIT_PER_MINUTE = 60;

export const SCOPES: readonly Scope[] = ['send', 'read', 'admin'];

export const SESSION_COOKIE = 'bb_admin';
export const SESSION_TTL_MS = 12 * 3600_000;

const TOKEN_PREFIX = 'bb_';
/** last_used_at is written at most this often per token. */
const TOKEN_TOUCH_INTERVAL_MS = 60_000;

/** Who made a request and what it may do. */
export interface Principal {
  /** session: the master-key admin cookie; user: an account's admin session (accounts mode). */
  kind: 'master' | 'token' | 'session' | 'user';
  scopes: readonly Scope[];
  tokenId?: string;
  userId?: string;
  /** A personal token's account: its sends reach only that account's devices. */
  ownerScope?: string;
  /** sha256 of the credential: the SEND_LIMITER key, never the credential itself. */
  rateKey: string;
  /** Sessions only: when the admin signed in, for actions that need a fresh sign-in. */
  sessionStartedAt?: number;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { device: DeviceRow; principal: Principal; user: UserSession };
};

export function isScope(value: unknown): value is Scope {
  return typeof value === 'string' && (SCOPES as readonly string[]).includes(value);
}

/** `admin` implies every other scope. */
export function hasScope(principal: Principal, scope: Scope): boolean {
  return principal.scopes.includes('admin') || principal.scopes.includes(scope);
}

/** `Authorization: Bearer <credential>` or `X-API-Key: <credential>`. */
export function getCredential(request: Request): string {
  const auth = request.headers.get('Authorization') ?? '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  const apiKey = request.headers.get('X-API-Key');
  if (apiKey) return apiKey.trim();
  return '';
}

/** A new plain API token: "bb_" + 32 random bytes in base64url. */
export function newApiToken(): string {
  return TOKEN_PREFIX + b64url(crypto.getRandomValues(new Uint8Array(32)));
}

/** Resolves a Bearer credential: MASTER_KEY (full admin) or an active API token. */
export async function authenticateBearer(credential: string, env: Env): Promise<Principal | null> {
  if (!credential) return null;
  if (await credentialsEqual(credential, env.MASTER_KEY)) {
    return { kind: 'master', scopes: ['admin'], rateKey: await sha256Hex(credential) };
  }
  if (!credential.startsWith(TOKEN_PREFIX)) return null;
  const hash = await sha256Hex(credential);
  const row = await getActiveApiTokenByHash(env.DB, hash);
  if (!row) return null;
  // A personal token works only while its account does (deleting the account deletes it).
  if (row.owner_id && !(await isActiveUser(env, row.owner_id))) return null;
  const now = Date.now();
  if (row.last_used_at === null || row.last_used_at < now - TOKEN_TOUCH_INTERVAL_MS) {
    await touchApiToken(env.DB, row.id, now, TOKEN_TOUCH_INTERVAL_MS);
  }
  if (row.owner_id) {
    // Personal tokens can only send, whatever the row says.
    return { kind: 'token', scopes: ['send'], tokenId: row.id, ownerScope: row.owner_id, rateKey: hash };
  }
  return { kind: 'token', scopes: parseJsonArray(row.scopes).filter(isScope), tokenId: row.id, rateKey: hash };
}

/** True while the account exists and is not disabled. */
export async function isActiveUser(env: Env, userId: string): Promise<boolean> {
  const row = await env.DB.prepare('SELECT banned FROM users WHERE id = ?').bind(userId).first<{ banned: number | null }>();
  return row !== null && !row.banned;
}

/** The send target a principal may use: a personal token's is narrowed to its account's devices. */
export function scopedTarget(target: SendTarget, principal: Principal): SendTarget {
  return principal.ownerScope ? { ...target, ownerScope: principal.ownerScope } : target;
}

/**
 * Who a question belongs to: the API token or account that asked. The master key and
 * master-key sessions share one key, since they are the same admin.
 */
export function askerKey(principal: Principal): string {
  if (principal.tokenId) return `token:${principal.tokenId}`;
  if (principal.userId) return `user:${principal.userId}`;
  return 'master';
}

/** The asker reads its own answers; an instance admin (not a personal token) reads any. */
export function mayReadAnswer(principal: Principal, askedBy: string | null): boolean {
  if (askedBy !== null && askedBy === askerKey(principal)) return true;
  return hasScope(principal, 'admin') && !principal.ownerScope;
}

export type AuthResult =
  | { status: 'ok'; principal: Principal }
  | { status: 'missing' }
  | { status: 'invalid' }
  | { status: 'csrf' }
  /** A valid account session that may not use the admin API (a PWA session, or not an admin). */
  | { status: 'forbidden' };

/**
 * Authenticates a Bearer credential, or else (when `allowSession`) the master-key admin
 * cookie or, in accounts mode, an account's admin session. A Bearer header always wins.
 */
export async function authenticate(
  request: Request,
  env: Env,
  { allowSession }: { allowSession: boolean }
): Promise<AuthResult> {
  const credential = getCredential(request);
  if (credential) {
    const principal = await authenticateBearer(credential, env);
    return principal ? { status: 'ok', principal } : { status: 'invalid' };
  }
  if (!allowSession) return { status: 'missing' };
  const cookie = getCookie(request, SESSION_COOKIE);
  if (!cookie) return authenticateUserSession(request, env);
  if (!(await verifySessionValue(cookie, env.MASTER_KEY))) return { status: 'invalid' };
  // The cookie rides along automatically, so unsafe requests must prove they are same-origin.
  if (!isSafeMethod(request.method) && !isSameOrigin(request)) return { status: 'csrf' };
  return {
    status: 'ok',
    principal: {
      kind: 'session',
      scopes: ['admin'],
      rateKey: await sha256Hex(cookie),
      sessionStartedAt: Number(cookie.slice(0, cookie.indexOf('.'))) - SESSION_TTL_MS,
    },
  };
}

/**
 * An account's dashboard session: kind 'admin', role 'admin', and younger than 12 h.
 * PWA sessions (kind 'client') never reach the admin API, whatever the user's role.
 */
async function authenticateUserSession(request: Request, env: Env): Promise<AuthResult> {
  if (!isAccountsMode(env) || !hasUserSessionCookie(request)) return { status: 'missing' };
  const session = await getUserSession(env, request);
  if (!session) return { status: 'invalid' };
  if (!isSafeMethod(request.method) && !isSameOrigin(request)) return { status: 'csrf' };
  if (session.kind !== 'admin' || session.role !== 'admin') return { status: 'forbidden' };
  if (Date.now() - session.createdAt > ADMIN_SESSION_TTL_MS) return { status: 'invalid' };
  return {
    status: 'ok',
    principal: {
      kind: 'user',
      scopes: ['admin'],
      userId: session.userId,
      rateKey: await sha256Hex(session.sessionId),
      sessionStartedAt: session.createdAt,
    },
  };
}

/**
 * Route guard for /api/*: a Bearer master key or API token, or the admin session cookie,
 * holding `scope`. Failed credentials count against AUTH_LIMITER.
 */
export function requireScope(scope: Scope): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const result = await authenticate(c.req.raw, c.env, { allowSession: true });
    if (result.status === 'missing') {
      return errorResponse(401, 'Missing credentials. Pass Authorization: Bearer <API token>.');
    }
    if (result.status === 'invalid') return authFailure(c.env, c.req.raw, 'Invalid credentials.');
    if (result.status === 'csrf') return errorResponse(403, 'Cross-origin request rejected.');
    if (result.status === 'forbidden') return errorResponse(403, 'This session cannot use the admin API.');
    if (!hasScope(result.principal, scope)) {
      return errorResponse(403, `This credential lacks the "${scope}" scope.`);
    }
    c.set('principal', result.principal);
    await next();
  };
}

/**
 * Resolves `Authorization: Device <secret>` to its device, or returns a 401 Response.
 * Only the device secret is accepted here; admin credentials (Bearer, session cookie) are not.
 */
export async function requireDevice(request: Request, env: Env): Promise<DeviceRow | Response> {
  const auth = request.headers.get('Authorization') ?? '';
  const secret = auth.toLowerCase().startsWith('device ') ? auth.slice(7).trim() : '';
  if (!secret) {
    return errorResponse(401, 'Missing device secret. Pass Authorization: Device <secret>.');
  }
  const device = await getDeviceBySecretHash(env.DB, await sha256Hex(secret));
  if (!device) return authFailure(env, request, 'Invalid device secret.');
  // Only the device holds its secret, so this is the device's own activity.
  await touchDeviceActivity(env.DB, device);
  return device;
}

// ---------------------------------------------------------------- admin session cookie

const encoder = new TextEncoder();

/** HMAC key derived from MASTER_KEY, so rotating MASTER_KEY ends every session. */
async function sessionKey(masterKey: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    'raw',
    encoder.encode(masterKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const derived = await crypto.subtle.sign('HMAC', base, encoder.encode('biubiubiu admin session v1'));
  return crypto.subtle.importKey('raw', derived, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

/** Stateless cookie value: `<expiresAtMs>.<base64url HMAC-SHA256(expiresAtMs)>`. */
export async function createSessionValue(masterKey: string, now = Date.now()): Promise<string> {
  const expiresAt = String(now + SESSION_TTL_MS);
  const signature = await crypto.subtle.sign('HMAC', await sessionKey(masterKey), encoder.encode(expiresAt));
  return `${expiresAt}.${b64url(new Uint8Array(signature))}`;
}

export async function verifySessionValue(value: string, masterKey: string, now = Date.now()): Promise<boolean> {
  if (!masterKey) return false;
  const match = /^(\d{1,16})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!match || Number(match[1]) <= now) return false;
  // crypto.subtle.verify compares the MAC in constant time.
  return crypto.subtle.verify(
    'HMAC',
    await sessionKey(masterKey),
    b64urlDecode(match[2]),
    encoder.encode(match[1])
  );
}

export function sessionCookie(value: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}`;
}

function getCookie(request: Request, name: string): string {
  const header = request.headers.get('Cookie') ?? '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return '';
}

export function isSafeMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
}

/** `Origin` must equal the request origin; without it, `Sec-Fetch-Site: same-origin` will do. */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get('Origin');
  if (origin) return origin === new URL(request.url).origin;
  return request.headers.get('Sec-Fetch-Site') === 'same-origin';
}

// ---------------------------------------------------------------- rate limiting

let warnedMissingLimiter = false;

/** True when `key` is over the limit. A missing or failing binding allows the request. */
async function overLimit(limiter: RateLimit | undefined, key: string): Promise<boolean> {
  if (!limiter) {
    if (!warnedMissingLimiter) {
      warnedMissingLimiter = true;
      console.warn('Rate limiting binding is not configured; requests are not rate limited.');
    }
    return false;
  }
  try {
    const { success } = await limiter.limit({ key });
    return !success;
  } catch (err) {
    console.error('Rate limiter failed', err);
    return false;
  }
}

export function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}

/** Counts a failed credential check against the client IP; true when the IP is now limited. */
export function recordAuthFailure(env: Env, request: Request): Promise<boolean> {
  return overLimit(env.AUTH_LIMITER, `auth:${clientIp(request)}`);
}

/** 401 with `message`, or 429 once this IP has failed too often. */
export async function authFailure(env: Env, request: Request, message: string): Promise<Response> {
  if (await recordAuthFailure(env, request)) return tooManyAuthFailures();
  return errorResponse(401, message);
}

export function tooManyAuthFailures(): Response {
  return errorResponse(429, 'Too many failed authentication attempts. Try again later.');
}

/**
 * Counts an account credential attempt (sign-in, bootstrap, invite redemption) against the
 * client IP and, when given, the email. Every attempt counts, not only failures: each one
 * costs a password hash. True when either key is over ACCOUNT_LIMITER.
 */
export async function overAccountLimit(env: Env, request: Request, email?: string): Promise<boolean> {
  const checks = [overLimit(env.ACCOUNT_LIMITER, `account-ip:${clientIp(request)}`)];
  if (email) checks.push(overLimit(env.ACCOUNT_LIMITER, `account-email:${await sha256Hex(email.trim().toLowerCase())}`));
  return (await Promise.all(checks)).some(Boolean);
}

/** True when this email asked for too many password resets (RECOVERY_LIMITER). */
export async function overRecoveryLimit(env: Env, email: string): Promise<boolean> {
  return overLimit(env.RECOVERY_LIMITER, `recovery:${await sha256Hex(email.trim().toLowerCase())}`);
}

export function accountLimitResponse(): Response {
  return errorResponse(429, 'Too many sign-in attempts. Try again later.');
}

/** True when the sender identified by `key` exceeded RATE_LIMIT_PER_MINUTE. */
export function overSendLimit(env: Env, key: string): Promise<boolean> {
  return overLimit(env.SEND_LIMITER, `send:${key}`);
}

export function sendLimitResponse(): Response {
  return errorResponse(429, `Rate limit exceeded (${RATE_LIMIT_PER_MINUTE}/minute).`);
}

export function errorResponse(status: number, message: string): Response {
  return new Response(JSON.stringify({ success: false, error: message, code: status }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
