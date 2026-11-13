import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import {
  SESSION_TTL_MS,
  askerKey,
  authFailure,
  authenticate,
  createSessionValue,
  errorResponse,
  hasScope,
  isScope,
  mayReadAnswer,
  newApiToken,
  overSendLimit,
  recordAuthFailure,
  requireDevice,
  requireScope,
  scopedTarget,
  sendLimitResponse,
  sessionCookie,
  tooManyAuthFailures,
  type AppEnv,
} from './auth';
import { accountApi, endUserSession, gateResponse, optionalUser, principalAccount } from './account-api';
import { getUserById, listUsersWithDeviceCounts } from './account-store';
import { isAccountsMode } from './accounts';
import { getDeviceInboxSummary, listDeviceEventMessages, listEventMessages, type EventListOptions } from './event-store';
import { InvalidMetadataError, SEVERITIES } from './event-metadata';
import { silenceApi } from './silence-api';
import { TEMPLATE_NAMES, applyTemplate, isTemplateName, readWebhookPayload } from './templates';
import { PayloadTooLargeError, assertPayloadFits, deliverMessage } from './deliver';
import { closureStats, reportClosureFailure, runQuestionClosures } from './question-outbox';
import {
  DEFAULT_GROUP_ID,
  answerQuestion,
  questionAsker,
  getQuestion,
  waitForAnswer,
  DEVICE_DISABLED,
  DEVICE_PENDING,
  bulkChangeDevices,
  cancelScheduled,
  createGroup,
  deleteGroup,
  deviceGroupNames,
  getGroupById,
  getGroupByName,
  groupsOfDevice,
  joinDefaultGroup,
  listGroups,
  renameGroup,
  setDeviceGroups,
  countDeviceUnread,
  countUnread,
  deleteDevice,
  deleteMessage,
  countDevices,
  deviceStats,
  getDeviceByEndpoint,
  getDeviceById,
  getDeviceByInstallHash,
  getDeviceBySecretHash,
  getDeviceMessage,
  getMessage,
  hideDeviceMessage,
  insertApiToken,
  insertScheduled,
  listApiTokens,
  listDevices,
  listPushLogs,
  PUSH_LOG_STATUSES,
  type PushLogStatus,
  listScheduled,
  SCHEDULED_STATUSES,
  type ScheduledStatus,
  markAllDeviceMessagesRead,
  markAllMessagesRead,
  markDeviceMessageRead,
  markDeviceMessageUnread,
  markMessageRead,
  pushLogStats,
  revokeApiToken,
  rotateDeviceKey,
  setDeviceOwner,
  claimDeviceOwner,
  deviceApproval,
  updateDeviceFields,
  upsertDevice,
} from './store';
import {
  EMPTY_MESSAGE_ERROR,
  isEmptyMessage,
  normalizeMessage,
  normalizeTarget,
  normalizeTextAnswer,
  passkeyRequirementError,
} from './message';
import { readInstallId } from './install';
import { decodeCursor } from './pagination';
import type { ApiTokenRow, DeviceRow, MessageRow, Scope } from './types';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import {
  credentialsEqual,
  endpointHashId,
  groupFields,
  parseJsonArray,
  parseTime,
  randomDeviceKey,
  randomDeviceSecret,
  safeJson,
  sha256Hex,
  toInt,
} from './util';
import { VapidKeyError, getVapidKeys } from './vapid';
import { answerPause, wakeAnswerWaiters } from './waiter';
import { COMMIT, VERSION } from '../app/lib/version';
import {
  PasskeyNotEnrolledError,
  answerNeedsPasskey,
  answerOptions,
  deviceOwner,
  passkeyAdminApi,
  verifyAnswer,
} from './passkeys';

export const api = new Hono<AppEnv>();
api.onError((err) => {
  // Misconfigured VAPID keys surface as a readable error instead of a bare 500.
  if (err instanceof VapidKeyError) return errorResponse(500, err.message);
  if (err instanceof PayloadTooLargeError) return errorResponse(413, err.message);
  if (err instanceof InvalidMetadataError) return errorResponse(400, err.message);
  if (err instanceof PasskeyNotEnrolledError) return gateResponse(409, 'passkey_not_enrolled', err.message);
  if (err instanceof HTTPException) return err.getResponse();
  console.error(err);
  return errorResponse(500, 'Internal Server Error');
});
api.notFound(() => errorResponse(404, 'Not Found'));

// ---------------------------------------------------------------- helpers

function publicDevice(device: DeviceRow, groups: string[]) {
  return {
    id: device.id,
    name: device.name,
    deviceKey: device.device_key,
    ...groupFields(groups),
    mutedGroups: parseJsonArray(device.muted_groups),
    userId: device.user_id,
    ownerId: device.owner_id,
    platform: device.platform,
    approval: deviceApproval(device.disabled),
    disabled: Boolean(device.disabled),
    /** Admin list only: true while awaiting approval. Other APIs use the legacy "not active" meaning; `approval` is authoritative. */
    pending: device.disabled === DEVICE_PENDING,
    createdAt: device.created_at,
    updatedAt: device.updated_at,
    lastSeenAt: device.last_seen_at,
  };
}

export function publicToken(row: ApiTokenRow) {
  return {
    id: row.id,
    name: row.name,
    scopes: row.owner_id ? ['send'] : parseJsonArray(row.scopes),
    ownerId: row.owner_id,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  };
}

/**
 * `?template=<name>`: message params from a webhook body mapped by that template, with the
 * query's message params on top. The target comes from the query too (`toGroup`, `userId`,
 * or a comma-separated `deviceKeys`). An error message instead when the template or body is bad.
 */
