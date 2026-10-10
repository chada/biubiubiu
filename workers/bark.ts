import { enforceRateLimit, getCredential, requireMasterKey } from './auth';
import { deliverMessage } from './deliver';
import type { Env, MessageInput, SendTarget } from './types';
import { getDeviceByKey } from './store';
import { isTrue, normalizeLevel, toInt } from './util';

export interface BarkPathInfo {
  kind: 'device' | 'push';
  deviceKey?: string;
  pathTitle?: string;
  pathSubtitle?: string;
  pathBody?: string;
}

const DEVICE_KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const RESERVED = new Set([
  'api',
  'mcp',
  'messages',
  'send',
  'devices',
  'settings',
  'activity',
  'alerts',
  'push',
  'assets',
  'favicon.ico',
  'manifest.json',
  'sw.js',
]);

/** Parses Bark-style push paths: /:key/:body, /:key/:title/:body, /:key/:title/:subtitle/:body, /push */
export function parseBarkPath(pathname: string): BarkPathInfo | null {
  let segments: string[];
  try {
    segments = pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
  } catch {
    return null;
  }
  if (segments.length === 0) return null;
  const first = segments[0];
  if (first === 'push' && segments.length === 1) return { kind: 'push' };
  if (RESERVED.has(first) || first.includes('.')) return null;
  if (segments.length > 4 || !DEVICE_KEY_PATTERN.test(first)) return null;
  return {
    kind: 'device',
    deviceKey: first,
    pathTitle: segments.length >= 3 ? segments[1] : undefined,
    pathSubtitle: segments.length === 4 ? segments[2] : undefined,
    pathBody: segments.length >= 2 ? segments[segments.length - 1] : undefined,
  };
}

type ScalarParams = Record<string, string>;
type RawParams = ScalarParams & { device_keys?: string[] };

async function readBodyParams(request: Request): Promise<RawParams> {
  const contentType = request.headers.get('Content-Type') ?? '';
  const params: RawParams = {};
  try {
    if (contentType.includes('application/json')) {
      const body = (await request.json()) as Record<string, unknown>;
      for (const [key, value] of Object.entries(body)) {
        if (key === 'device_keys' && Array.isArray(value)) {
          params.device_keys = value.map((v) => String(v));
        } else if (value !== null && value !== undefined && typeof value !== 'object') {
          params[key] = String(value);
        }
      }
    } else if (
      contentType.includes('application/x-www-form-urlencoded') ||
      contentType.includes('multipart/form-data')
    ) {
      const form = await request.formData();
      for (const [key, value] of form.entries()) {
        if (typeof value === 'string') params[key] = value;
      }
    }
  } catch {
    // Ignore malformed bodies; path/query params may still carry data.
  }
  return params;
}

async function collectParams(request: Request, url: URL): Promise<RawParams> {
  const params: RawParams = {};
  for (const [key, value] of url.searchParams.entries()) params[key] = value;
  if (request.method === 'POST') {
    const bodyParams = await readBodyParams(request);
    for (const [key, value] of Object.entries(bodyParams)) {
      if (typeof value === 'string') params[key] = value;
      else if (key === 'device_keys' && Array.isArray(value)) params.device_keys = value;
    }
  }
  return params;
}

export function normalizeBarkInput(params: RawParams, path: BarkPathInfo): MessageInput {
  const markdownRaw = params.markdown;
  const title = path.pathTitle ?? params.title ?? '';
  const subtitle = path.pathSubtitle ?? params.subtitle ?? '';
  const body = markdownRaw !== undefined ? markdownRaw : (path.pathBody ?? params.body ?? '');
  return {
    title: title.trim(),
    subtitle: subtitle.trim(),
    body,
    markdown: markdownRaw !== undefined,
    url: params.url || undefined,
    group: (params.group || 'default').trim() || 'default',
    icon: params.icon || undefined,
    image: params.image || undefined,
    level: normalizeLevel(params.level),
    badge: toInt(params.badge),
    copy: params.copy || undefined,
    action: params.action || undefined,
    notifId: params.id !== undefined && params.id !== '' ? params.id : undefined,
    isArchive: params.isArchive === undefined ? true : params.isArchive === '1',
    ttl: toInt(params.ttl),
    ciphertext: params.ciphertext || undefined,
    iv: params.iv ?? undefined,
    delete: isTrue(params.delete),
  };
}

export function barkEnvelope(
  code: number,
  message: string,
  data?: unknown,
  status = 200
): Response {
  return new Response(
    JSON.stringify({ code, message, timestamp: Date.now(), ...(data ? { data } : {}) }),
    { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
  );
}

/** Handles Bark-compatible GET/POST /:key/... and POST /push. Returns null when the path is not a push request. */
export async function handleBarkRequest(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const path = parseBarkPath(url.pathname);
  if (!path) return null;
  if (request.method !== 'GET' && request.method !== 'POST') {
    return barkEnvelope(405, 'method not allowed', undefined, 405);
  }

  const params = await collectParams(request, url);

  if (path.kind === 'push') {
    const deviceKeys =
      params.device_keys && params.device_keys.length > 0 ? params.device_keys : undefined;
    const singleKey = params.device_key && params.device_key !== '' ? params.device_key : undefined;

    let credential: string;
    let target: SendTarget;
    if (deviceKeys) {
      const authError = await requireMasterKey(request, env);
      if (authError) return barkEnvelope(401, 'device_keys requires the master key', undefined, 401);
      credential = getCredential(request) || 'master';
      target = { deviceKeys };
    } else if (singleKey) {
      const device = await getDeviceByKey(env.DB, singleKey);
      if (!device || device.disabled) return barkEnvelope(404, 'device not found', undefined, 404);
      credential = singleKey;
      target = { deviceKeys: [singleKey] };
    } else {
      return barkEnvelope(400, 'missing device_key or device_keys', undefined, 400);
    }

    const limited = await enforceRateLimit(env, credential);
    if (limited) return barkEnvelope(429, 'rate limit exceeded', undefined, 429);

    const input = normalizeBarkInput(params, path);
    const result = await deliverMessage(env, input, target);
    return barkEnvelope(200, 'success', result);
  }

  const deviceKey = path.deviceKey!;
  const device = await getDeviceByKey(env.DB, deviceKey);
  if (!device || device.disabled) return barkEnvelope(404, 'device not found', undefined, 404);

  const limited = await enforceRateLimit(env, deviceKey);
  if (limited) return barkEnvelope(429, 'rate limit exceeded', undefined, 429);

  const input = normalizeBarkInput(params, path);
  const result = await deliverMessage(env, input, { deviceKeys: [deviceKey] });
  return barkEnvelope(200, 'success', result);
}
