import { authenticateBearer, getCredential, hasScope, overSendLimit, recordAuthFailure, scopedTarget } from './auth';
import { deliverMessage } from './deliver';
import { isEmptyMessage, normalizeMessage, passkeyRequirementError } from './message';
import type { Env, MessageInput, SendTarget } from './types';
import { getDeviceByKey } from './store';
import { isNtfyPublish, ntfyJsonParams, ntfyTextParams } from './ntfy';
import { TEMPLATE_NAMES, applyTemplate, isTemplateName, readWebhookPayload } from './templates';

export interface BarkPathInfo {
  kind: 'device' | 'push';
  deviceKey?: string;
  pathTitle?: string;
  pathSubtitle?: string;
  pathBody?: string;
}

const DEVICE_KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
// First path segments that belong to the app or API, never to a device key.
const RESERVED = new Set([
  'api',
  'admin',
  'me',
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

/**
 * Bark path segments (title/subtitle/body) override the same params; a `markdown` param still replaces the body.
 * Like Bark, a push with no title, subtitle or body is sent with the body "Empty Message" rather than rejected.
 */
function barkMessage(params: RawParams, path: BarkPathInfo): MessageInput {
  const input = normalizeMessage({
    ...params,
    title: path.pathTitle ?? params.title,
    subtitle: path.pathSubtitle ?? params.subtitle,
    body: path.pathBody ?? params.body,
  });
  return isEmptyMessage(input) ? { ...input, body: 'Empty Message' } : input;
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

const RATE_LIMITED = () => barkEnvelope(429, 'rate limit exceeded', undefined, 429);

/** 404 for an unknown (or disabled) device key; repeated misses from one IP become 429. */
async function deviceNotFound(env: Env, request: Request): Promise<Response> {
  if (await recordAuthFailure(env, request)) return RATE_LIMITED();
  return barkEnvelope(404, 'device not found', undefined, 404);
}

/** Handles Bark-compatible GET/POST /:key/... and POST /push. Returns null when the path is not a push request. */
export async function handleBarkRequest(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname === '/' && request.method === 'POST' && isJson(request)) {
    // ntfy's JSON publish: {"topic": "<deviceKey>", "message": …}
    const publish = await ntfyJsonParams(request);
    if (!publish) return barkEnvelope(400, 'missing topic (a device key)', undefined, 400);
    return sendToDevice(request, env, publish.topic, publish.params);
  }
  const path = parseBarkPath(url.pathname);
  if (!path) return null;
  if (request.method !== 'GET' && request.method !== 'POST') {
    return barkEnvelope(405, 'method not allowed', undefined, 405);
  }

  const template = url.searchParams.get('template');
  if (template !== null) return handleTemplatedRequest(request, env, url, path, template);
  if (path.kind === 'device' && request.method === 'POST' && (await isNtfyPublish(request, url))) {
    if (path.pathTitle !== undefined || path.pathBody !== undefined) {
      return barkEnvelope(400, 'a plain-text body goes to /:deviceKey alone', undefined, 400);
    }
    return sendToDevice(request, env, path.deviceKey!, await ntfyTextParams(request, url));
  }

  const params = await collectParams(request, url);

  if (path.kind === 'push') {
    const deviceKeys =
      params.device_keys && params.device_keys.length > 0 ? params.device_keys : undefined;
    const singleKey = params.device_key && params.device_key !== '' ? params.device_key : undefined;

    let rateKey: string;
    let target: SendTarget;
    if (deviceKeys) {
      // Bark routes take a Bearer credential only; the admin session cookie is for /api/*.
      const credential = getCredential(request);
      const principal = credential ? await authenticateBearer(credential, env) : null;
      if (!principal) {
        if (credential && (await recordAuthFailure(env, request))) return RATE_LIMITED();
        return barkEnvelope(401, 'device_keys requires an API token with the send scope', undefined, 401);
      }
      if (!hasScope(principal, 'send')) {
        return barkEnvelope(403, 'device_keys requires an API token with the send scope', undefined, 403);
      }
      rateKey = principal.rateKey;
      target = scopedTarget({ deviceKeys }, principal);
    } else if (singleKey) {
      const device = await getDeviceByKey(env.DB, singleKey);
      if (!device || device.disabled) return deviceNotFound(env, request);
      rateKey = `device:${singleKey}`;
      target = { deviceKeys: [singleKey] };
    } else {
      return barkEnvelope(400, 'missing device_key or device_keys', undefined, 400);
    }

    if (await overSendLimit(env, rateKey)) return RATE_LIMITED();

    const input = barkMessage(params, path);
    if (input.retry) input.rateKey = rateKey;
    const passkeyError = passkeyRequirementError(params.requirePasskey, input);
    if (passkeyError) return barkEnvelope(400, passkeyError, undefined, 400);
    const result = await deliverMessage(env, input, target);
    return barkEnvelope(200, 'success', result);
  }

  const deviceKey = path.deviceKey!;
  const device = await getDeviceByKey(env.DB, deviceKey);
  if (!device || device.disabled) return deviceNotFound(env, request);

  if (await overSendLimit(env, `device:${deviceKey}`)) return RATE_LIMITED();

  const input = barkMessage(params, path);
  if (input.retry) input.rateKey = `device:${deviceKey}`;
  const passkeyError = passkeyRequirementError(params.requirePasskey, input);
  if (passkeyError) return barkEnvelope(400, passkeyError, undefined, 400);
  const result = await deliverMessage(env, input, { deviceKeys: [deviceKey] });
  return barkEnvelope(200, 'success', result);
}

/**
 * POST /:deviceKey?template=<name>: a third-party webhook body mapped by a template. The device
 * key in the URL is the credential, so services that can't set headers (GitHub) work as-is.
 * Message params come only from the template and the query, never from the webhook's own fields.
 */
async function handleTemplatedRequest(
  request: Request,
  env: Env,
  url: URL,
  path: BarkPathInfo,
  template: string
): Promise<Response> {
  if (path.kind !== 'device') return barkEnvelope(400, 'template works on /:deviceKey and /api/send', undefined, 400);
  if (request.method !== 'POST') return barkEnvelope(405, 'template needs a POST', undefined, 405);
  if (!isTemplateName(template)) {
    return barkEnvelope(400, `unknown template; one of ${TEMPLATE_NAMES.join(', ')}`, undefined, 400);
  }

  const payload = await readWebhookPayload(request);
  if (!payload) return barkEnvelope(400, 'template needs a JSON object body', undefined, 400);
  const query = Object.fromEntries(url.searchParams);
  const params = applyTemplate(template, payload, request.headers, {
    ...query,
    ...(path.pathTitle !== undefined && { title: path.pathTitle }),
    ...(path.pathSubtitle !== undefined && { subtitle: path.pathSubtitle }),
    ...(path.pathBody !== undefined && { body: path.pathBody }),
  });
  return sendToDevice(request, env, path.deviceKey!, params);
}

function isJson(request: Request): boolean {
  return (request.headers.get('Content-Type') ?? '').includes('application/json');
}

/** Sends message params to one device whose key is the credential (templates and ntfy-style publishing). */
async function sendToDevice(request: Request, env: Env, deviceKey: string, params: Record<string, unknown>): Promise<Response> {
  const device = await getDeviceByKey(env.DB, deviceKey);
  if (!device || device.disabled) return deviceNotFound(env, request);
  if (await overSendLimit(env, `device:${deviceKey}`)) return RATE_LIMITED();

  const input = normalizeMessage(params);
  if (isEmptyMessage(input)) input.body = 'Empty Message';
  if (input.retry) input.rateKey = `device:${deviceKey}`;
  const passkeyError = passkeyRequirementError(params.requirePasskey, input);
  if (passkeyError) return barkEnvelope(400, passkeyError, undefined, 400);
  const result = await deliverMessage(env, input, { deviceKeys: [deviceKey] });
  return barkEnvelope(200, 'success', result);
}