async function templatedParams(request: Request, template: string): Promise<Record<string, unknown> | string> {
  if (!isTemplateName(template)) return `unknown template; one of ${TEMPLATE_NAMES.join(', ')}`;
  const payload = await readWebhookPayload(request);
  if (!payload) return 'template needs a JSON object body';
  const query = Object.fromEntries(new URL(request.url).searchParams);
  const params = applyTemplate(template, payload, request.headers, query);
  return {
    ...params,
    deviceKeys: query.deviceKeys?.split(',').map((k) => k.trim()).filter(Boolean),
    toGroup: query.toGroup,
    userId: query.userId,
  };
}

/** Shared by /api/send and /api/schedule: rate limit, parse, then queue or deliver now. */
async function handleSendRequest(c: Context<AppEnv>, requireSchedule: boolean): Promise<Response> {
  if (await overSendLimit(c.env, c.get('principal').rateKey)) return sendLimitResponse();

  const template = c.req.query('template');
  let body: Record<string, unknown>;
  if (template !== undefined) {
    const templated = await templatedParams(c.req.raw, template);
    if (typeof templated === 'string') return errorResponse(400, templated);
    body = templated;
  } else {
    body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}));
  }
  const input = normalizeMessage(body);
  if (input.choices) input.askedBy = askerKey(c.get('principal'));
  if (input.retry) input.rateKey = c.get('principal').rateKey;
  const target = scopedTarget(normalizeTarget(body), c.get('principal'));
  const scheduledAt = parseTime(body.scheduledAt);

  if (isEmptyMessage(input)) return errorResponse(400, EMPTY_MESSAGE_ERROR);
  const passkeyError = passkeyRequirementError(body.requirePasskey, input);
  if (passkeyError) return errorResponse(400, passkeyError);
  if (requireSchedule && !scheduledAt) return errorResponse(400, 'scheduledAt is required');

  // /api/send queues only future times; /api/schedule queues any time (a past one runs on the next cron).
  if (scheduledAt && (requireSchedule || scheduledAt > Date.now() + 1000)) {
    // Reject an oversize encrypted payload now instead of failing at send time.
    assertPayloadFits(input);
    const id = crypto.randomUUID();
    await insertScheduled(c.env.DB, {
      id,
      payload: JSON.stringify({ input, target }),
      scheduled_at: scheduledAt,
      created_at: Date.now(),
    });
    return c.json({ success: true, scheduled: true, id, scheduledAt });
  }

  const result = await deliverMessage(c.env, input, target);
  return c.json({ success: true, ...result });
}

// ---------------------------------------------------------------- CORS

/**
 * Only the endpoints meant for third-party callers send CORS headers: `*` (no credentials),
 * or the CORS_ORIGINS allow-list when it is set. Admin, device, session and token
 * endpoints send none, so browsers on other origins cannot read them.
 */
const publicCors = cors({
  origin: (origin, c) => {
    const allowed = String((c.env as AppEnv['Bindings']).CORS_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean);
    if (allowed.length === 0) return '*';
    return allowed.includes(origin) ? origin : null;
  },
  allowMethods: ['GET', 'POST', 'OPTIONS'],
  allowHeaders: ['Authorization', 'Content-Type', 'X-API-Key'],
  maxAge: 86400,
});
for (const path of ['/api/send', '/api/schedule', '/api/vapid-key', '/api/version', '/api/questions/*']) api.use(path, publicCors);

// ---------------------------------------------------------------- public API

api.get('/api/vapid-key', async (c) => c.json({ publicKey: (await getVapidKeys(c.env)).publicKey }));

// The release this server runs; the same values are in the public JavaScript bundle.
api.get('/api/version', (c) => c.json({ version: VERSION, commit: COMMIT }));

