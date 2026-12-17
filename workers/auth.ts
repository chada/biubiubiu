import type { MiddlewareHandler } from 'hono';
import { ADMIN_SESSION_TTL_MS, getUserSession, hasUserSessionCookie, isAccountsMode, type UserSession } from './accounts';
import type { DeviceRow, Env, Scope, SendTarget } from './types';
import { getActiveApiTokenByHash, getDeviceBySecretHash, touchApiToken, touchDeviceActivity } from './store';
import { b64url, b64urlDecode, credentialsEqual, parseJsonArray, sha256Hex } from './util';

export const RATE_LIMIT_PER_MINUTE = 60;
export const SCOPES: readonly Scope[] = ['notify', 'send', 'read', 'admin'];
export const SESSION_COOKIE = 'bb_admin';
export const SESSION_TTL_MS = 12 * 3600_000;
const TOKEN_PREFIX = 'bb_';
const TOKEN_TOUCH_INTERVAL_MS = 60_000;

export interface Principal {
  kind: 'master' | 'token' | 'session' | 'user';
  scopes: readonly Scope[];
  tokenId?: string;
  userId?: string;
  ownerScope?: string;
  rateKey: string;
  sessionStartedAt?: number;
}

export type AppEnv = { Bindings: Env; Variables: { device: DeviceRow; principal: Principal; user: UserSession } };

export const isScope = (value: unknown): value is Scope => typeof value === 'string' && (SCOPES as readonly string[]).includes(value);
export const hasScope = (principal: Principal, scope: Scope) => principal.scopes.includes('admin') || principal.scopes.includes(scope) || (scope === 'notify' && principal.scopes.includes('send'));

export function getCredential(request: Request): string {
  const auth = request.headers.get('Authorization') ?? '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return request.headers.get('X-API-Key')?.trim() ?? '';
}

export const newApiToken = () => TOKEN_PREFIX + b64url(crypto.getRandomValues(new Uint8Array(32)));

let masterKeyHashCache: { key: string; hash: string } | null = null;

export async function authenticateBearer(credential: string, env: Env): Promise<Principal | null> {
  if (!credential) return null;
  const hash = await sha256Hex(credential);
  if (env.MASTER_KEY) {
    if (masterKeyHashCache?.key !== env.MASTER_KEY) masterKeyHashCache = { key: env.MASTER_KEY, hash: await sha256Hex(env.MASTER_KEY) };
    const mh = masterKeyHashCache.hash;
    let diff = hash.length ^ mh.length;
    for (let i = 0; i < hash.length && i < mh.length; i++) diff |= hash.charCodeAt(i) ^ mh.charCodeAt(i);
    if (diff === 0) return { kind: 'master', scopes: ['admin'], rateKey: hash };
  }
  if (!credential.startsWith(TOKEN_PREFIX)) return null;
  const row = await getActiveApiTokenByHash(env.DB, hash);
  if (!row || (row.owner_id && (!row.owner_exists || row.owner_banned))) return null;
  const now = Date.now();
  if (row.last_used_at === null || row.last_used_at < now - TOKEN_TOUCH_INTERVAL_MS) await touchApiToken(env.DB, row.id, now, TOKEN_TOUCH_INTERVAL_MS);
  if (row.owner_id) return { kind: 'token', scopes: ['send'], tokenId: row.id, ownerScope: row.owner_id, rateKey: hash };
  return { kind: 'token', scopes: parseJsonArray(row.scopes).filter(isScope), tokenId: row.id, rateKey: hash };
}

export async function isActiveUser(env: Env, userId: string): Promise<boolean> {
  const row = await env.DB.prepare('SELECT banned FROM users WHERE id = ?').bind(userId).first<{ banned: number | null }>();
  return row !== null && !row.banned;
}

export const scopedTarget = (target: SendTarget, principal: Principal): SendTarget =>
  principal.ownerScope ? { ...target, ownerScope: principal.ownerScope, sender: askerKey(principal) } : { ...target, sender: askerKey(principal) };

export const askerKey = (principal: Principal) =>
  principal.tokenId ? `token:${principal.tokenId}` : principal.userId ? `user:${principal.userId}` : 'master';

export const mayReadAnswer = (principal: Principal, askedBy: string | null) =>
  (askedBy !== null && askedBy === askerKey(principal)) || (hasScope(principal, 'admin') && !principal.ownerScope);

/** Generic read access never grants a send capability or another agent's answers. */
export function readableMessage<T extends import('./types').MessageRow>(principal: Principal, row: T) {
  if (hasScope(principal, 'admin')) return row;
  const own = row.asked_by && mayReadAnswer(principal, row.asked_by);
  return { ...row, asked_by: null, closed_exclude_device_id: null, replacement_scope: undefined,
    ...(own ? {} : { answer: null, answered_by: null, answered_at: null, answer_verified: 0 }) };
}

export type AuthResult = { status: 'ok'; principal: Principal } | { status: 'missing' } | { status: 'invalid' } | { status: 'csrf' } | { status: 'forbidden' };

