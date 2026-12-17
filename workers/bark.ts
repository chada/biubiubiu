import { authenticateBearer, getCredential, hasScope, overSendLimit, recordAuthFailure, scopedTarget } from './auth';
import { InvalidMetadataError } from './event-metadata';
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
const RESERVED = new Set([
  'api', 'admin', 'me', 'mcp', 'messages', 'send', 'devices', 'settings',
  'activity', 'alerts', 'push', 'assets', 'favicon.ico', 'manifest.json', 'sw.js',
]);

export function parseBarkPath(pathname: string): BarkPathInfo | null {
  let segments: string[];
  try { segments = pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s)); }
  catch { return null; }
  if (!segments.length) return null;
  const first = segments[0];
  if (first === 'push' && segments.length === 1) return { kind: 'push' };
  if (RESERVED.has(first) || first.includes('.') || segments.length > 4 || !DEVICE_KEY_PATTERN.test(first)) return null;
  return {
    kind: 'device', deviceKey: first,
    pathTitle: segments.length >= 3 ? segments[1] : undefined,
    pathSubtitle: segments.length === 4 ? segments[2] : undefined,
    pathBody: segments.length >= 2 ? segments[segments.length - 1] : undefined,
  };
}

type RawParams = Record<string, string | string[] | undefined> & { device_keys?: string[]; device_key?: string };

async function readBodyParams(request: Request): Promise<RawParams> {
  const contentType = request.headers.get('Content-Type') ?? '';
  const params: RawParams = {};
  try {
    if (contentType.includes('application/json')) {
      const body = (await request.json()) as Record<string, unknown>;
      for (const [key, value] of Object.entries(body)) {
        if (Array.isArray(value) && ['device_keys', 'choices', 'requirePasskey'].includes(key)) {
          if (!value.every(item => typeof item === 'string')) throw new InvalidMetadataError('Expected a list of strings');
          params[key] = value;
        } else if (/pass[_-]?key/i.test(key) && typeof value === 'object') {
          throw new InvalidMetadataError('Invalid passkey requirement');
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
  } catch (err) {
    if (err instanceof InvalidMetadataError) throw err;
    if (contentType.includes('application/json')) throw new InvalidMetadataError('Invalid JSON body');
  }
  return params;
}

async function collectParams(request: Request, url: URL): Promise<RawParams> {
  const params: RawParams = {};
  for (const [key, value] of url.searchParams.entries()) params[key] = value;
  if (request.method === 'POST') {
    Object.assign(params, await readBodyParams(request));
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

export const barkEnvelope = (code: number, message: string, data?: unknown, status = 200) =>
  new Response(JSON.stringify({ code, message, timestamp: Date.now(), ...(data ? { data } : {}) }), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });

const RATE_LIMITED = () => barkEnvelope(429, 'rate limit exceeded', undefined, 429);

async function deviceNotFound(env: Env, request: Request): Promise<Response> {
  return (await recordAuthFailure(env, request)) ? RATE_LIMITED() : barkEnvelope(404, 'device not found', undefined, 404);
}

async function deliverToDevice(request: Request, env: Env, deviceKey: string, buildInput: () => MessageInput, requirePasskey: unknown): Promise<Response> {
  const device = await getDeviceByKey(env.DB, deviceKey);
  if (!device || device.disabled) return deviceNotFound(env, request);
  const rateKey = `device:${deviceKey}`;
  if (await overSendLimit(env, rateKey)) return RATE_LIMITED();
  const input = buildInput();
  if (input.retry) input.rateKey = rateKey;
  const passkeyError = passkeyRequirementError(requirePasskey, input);
  if (passkeyError) return barkEnvelope(400, passkeyError, undefined, 400);
  return barkEnvelope(200, 'success', await deliverMessage(env, input, { deviceKeys: [deviceKey], sender: 'device' }, { resolvedDevices: [device] }));
}

export async function handleBarkRequest(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname === '/' && request.method === 'POST' && isJson(request)) {
    const publish = await ntfyJsonParams(request);
    return publish ? sendToDevice(request, env, publish.topic, publish.params) : barkEnvelope(400, 'missing topic (a device key)', undefined, 400);
  }
  const path = parseBarkPath(url.pathname);
  if (!path) return null;
  if (request.method !== 'GET' && request.method !== 'POST') return barkEnvelope(405, 'method not allowed', undefined, 405);

  const template = url.searchParams.get('template');
  if (template !== null) return handleTemplatedRequest(request, env, url, path, template);
  if (path.kind === 'device' && request.method === 'POST' && (await isNtfyPublish(request, url))) {
    if (path.pathTitle !== undefined || path.pathBody !== undefined) return barkEnvelope(400, 'a plain-text body goes to /:deviceKey alone', undefined, 400);
    return sendToDevice(request, env, path.deviceKey!, await ntfyTextParams(request, url));
  }

  const params = await collectParams(request, url);
  if (path.kind === 'push') {
    if (params.device_keys !== undefined && (!Array.isArray(params.device_keys) ||
        !params.device_keys.length || params.device_keys.length > 90 || params.device_keys.some(k => !k.trim())))
      return barkEnvelope(400, 'Invalid device_keys', undefined, 400);
    const deviceKeys = params.device_keys;
    const singleKey = params.device_key || undefined;
    if (deviceKeys) {
      const credential = getCredential(request);
      const principal = credential ? await authenticateBearer(credential, env) : null;
      if (!principal) {
        if (credential && (await recordAuthFailure(env, request))) return RATE_LIMITED();
        return barkEnvelope(401, 'device_keys requires an API token with the send scope', undefined, 401);
      }
      if (!hasScope(principal, 'send')) return barkEnvelope(403, 'device_keys requires an API token with the send scope', undefined, 403);
      if (await overSendLimit(env, principal.rateKey)) return RATE_LIMITED();
      const input = barkMessage(params, path);
      if (input.retry) input.rateKey = principal.rateKey;
      const passkeyError = passkeyRequirementError(params.requirePasskey, input);
      if (passkeyError) return barkEnvelope(400, passkeyError, undefined, 400);
      return barkEnvelope(200, 'success', await deliverMessage(env, input, scopedTarget({ deviceKeys, allowMultiple: params.allowMultiple === 'true' }, principal)));
    }
    return singleKey ? deliverToDevice(request, env, singleKey, () => barkMessage(params, path), params.requirePasskey) : barkEnvelope(400, 'missing device_key or device_keys', undefined, 400);
  }
  return deliverToDevice(request, env, path.deviceKey!, () => barkMessage(params, path), params.requirePasskey);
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
  return deliverToDevice(request, env, deviceKey, () => {
    const input = normalizeMessage(params);
    if (isEmptyMessage(input)) input.body = 'Empty Message';
    return input;
  }, params.requirePasskey);
}