api.post('/api/subscribe', async (c) => {
  const body = await c.req.json<{
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
    userId?: string;
    name?: string;
    platform?: string;
    deviceSecret?: string;
  }>().catch(() => null);
  // A client-supplied `group` or `tags` is ignored: only an admin puts devices in groups.
  if (!body || !body.endpoint || !body.keys?.p256dh || !body.keys?.auth) {
    return errorResponse(400, 'Missing endpoint or keys');
  }

  // Match an existing device by exact endpoint, by the device secret when the endpoint
  // rotated, or by the install cookie when the web app was deleted and reinstalled (its
  // storage, secret included, went with it). Never by deviceKey or userId: those are not
  // proof of ownership.
  const installId = readInstallId(c.req.raw);
  const installHash = installId ? await sha256Hex(installId) : null;
  let existing = await getDeviceByEndpoint(c.env.DB, body.endpoint);
  if (!existing && body.deviceSecret) {
    existing = await getDeviceBySecretHash(c.env.DB, await sha256Hex(body.deviceSecret));
  }
  let reinstalled = false;
  if (!existing && installHash) {
    existing = await getDeviceByInstallHash(c.env.DB, installHash);
    reinstalled = Boolean(existing);
  }

  // An invalid admin credential counts as a failed login, so `pending` cannot be used
  // to test guessed keys faster than AUTH_LIMITER allows.
  const auth = await authenticate(c.req.raw, c.env, { allowSession: true });
  if (auth.status === 'invalid' && (await recordAuthFailure(c.env, c.req.raw))) return tooManyAuthFailures();

  // New devices wait for approval unless the request carries an admin credential
  // (master key, admin token or admin session), this is the first device, or the
  // server runs with open registration.
  let disabled = existing?.disabled ?? 0;
  if (!existing) {
    const approved =
      c.env.OPEN_REGISTRATION === 'true' ||
      (auth.status === 'ok' && hasScope(auth.principal, 'admin')) ||
      (await countDevices(c.env.DB)) === 0;
    disabled = approved ? 0 : DEVICE_PENDING;
  }

  // Accounts mode: ownerless pending devices can be claimed and approved, never
  // admin-disabled devices. Another owner's device requires an explicit transfer.
  let ownerId = existing?.owner_id ?? null;
  const user = await optionalUser(c);
  if (user && !ownerId) {
    ownerId = user.userId;
    if (disabled !== DEVICE_DISABLED) disabled = 0;
  }

  let deviceSecret: string | undefined;
  // A reinstalled app lost the old secret: issue a new one, which also locks out the old install.
  let secretHash = reinstalled ? null : (existing?.secret_hash ?? null);
  if (!secretHash) {
    deviceSecret = randomDeviceSecret();
    secretHash = await sha256Hex(deviceSecret);
  }

  const now = Date.now();

  const row: DeviceRow = {
    id: existing?.id ?? (await endpointHashId(body.endpoint)),
    device_key: existing?.device_key ?? randomDeviceKey(),
    name: body.name ?? existing?.name ?? '',
    endpoint: body.endpoint,
    p256dh: body.keys.p256dh,
    auth: body.keys.auth,
    muted_groups: existing?.muted_groups ?? '[]',
    user_id: body.userId ?? existing?.user_id ?? null,
    platform: body.platform ?? existing?.platform ?? '',
    disabled,
    claim_version: existing?.claim_version ?? 0,
    notification_version: existing?.notification_version ?? '',
    notification_identity: existing?.notification_identity ?? '',
    created_at: existing?.created_at ?? now,
    updated_at: now,
    last_seen_at: now,
    secret_hash: secretHash,
    owner_id: ownerId,
    install_hash: installHash ?? existing?.install_hash ?? null,
  };
  await upsertDevice(c.env.DB, row);
  // upsertDevice never changes the owner of an existing row.
  if (existing && !existing.owner_id && ownerId) {
    await claimDeviceOwner(c.env.DB, {
      ...existing, secret_hash: secretHash,
      claim_version: existing.claim_version + (existing.secret_hash !== secretHash ? 1 : 0),
    }, ownerId);
  }
  const saved = await getDeviceById(c.env.DB, row.id);
  if (!saved) return gateResponse(409, 'snapshot_changed', 'The device was removed. Register it again.');
  // New devices join `default`; a re-registered device keeps the groups it has.
  if (!existing) await joinDefaultGroup(c.env.DB, row.id);

  return c.json({
    success: true,
    id: row.id,
    deviceKey: row.device_key,
    group: (await groupsOfDevice(c.env.DB, row.id))[0] ?? '',
    userId: row.user_id,
    approval: deviceApproval(saved.disabled),
    // Legacy "not active" flag (pending or disabled), kept for installed clients; `approval` is authoritative.
    pending: Boolean(saved.disabled),
    ...(isAccountsMode(c.env) ? { owned: Boolean(user) && saved.owner_id === user?.userId, ownedByOther: Boolean(saved.owner_id && saved.owner_id !== user?.userId) } : {}),
    ...(deviceSecret ? { deviceSecret } : {}),
  });
});

// ---------------------------------------------------------------- user accounts

api.route('/', accountApi);
api.route('/', passkeyAdminApi);

function eventListOptions(c: Context<AppEnv>): EventListOptions | Response {
  const rawCursor = c.req.query('cursor');
  const cursor = decodeCursor(rawCursor);
  if (rawCursor && !cursor) return errorResponse(400, 'Invalid cursor');
  const booleanParam = (name: string): boolean | undefined | Response => {
    const raw = c.req.query(name);
    if (raw === undefined) return undefined;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return errorResponse(400, `Invalid ${name}: expected true or false`);
  };
  const grouped = booleanParam('grouped');
  if (grouped instanceof Response) return grouped;
  const silenced = booleanParam('silenced');
  if (silenced instanceof Response) return silenced;
  const numeric = (name: string): number | undefined | Response => {
    const raw = c.req.query(name);
    if (raw === undefined) return undefined;
    const number = Number(raw);
    if (!raw.trim() || !Number.isSafeInteger(number)) return errorResponse(400, `Invalid ${name}`);
    return number;
  };
  const values = ['limit', 'before', 'since', 'until'].map(numeric);
  const error = values.find((value) => value instanceof Response);
  if (error instanceof Response) return error;
  const [limit, before, since, until] = values as (number | undefined)[];
  const severity = c.req.query('severity');
  if (severity !== undefined && !(SEVERITIES as readonly string[]).includes(severity)) {
    return errorResponse(400, 'Invalid severity');
  }
  return {
    group: c.req.query('group') || undefined,
    limit, before, since, until, cursor,
    q: c.req.query('q') || undefined,
    source: c.req.query('source'), severity, fingerprint: c.req.query('fingerprint'),
    grouped, silenced, occurrencesOf: c.req.query('occurrencesOf'),
  };
}

// ---------------------------------------------------------------- authentication

/** /api/me and /api/me/* use the device secret; note that /api/messages is not one of them. */
function isDevicePath(path: string): boolean {
  return path === '/api/me' || path.startsWith('/api/me/');
}

// Device API: Authorization: Device <secret>. The master key does not work here.
api.use('/api/*', async (c, next) => {
  if (!isDevicePath(c.req.path)) return next();
  const device = await requireDevice(c.req.raw, c.env);
  if (device instanceof Response) return device;
  c.set('device', device);
  return next();
});

// Accounts mode: the inbox also needs the signed-in owner. /api/me itself stays device-only,
// so the app can always tell whether to ask for sign-in or for a claim.
const inboxGate: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!isAccountsMode(c.env)) return next();
  const user = await optionalUser(c);
  if (!user) return gateResponse(401, 'sign_in_required', 'Sign in to see this inbox.');
  if (c.get('device').owner_id !== user.userId) {
    return gateResponse(403, 'claim_required', 'This device is not linked to your account.');
  }
  return next();
};
api.use('/api/me/summary', inboxGate);
api.use('/api/me/messages', inboxGate);
api.use('/api/me/messages/*', inboxGate);
api.route('/', silenceApi);

