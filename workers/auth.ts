import type { DeviceRow, Env } from './types';
import { bumpRateLimit, cleanupRateLimits, getDeviceBySecretHash } from './store';
import { credentialsEqual, sha256Hex } from './util';

export const RATE_LIMIT_PER_MINUTE = 60;

export function getCredential(request: Request): string {
  const auth = request.headers.get('Authorization') ?? '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  const apiKey = request.headers.get('X-API-Key');
  if (apiKey) return apiKey.trim();
  return '';
}

/** Returns an error Response when the request lacks a valid master key, or null when OK. */
export async function requireMasterKey(request: Request, env: Env): Promise<Response | null> {
  const credential = getCredential(request);
  if (!credential) {
    return errorResponse(401, 'Missing API key. Pass Authorization: Bearer <MASTER_KEY>.');
  }
  if (!(await credentialsEqual(credential, env.MASTER_KEY))) {
    return errorResponse(401, 'Invalid API key.');
  }
  return null;
}

/**
 * Resolves `Authorization: Device <secret>` to its device, or returns a 401 Response.
 * Only the device secret is accepted here; the master key is a different credential.
 */
export async function requireDevice(request: Request, env: Env): Promise<DeviceRow | Response> {
  const auth = request.headers.get('Authorization') ?? '';
  const secret = auth.toLowerCase().startsWith('device ') ? auth.slice(7).trim() : '';
  if (!secret) {
    return errorResponse(401, 'Missing device secret. Pass Authorization: Device <secret>.');
  }
  const device = await getDeviceBySecretHash(env.DB, await sha256Hex(secret));
  if (!device) return errorResponse(401, 'Invalid device secret.');
  return device;
}

/** Sliding-minute rate limit per credential. Returns an error Response when exceeded. */
export async function enforceRateLimit(env: Env, credential: string): Promise<Response | null> {
  const windowStart = Math.floor(Date.now() / 60000) * 60000;
  const hash = await sha256Hex(credential);
  const count = await bumpRateLimit(env.DB, hash, windowStart);
  if (count > RATE_LIMIT_PER_MINUTE) {
    return errorResponse(429, `Rate limit exceeded (${RATE_LIMIT_PER_MINUTE}/minute).`);
  }
  if (windowStart % (10 * 60000) === 0) {
    // Opportunistic cleanup roughly every 10 minutes.
    await cleanupRateLimits(env.DB, windowStart - 3600_000);
  }
  return null;
}

export function errorResponse(status: number, message: string): Response {
  return new Response(JSON.stringify({ success: false, error: message, code: status }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