export async function authenticate(request: Request, env: Env, { allowSession }: { allowSession: boolean }): Promise<AuthResult> {
  const credential = getCredential(request);
  if (credential) {
    const principal = await authenticateBearer(credential, env);
    return principal ? { status: 'ok', principal } : { status: 'invalid' };
  }
  if (!allowSession) return { status: 'missing' };
  const cookie = getCookie(request, SESSION_COOKIE);
  if (!cookie) return authenticateUserSession(request, env);
  if (!(await verifySessionValue(cookie, env.MASTER_KEY))) return { status: 'invalid' };
  if (!isSafeMethod(request.method) && !isSameOrigin(request)) return { status: 'csrf' };
  return {
    status: 'ok',
    principal: {
      kind: 'session', scopes: ['admin'], rateKey: await sha256Hex(cookie),
      sessionStartedAt: Number(cookie.slice(0, cookie.indexOf('.'))) - SESSION_TTL_MS,
    },
  };
}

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
      kind: 'user', scopes: ['admin'], userId: session.userId,
      rateKey: await sha256Hex(session.sessionId), sessionStartedAt: session.createdAt,
    },
  };
}

export function requireScope(scope: Scope): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const result = await authenticate(c.req.raw, c.env, { allowSession: true });
    if (result.status === 'missing') return errorResponse(401, 'Missing credentials. Pass Authorization: Bearer <API token>.');
    if (result.status === 'invalid') return authFailure(c.env, c.req.raw, 'Invalid credentials.');
    if (result.status === 'csrf') return errorResponse(403, 'Cross-origin request rejected.');
    if (result.status === 'forbidden') return errorResponse(403, 'This session cannot use the admin API.');
    if (!hasScope(result.principal, scope)) return errorResponse(403, `This credential lacks the "${scope}" scope.`);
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
let sessionKeyCache: { masterKey: string; key: CryptoKey } | null = null;

/** HMAC key derived from MASTER_KEY, so rotating MASTER_KEY ends every session. */
async function sessionKey(masterKey: string): Promise<CryptoKey> {
  if (sessionKeyCache?.masterKey === masterKey) return sessionKeyCache.key;
  const base = await crypto.subtle.importKey(
    'raw',
    encoder.encode(masterKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const derived = await crypto.subtle.sign('HMAC', base, encoder.encode('biubiubiu admin session v1'));
  const key = await crypto.subtle.importKey('raw', derived, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  sessionKeyCache = { masterKey, key };
  return key;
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

export const sessionCookie = (value: string, maxAgeSeconds: number) =>
  `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}`;

function getCookie(request: Request, name: string): string {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0 && part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return '';
}

export const isSafeMethod = (method: string) => method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
export const isSameOrigin = (request: Request) =>
  (request.headers.get('Origin') ? request.headers.get('Origin') === new URL(request.url).origin : request.headers.get('Sec-Fetch-Site') === 'same-origin');

let warnedMissingLimiter = false;

async function overLimit(limiter: RateLimit | undefined, key: string): Promise<boolean> {
  if (!limiter) {
    if (!warnedMissingLimiter) { warnedMissingLimiter = true; console.warn('Rate limiting binding is not configured; requests are not rate limited.'); }
    return false;
  }
  try { return !(await limiter.limit({ key })).success; }
  catch (err) { console.error('Rate limiter failed', err); return false; }
}

export const clientIp = (request: Request) => request.headers.get('CF-Connecting-IP') || 'unknown';
export const recordAuthFailure = (env: Env, request: Request) => overLimit(env.AUTH_LIMITER, `auth:${clientIp(request)}`);
export const authFailure = async (env: Env, request: Request, message: string) =>
  (await recordAuthFailure(env, request)) ? tooManyAuthFailures() : errorResponse(401, message);
export const tooManyAuthFailures = () => errorResponse(429, 'Too many failed authentication attempts. Try again later.');

export async function overAccountLimit(env: Env, request: Request, email?: string): Promise<boolean> {
  const checks = [overLimit(env.ACCOUNT_LIMITER, `account-ip:${clientIp(request)}`)];
  if (email) checks.push(overLimit(env.ACCOUNT_LIMITER, `account-email:${await sha256Hex(email.trim().toLowerCase())}`));
  return (await Promise.all(checks)).some(Boolean);
}
export const overRecoveryLimit = async (env: Env, email: string) =>
  overLimit(env.RECOVERY_LIMITER, `recovery:${await sha256Hex(email.trim().toLowerCase())}`);
export const accountLimitResponse = () => errorResponse(429, 'Too many sign-in attempts. Try again later.');
export const overSendLimit = (env: Env, key: string) => overLimit(env.SEND_LIMITER, `send:${key}`);

export function sendLimitResponse(): Response {
  return errorResponse(429, `Rate limit exceeded (${RATE_LIMIT_PER_MINUTE}/minute).`);
}

export function errorResponse(status: number, message: string): Response {
  return new Response(JSON.stringify({ success: false, error: message, code: status }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