// Everything else declares its scope per route with requireScope(): a Bearer master key
// or API token, or the admin session cookie. The session cookie never reaches /api/me.

// ---------------------------------------------------------------- admin session

/** Exchanges MASTER_KEY for a 12 h HttpOnly session cookie, so the UI never stores the key. */
api.post('/api/admin/session', async (c) => {
  const body = await c.req.json<{ masterKey?: unknown }>().catch((): { masterKey?: unknown } => ({}));
  const masterKey = typeof body.masterKey === 'string' ? body.masterKey.trim() : '';
  if (!masterKey) return errorResponse(400, 'masterKey is required');
  if (!(await credentialsEqual(masterKey, c.env.MASTER_KEY))) {
    return authFailure(c.env, c.req.raw, 'Invalid master key.');
  }
  const value = await createSessionValue(c.env.MASTER_KEY);
  c.header('Set-Cookie', sessionCookie(value, SESSION_TTL_MS / 1000));
  return c.json({ success: true, authenticated: true });
});

api.get('/api/admin/session', async (c) => {
  const result = await authenticate(c.req.raw, c.env, { allowSession: true });
  if (result.status === 'invalid') {
    if (await recordAuthFailure(c.env, c.req.raw)) return tooManyAuthFailures();
  }
  const authenticated = result.status === 'ok' && hasScope(result.principal, 'admin');
  // An account's admin session also says who is signed in; the master-key session does not.
  const account =
    result.status === 'ok' && result.principal.userId ? await principalAccount(c, result.principal.userId) : null;
  return c.json({ success: true, authenticated, ...(account ? { account } : {}) });
});

/** Signs this browser out of the dashboard: the master-key cookie and, if any, the account session. */
api.delete('/api/admin/session', async (c) => {
  await endUserSession(c);
  c.header('Set-Cookie', sessionCookie('', 0), { append: true });
  return c.json({ success: true, authenticated: false });
});

// ---------------------------------------------------------------- API tokens

api.get('/api/admin/tokens', requireScope('admin'), async (c) => {
  const tokens = await listApiTokens(c.env.DB);
  // Personal tokens (accounts mode) name their owner, so an admin can tell them apart and revoke them.
  const owners = tokens.some((t) => t.owner_id)
    ? new Map((await listUsersWithDeviceCounts(c.env.DB)).map((u) => [u.id, { email: u.email, name: u.name }]))
    : null;
  return c.json({
    success: true,
    tokens: tokens.map((t) => ({
      ...publicToken(t),
      ...(t.owner_id ? { owner: owners?.get(t.owner_id) ?? null } : {}),
    })),
  });
});

/** Creates a token; the plain value is returned here once and never again. */
api.post('/api/admin/tokens', requireScope('admin'), async (c) => {
  const body = await c.req.json<{ name?: unknown; scopes?: unknown }>().catch(() => null);
  if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body');
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  if (!name) return errorResponse(400, 'name is required');
  if (!Array.isArray(body.scopes) || body.scopes.length === 0 || !body.scopes.every(isScope)) {
    return errorResponse(400, 'scopes must be a non-empty array of "send", "read" or "admin"');
  }
  const scopes = [...new Set(body.scopes as Scope[])];

  const token = newApiToken();
  const row: ApiTokenRow = {
    id: crypto.randomUUID(),
    name,
    token_hash: await sha256Hex(token),
    scopes: JSON.stringify(scopes),
    created_at: Date.now(),
    last_used_at: null,
    revoked_at: null,
    owner_id: null,
  };
  await insertApiToken(c.env.DB, row);
  return c.json({ success: true, token, apiToken: publicToken(row) });
});

api.delete('/api/admin/tokens/:id', requireScope('admin'), async (c) => {
  const changed = await revokeApiToken(c.env.DB, c.req.param('id'));
  if (changed === 0) return errorResponse(404, 'Token not found or already revoked');
  return c.json({ success: true });
});

// ---------------------------------------------------------------- device API

/** What a device may see about itself: no endpoint, keys or secret hash. */
function selfDevice(device: DeviceRow, groups: string[]) {
  return {
    id: device.id,
    name: device.name,
    deviceKey: device.device_key,
    ...groupFields(groups),
    mutedGroups: parseJsonArray(device.muted_groups),
    claimVersion: device.claim_version,
    approval: deviceApproval(device.disabled),
    // Legacy "not active" flag (pending or disabled), kept for installed clients; `approval` is authoritative.
    pending: Boolean(device.disabled),
    platform: device.platform,
    createdAt: device.created_at,
    lastSeenAt: device.last_seen_at,
  };
}

/** Accounts mode: who is signed in on this browser and whether they own this device. */
async function deviceAccount(c: Context<AppEnv>, device: DeviceRow) {
  if (!isAccountsMode(c.env)) return undefined;
  const user = await optionalUser(c);
  const owner = !device.owner_id ? 'none' : device.owner_id === user?.userId ? 'you' : 'other';
  return { signedIn: Boolean(user), owner, ...(user ? { userId: user.userId, email: user.email, name: user.name } : {}) };
}

/** Service-worker heartbeat: the device middleware has already recorded the activity. */
api.post('/api/me/seen', (c) => c.body(null, 204));

api.get('/api/me', async (c) => {
  const device = c.get('device');
  const account = await deviceAccount(c, device);
  const groups = await groupsOfDevice(c.env.DB, device.id);
  return c.json({ success: true, device: { ...selfDevice(device, groups), ...(account ? { account } : {}) } });
});

api.patch('/api/me', async (c) => {
  const device = c.get('device');
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body');
  // Groups and approval are the admin's call.
  const forbidden = Object.keys(body).filter((key) => key !== 'name' && key !== 'mutedGroups');
  if (forbidden.length > 0) return errorResponse(400, `Cannot change ${forbidden.join(', ')}`);

  const fields: Parameters<typeof updateDeviceFields>[2] = {};
  if (body.name !== undefined) fields.name = String(body.name).slice(0, 100);
  if (body.mutedGroups !== undefined) {
    if (!Array.isArray(body.mutedGroups)) return errorResponse(400, 'mutedGroups must be an array');
    const groups = body.mutedGroups.map((g) => String(g).trim()).filter(Boolean);
    fields.muted_groups = JSON.stringify([...new Set(groups)]);
  }
  await updateDeviceFields(c.env.DB, device.id, fields);

  const updated = await getDeviceById(c.env.DB, device.id);
  return c.json({ success: true, device: selfDevice(updated ?? device, await groupsOfDevice(c.env.DB, device.id)) });
});

// A pending (disabled) device receives nothing, so its inbox is empty.
api.get('/api/me/messages', async (c) => {
  const device = c.get('device');
  if (device.disabled) return c.json({ success: true, messages: [], nextCursor: null, groups: [], unread: 0 });
  const options = eventListOptions(c);
  if (options instanceof Response) return options;
  // Questions still waiting for an answer, however old: the inbox pins them on top.
  // facets=0 skips the groups/unread queries for callers that only need the page.
  const result = await listDeviceEventMessages(c.env.DB, device.id, {
    ...options, open: c.req.query('open') === '1', facets: c.req.query('facets') !== '0',
  });
  return c.json({ success: true, ...result });
});

// Just the groups and unread count, for the layout badge and the muted-groups picker.
api.get('/api/me/summary', async (c) => {
  const device = c.get('device');
  if (device.disabled) return c.json({ success: true, unread: 0, groups: [] });
  const { unread, groups } = await getDeviceInboxSummary(c.env.DB, device.id);
  return c.json({ success: true, unread, groups });
});

api.post('/api/me/messages/read-all', async (c) => {
  const device = c.get('device');
  if (!device.disabled) await markAllDeviceMessagesRead(c.env.DB, device.id);
  return c.json({ success: true, unread: 0 });
});

api.get('/api/me/messages/:id', async (c) => {
  const device = c.get('device');
  const message = device.disabled ? null : await getDeviceMessage(c.env.DB, device.id, c.req.param('id'));
  if (!message) return errorResponse(404, 'Message not found');
  return c.json({ success: true, message });
});

api.post('/api/me/messages/:id/read', async (c) => {
  const device = c.get('device');
  const message = device.disabled ? null : await getDeviceMessage(c.env.DB, device.id, c.req.param('id'));
  if (!message) return errorResponse(404, 'Message not found');
  await markDeviceMessageRead(c.env.DB, device.id, message.id);
  return c.json({ success: true, unread: await countDeviceUnread(c.env.DB, device.id) });
});

api.post('/api/me/messages/:id/unread', async (c) => {
  const device = c.get('device');
  const message = device.disabled ? null : await getDeviceMessage(c.env.DB, device.id, c.req.param('id'));
  if (!message) return errorResponse(404, 'Message not found');
  await markDeviceMessageUnread(c.env.DB, device.id, message.id);
  return c.json({ success: true, unread: await countDeviceUnread(c.env.DB, device.id) });
});

// Hides the message for this device only; the archive and other devices keep it.
api.delete('/api/me/messages/:id', async (c) => {
  const device = c.get('device');
  const changed = device.disabled ? 0 : await hideDeviceMessage(c.env.DB, device.id, c.req.param('id'));
  if (changed === 0) return errorResponse(404, 'Message not found');
  return c.json({ success: true, unread: await countDeviceUnread(c.env.DB, device.id) });
});

type AnswerBody = { choice?: unknown; text?: unknown; assertion?: AuthenticationResponseJSON };

/**
 * The question this device was sent and the answer in `body`: one of its `choice`s, or `text`
 * when it allows a typed answer. A Response when either is invalid.
 */
async function questionAndAnswer(
  c: Context<AppEnv>
): Promise<Response | { message: MessageRow; answer: string; typed: boolean; body: AnswerBody | null }> {
  const device = c.get('device');
  const message = device.disabled ? null : await getDeviceMessage(c.env.DB, device.id, c.req.param('id') ?? '');
  if (!message) return errorResponse(404, 'Message not found');
  if (message.choices === null) return errorResponse(400, 'This message is not a question');
  const choices = parseJsonArray(message.choices);
  const body = await c.req.json<AnswerBody>().catch(() => null);
  if (body?.text !== undefined) {
    if (!message.allow_text) return errorResponse(400, 'This question takes one of its choices, not text');
    const text = normalizeTextAnswer(body.text);
    if (!text) return errorResponse(400, 'text must not be empty');
    return { message, answer: text, typed: true, body };
  }
  const choice = typeof body?.choice === 'string' ? body.choice : '';
  if (!choices.includes(choice)) {
    return errorResponse(400, choices.length ? `choice must be one of: ${choices.join(', ')}` : 'text is required');
  }
  return { message, answer: choice, typed: false, body };
}

// Step one of a passkey-protected answer: a one-time challenge for exactly this question and
// answer, signed with the device owner's passkey and sent back with the answer.
api.post('/api/me/messages/:id/answer/challenge', async (c) => {
  const parsed = await questionAndAnswer(c);
  if (parsed instanceof Response) return parsed;
  const { message, answer, typed } = parsed;
  if (!answerNeedsPasskey(message, answer, typed)) {
    return errorResponse(400, "This answer doesn't need a passkey");
  }
  const owner = deviceOwner(c.env, c.get('device'));
  const options = owner ? await answerOptions(c.env, c.req.raw, owner, message.id, answer) : null;
  if (!options) return gateResponse(409, 'passkey_not_enrolled', 'Enroll a passkey to give this answer.');
  return c.json({ success: true, options });
});

// Answers a question message. The first answer from any device wins. An answer the asker
// marked as high-risk counts only with an `assertion` for a challenge from the route above.
api.post('/api/me/messages/:id/answer', async (c) => {
  const device = c.get('device');
  const parsed = await questionAndAnswer(c);
  if (parsed instanceof Response) return parsed;
  const { message, answer: choice, typed, body } = parsed;
  let verified = false;
  if (answerNeedsPasskey(message, choice, typed)) {
    const owner = deviceOwner(c.env, device);
    verified =
      owner !== null &&
      typeof body?.assertion === 'object' &&
      body.assertion !== null &&
      (await verifyAnswer(c.env, c.req.raw, owner, message.id, choice, body.assertion));
    if (!verified) {
      return gateResponse(403, 'passkey_required', 'Confirm this answer with your passkey.');
    }
  }

  let recorded: boolean;
  try {
    recorded = await answerQuestion(c.env.DB, message.id, choice, device.name, verified, device.id);
  } catch {
    reportClosureFailure();
    return errorResponse(503, 'Question closure unavailable; please retry');
  }
  await markDeviceMessageRead(c.env.DB, device.id, message.id);
  const question = await getQuestion(c.env.DB, message.id);
  if (!recorded) {
    if (question?.expired) return c.json({ success: false, error: 'This question has expired', question }, 410);
    return c.json({ success: false, error: 'Already answered', question }, 409);
  }
  // Anyone long-polling for this answer gets it now.
  c.executionCtx.waitUntil(wakeAnswerWaiters(c.env, message.id));
  // The answering device already closed its notification; update everyone else's.
  c.executionCtx.waitUntil(runQuestionClosures(c.env, {}, message.id).catch(reportClosureFailure));
  return c.json({ success: true, question, unread: await countDeviceUnread(c.env.DB, device.id) });
});

// ---------------------------------------------------------------- questions API

/** Longest `wait` a caller may long-poll for an answer. */
const MAX_QUESTION_WAIT_SECONDS = 60;

// The asker reads the answer with the token that asked. `wait` long-polls up to 60 s.
// Someone else's question is a 404, so its id can't be probed.
api.get('/api/questions/:id', requireScope('send'), async (c) => {
  const askedBy = await questionAsker(c.env.DB, c.req.param('id'));
  if (askedBy === undefined || !mayReadAnswer(c.get('principal'), askedBy)) {
    return errorResponse(404, 'Question not found');
  }
  const wait = Math.min(Math.max(toInt(c.req.query('wait')) ?? 0, 0), MAX_QUESTION_WAIT_SECONDS);
  const question = await waitForAnswer(c.env.DB, c.req.param('id'), wait * 1000, answerPause(c.env, c.req.param('id')));
  if (!question) return errorResponse(404, 'Question not found');
  return c.json({ success: true, question });
});

// ---------------------------------------------------------------- admin API

api.get('/api/admin/stats', requireScope('read'), async (c) => {
  const since = Date.now() - 24 * 3600_000;
  const [devices, logs, questionClosures] = await Promise.all([
    deviceStats(c.env.DB), pushLogStats(c.env.DB, since), closureStats(c.env.DB),
  ]);
  return c.json({
    success: true,
    devices,
    questionClosures,
    last24h: { sent: logs.sent ?? 0, failed: logs.failed ?? 0, skipped: logs.skipped ?? 0 },
  });
});

api.post('/api/send', requireScope('send'), (c) => handleSendRequest(c, false));

api.post('/api/schedule', requireScope('send'), (c) => handleSendRequest(c, true));

/** Latest first; `?cursor=` (from `nextCursor`) pages back, `?status=` filters. */
api.get('/api/scheduled', requireScope('read'), async (c) => {
  const rawCursor = c.req.query('cursor');
  const cursor = decodeCursor(rawCursor);
  if (rawCursor && !cursor) return errorResponse(400, 'Invalid cursor');
  const status = c.req.query('status') || undefined;
  if (status && !(SCHEDULED_STATUSES as readonly string[]).includes(status)) {
    return errorResponse(400, `status must be one of: ${SCHEDULED_STATUSES.join(', ')}`);
  }
  const page = await listScheduled(c.env.DB, {
    limit: toInt(c.req.query('limit')),
    cursor,
    status: status as ScheduledStatus | undefined,
  });
  return c.json({
    success: true,
    nextCursor: page.nextCursor,
    scheduled: page.items.map((r) => ({
      id: r.id,
      scheduledAt: r.scheduled_at,
      status: r.status,
      createdAt: r.created_at,
      sentAt: r.sent_at,
      error: r.error,
      payload: safeJson<unknown>(r.payload, null),
    })),
  });
});

api.delete('/api/scheduled/:id', requireScope('admin'), async (c) => {
  const changed = await cancelScheduled(c.env.DB, c.req.param('id'));
  if (changed === 0) return errorResponse(404, 'Scheduled push not found or already processed');
  return c.json({ success: true });
});

api.get('/api/devices', requireScope('read'), async (c) => {
  const [devices, groups] = await Promise.all([listDevices(c.env.DB), deviceGroupNames(c.env.DB)]);
  // Accounts mode: name each device's owner, for the dashboard and for reassigning.
  const owners = isAccountsMode(c.env)
    ? new Map((await listUsersWithDeviceCounts(c.env.DB)).map((u) => [u.id, { id: u.id, email: u.email, name: u.name }]))
    : null;
  return c.json({
    success: true,
    count: devices.length,
    devices: devices.map((d) => ({
      ...publicDevice(d, groups.get(d.id) ?? []),
      ...(owners ? { owner: (d.owner_id && owners.get(d.owner_id)) || null } : {}),
    })),
  });
});

const BULK_ACTIONS = ['approve', 'disable', 'delete', 'addToGroup', 'setOwner'] as const;
const BULK_MAX_DEVICES = 500;

/**
 * One change to many devices, for the dashboard's selection: approve, disable, delete, add to a
 * group (`group`) or reassign (`ownerId`, accounts mode). Ids that match no device are returned
 * in `missing` rather than failing the request, since another admin may have deleted them.
 */
api.post('/api/devices/bulk', requireScope('admin'), async (c) => {
  const body = await c.req
    .json<{ ids?: unknown; action?: unknown; group?: unknown; ownerId?: unknown }>()
    .catch(() => null);
  if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body');
  const action = BULK_ACTIONS.find((a) => a === body.action);
  if (!action) return errorResponse(400, `action must be one of ${BULK_ACTIONS.join(', ')}`);
  if (!Array.isArray(body.ids) || body.ids.length === 0 || body.ids.some((id) => typeof id !== 'string')) {
    return errorResponse(400, 'ids must be a non-empty array of device ids');
  }
  const ids = [...new Set(body.ids as string[])];
  if (ids.length > BULK_MAX_DEVICES) return errorResponse(400, `At most ${BULK_MAX_DEVICES} devices per request`);

  let change: Parameters<typeof bulkChangeDevices>[2];
  switch (action) {
    case 'approve':
    case 'disable':
      change = { kind: 'disabled', disabled: action === 'disable' };
      break;
    case 'delete':
      change = { kind: 'delete' };
      break;
    case 'addToGroup': {
      const group = typeof body.group === 'string' ? await getGroupByName(c.env.DB, body.group.trim()) : null;
      if (!group) return errorResponse(400, 'group must name an existing group');
      change = { kind: 'addToGroup', groupId: group.id };
      break;
    }
    case 'setOwner': {
      if (!isAccountsMode(c.env)) return errorResponse(400, 'ownerId needs AUTH_MODE=accounts');
      if (body.ownerId === undefined) return errorResponse(400, 'ownerId is required (null for no owner)');
      if (body.ownerId !== null && !(await getUserById(c.env.DB, String(body.ownerId)))) {
        return errorResponse(400, 'ownerId is not an existing user');
      }
      change = { kind: 'owner', ownerId: body.ownerId === null ? null : String(body.ownerId) };
      break;
    }
  }

  const changed = new Set(await bulkChangeDevices(c.env.DB, ids, change));
  return c.json({ success: true, action, changed: changed.size, missing: ids.filter((id) => !changed.has(id)) });
});

api.patch('/api/devices/:id', requireScope('admin'), async (c) => {
  const body = await c.req.json<{
    name?: string;
    groups?: unknown;
    group?: unknown;
    mutedGroups?: string[];
    tags?: unknown;
    disabled?: boolean;
    ownerId?: string | null;
  }>().catch(() => null);
  if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body');
  const device = await getDeviceById(c.env.DB, c.req.param('id'));
  if (!device) return errorResponse(404, 'Device not found');
  if (body.mutedGroups !== undefined && !Array.isArray(body.mutedGroups)) {
    return errorResponse(400, 'mutedGroups must be an array');
  }
  if (body.tags !== undefined) return errorResponse(400, 'tags were merged into device groups: use groups');

  // `groups` replaces the device's memberships; the older `group` sets exactly one. Existing groups only.
  let groupNames: string[] | undefined;
  if (body.groups !== undefined) {
    if (!Array.isArray(body.groups)) return errorResponse(400, 'groups must be an array of group names');
    groupNames = body.groups.map((g) => String(g).trim());
  } else if (body.group !== undefined) {
    groupNames = [String(body.group).trim()];
  }
  let groupIds: number[] | undefined;
  if (groupNames) {
    const found = await Promise.all(groupNames.map((name) => getGroupByName(c.env.DB, name)));
    const unknown = groupNames.filter((_, i) => !found[i]);
    if (unknown.length > 0) return errorResponse(400, `Unknown group: ${unknown.join(', ')}`);
    groupIds = found.map((g) => g!.id);
  }

  if (body.ownerId !== undefined) {
    if (!isAccountsMode(c.env)) return errorResponse(400, 'ownerId needs AUTH_MODE=accounts');
    if (body.ownerId !== null && !(await getUserById(c.env.DB, String(body.ownerId)))) {
      return errorResponse(400, 'ownerId is not an existing user');
    }
    await setDeviceOwner(c.env.DB, device.id, body.ownerId === null ? null : String(body.ownerId));
  }

  const fields: Parameters<typeof updateDeviceFields>[2] = {};
  if (body.name !== undefined) fields.name = String(body.name).slice(0, 100);
  if (body.mutedGroups !== undefined) fields.muted_groups = JSON.stringify(body.mutedGroups.map(String));
  if (body.disabled !== undefined) fields.disabled = body.disabled ? DEVICE_DISABLED : 0;
  await updateDeviceFields(c.env.DB, device.id, fields);
  if (groupIds) await setDeviceGroups(c.env.DB, device.id, groupIds);

  const updated = await getDeviceById(c.env.DB, device.id);
  return c.json({
    success: true,
    device: updated ? publicDevice(updated, await groupsOfDevice(c.env.DB, device.id)) : null,
  });
});

api.delete('/api/devices/:id', requireScope('admin'), async (c) => {
  const device = await getDeviceById(c.env.DB, c.req.param('id'));
  if (!device) return errorResponse(404, 'Device not found');
  await deleteDevice(c.env.DB, device.id);
  return c.json({ success: true });
});

api.post('/api/devices/:id/rotate-key', requireScope('admin'), async (c) => {
  const device = await getDeviceById(c.env.DB, c.req.param('id'));
  if (!device) return errorResponse(404, 'Device not found');
  const deviceKey = randomDeviceKey();
  await rotateDeviceKey(c.env.DB, device.id, deviceKey);
  return c.json({ success: true, deviceKey });
});

// ---------------------------------------------------------------- device groups

const GROUP_NAME_MAX = 64;

/** A trimmed group name, or an error message. */
function parseGroupName(value: unknown): string | { error: string } {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) return { error: 'name is required' };
  if (name.length > GROUP_NAME_MAX) return { error: `name must be at most ${GROUP_NAME_MAX} characters` };
  return name;
}

function publicGroup(row: { id: number; name: string; created_at: number; device_count?: number }) {
  return {
    id: row.id,
    name: row.name,
    isDefault: row.id === DEFAULT_GROUP_ID,
    deviceCount: row.device_count ?? 0,
    createdAt: row.created_at,
  };
}

function groupIdParam(c: Context<AppEnv>): number | null {
  const id = Number(c.req.param('id'));
  return Number.isInteger(id) && id > 0 ? id : null;
}

api.get('/api/groups', requireScope('admin'), async (c) => {
  const groups = await listGroups(c.env.DB);
  return c.json({ success: true, groups: groups.map(publicGroup) });
});

api.post('/api/groups', requireScope('admin'), async (c) => {
  const body = await c.req.json<{ name?: unknown }>().catch(() => null);
  if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body');
  const name = parseGroupName(body.name);
  if (typeof name !== 'string') return errorResponse(400, name.error);
  const row = await createGroup(c.env.DB, name);
  if (!row) return errorResponse(409, `A group named "${name}" already exists`);
  return c.json({ success: true, group: publicGroup(row) });
});

api.patch('/api/groups/:id', requireScope('admin'), async (c) => {
  const id = groupIdParam(c);
  const group = id ? await getGroupById(c.env.DB, id) : null;
  if (!group) return errorResponse(404, 'Group not found');
  const body = await c.req.json<{ name?: unknown }>().catch(() => null);
  if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body');
  const name = parseGroupName(body.name);
  if (typeof name !== 'string') return errorResponse(400, name.error);
  if (name !== group.name && !(await renameGroup(c.env.DB, group.id, name))) {
    return errorResponse(409, `A group named "${name}" already exists`);
  }
  const updated = (await listGroups(c.env.DB)).find((g) => g.id === group.id);
  return c.json({ success: true, group: publicGroup(updated ?? { ...group, name }) });
});

/** Removes the group and its memberships; the devices themselves stay. */
api.delete('/api/groups/:id', requireScope('admin'), async (c) => {
  const id = groupIdParam(c);
  if (id === DEFAULT_GROUP_ID) return errorResponse(400, 'The default group cannot be deleted');
  const changed = id ? await deleteGroup(c.env.DB, id) : 0;
  if (changed === 0) return errorResponse(404, 'Group not found');
  return c.json({ success: true });
});

/** Newest first; `?cursor=` (from `nextCursor`) pages back, the other params filter. */
api.get('/api/messages', requireScope('read'), async (c) => {
  const options = eventListOptions(c);
  if (options instanceof Response) return options;
  const result = await listEventMessages(c.env.DB, options);
  return c.json({ success: true, ...result });
});

api.post('/api/messages/read-all', requireScope('admin'), async (c) => {
  await markAllMessagesRead(c.env.DB);
  return c.json({ success: true, unread: 0 });
});

api.get('/api/messages/:id', requireScope('read'), async (c) => {
  const message = await getMessage(c.env.DB, c.req.param('id'));
  if (!message) return errorResponse(404, 'Message not found');
  return c.json({ success: true, message });
});

api.post('/api/messages/:id/read', requireScope('admin'), async (c) => {
  const message = await getMessage(c.env.DB, c.req.param('id'));
  if (!message) return errorResponse(404, 'Message not found');
  await markMessageRead(c.env.DB, message.id);
  return c.json({ success: true, unread: await countUnread(c.env.DB) });
});

api.delete('/api/messages/:id', requireScope('admin'), async (c) => {
  const changed = await deleteMessage(c.env.DB, c.req.param('id'));
  if (changed === 0) return errorResponse(404, 'Message not found');
  return c.json({ success: true, unread: await countUnread(c.env.DB) });
});

/** Newest first; `?cursor=` (from `nextCursor`) pages back, the other params filter. */
api.get('/api/logs', requireScope('read'), async (c) => {
  const rawCursor = c.req.query('cursor');
  const cursor = decodeCursor(rawCursor);
  if (rawCursor && !cursor) return errorResponse(400, 'Invalid cursor');
  const status = c.req.query('status') || undefined;
  if (status && !(PUSH_LOG_STATUSES as readonly string[]).includes(status)) {
    return errorResponse(400, `status must be one of: ${PUSH_LOG_STATUSES.join(', ')}`);
  }
  const page = await listPushLogs(c.env.DB, {
    limit: toInt(c.req.query('limit')),
    cursor,
    status: status as PushLogStatus | undefined,
    deviceId: c.req.query('device') || undefined,
    since: toInt(c.req.query('since')),
    until: toInt(c.req.query('until')),
  });
  return c.json({ success: true, logs: page.items, nextCursor: page.nextCursor });
});
