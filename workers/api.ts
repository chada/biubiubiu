import { DeliveryLimitError } from './delivery-budget';
import { validSubscription } from './subscription-security';
import { subscriptionHash } from '../app/lib/subscription';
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
  readableMessage,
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
import { listUsersWithDeviceCounts } from './account-store';
import { isAccountsMode } from './accounts';
import { getDeviceInboxSummary, listDeviceEventMessages, listEventMessages, type EventListOptions } from './event-store';
import { InvalidMetadataError, SEVERITIES } from './event-metadata';
import { silenceApi } from './silence-api';
import { TEMPLATE_NAMES, applyTemplate, isTemplateName, readWebhookPayload } from './templates';
import { PayloadTooLargeError, freezeTarget, assertPayloadFits, deliverMessage } from './deliver';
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
  getGroupsByNames,
  groupsOfDevice,
  joinDefaultGroup,
  listGroups,
  renameGroup,
  setDeviceGroups,
  countDeviceUnread,
  countDeviceUnreadStatement,
  countUnread,
  countUnreadStatement,
  deleteDevice,
  deleteMessage,
  countDevices,
  deviceStatsStatement,
  getDeviceByEndpoint,
  updateSubscription,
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
  markDeviceMessageReadStatements,
  markDeviceMessageUnreadStatement,
  markMessageReadStatements,
  pushLogStatsStatement,
  getQuestionStatement,
  toQuestion,
  type QuestionRow,
  revokeApiToken,
  rotateDeviceKey,
  activateRegistration,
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
  if (err instanceof DeliveryLimitError) return errorResponse(429, err.message);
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

async function readJsonObj<T extends Record<string, unknown>>(c: Context<AppEnv>): Promise<T | Response> {
  const body = await c.req.json<T>().catch(() => null);
  return body && typeof body === 'object' ? body : errorResponse(400, 'Invalid JSON body');
}

function parseListQuery<S extends string>(c: Context<AppEnv>, statuses: readonly S[]) {
  const rawCursor = c.req.query('cursor');
  const cursor = decodeCursor(rawCursor);
  if (rawCursor && !cursor) return errorResponse(400, 'Invalid cursor');
  const status = c.req.query('status') || undefined;
  if (status && !(statuses as readonly string[]).includes(status)) return errorResponse(400, `status must be one of: ${statuses.join(', ')}`);
  return { limit: toInt(c.req.query('limit')), cursor, status: status as S | undefined };
}

const publicDevice = (device: DeviceRow, groups: string[]) => ({
  id: device.id, name: device.name, deviceKey: device.device_key, ...groupFields(groups),
  mutedGroups: parseJsonArray(device.muted_groups), userId: device.user_id, ownerId: device.owner_id,
  platform: device.platform, approval: deviceApproval(device.disabled), disabled: Boolean(device.disabled),
  pending: device.disabled === DEVICE_PENDING,
  createdAt: device.created_at, updatedAt: device.updated_at, lastSeenAt: device.last_seen_at,
});

export const publicToken = (row: ApiTokenRow) => ({
  id: row.id, name: row.name, scopes: row.owner_id ? ['send'] : parseJsonArray(row.scopes),
  expiresAt: row.expires_at, ownerId: row.owner_id, createdAt: row.created_at, lastUsedAt: row.last_used_at, revokedAt: row.revoked_at,
});

async function templatedParams(request: Request, template: string): Promise<Record<string, unknown> | string> {
  if (!isTemplateName(template)) return `unknown template; one of ${TEMPLATE_NAMES.join(', ')}`;
  const payload = await readWebhookPayload(request);
  if (!payload) return 'template needs a JSON object body';
  const query = Object.fromEntries(new URL(request.url).searchParams);
  if (['device_key','device_keys','deviceKey','to_group','user_id'].some(k => k in query))
    return 'Use deviceKeys, toGroup or userId';
  return {
    ...applyTemplate(template, payload, request.headers, query),
    deviceKeys: query.deviceKeys?.split(',').map((k) => k.trim()).filter(Boolean),
    toGroup: query.toGroup, userId: query.userId,
  };
}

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
  if (!body || typeof body !== 'object' || Array.isArray(body)) return errorResponse(400, 'Invalid message');
  const input = normalizeMessage(body);
  if (body.choices !== undefined && !input.choices) return errorResponse(400, 'Invalid choices');
  if (['deviceKey', 'device_key', 'device_keys', 'to_group', 'user_id'].some(k => k in body))
    return errorResponse(400, 'Use deviceKeys, toGroup or userId');
  if (body.userId !== undefined && isAccountsMode(c.env) && !c.get('principal').ownerScope)
    return errorResponse(400, 'A device label cannot select an account');
  if ((input.choices || input.delete) && !hasScope(c.get('principal'), 'send')) return errorResponse(403, 'Requires send scope');
  if (input.choices) input.askedBy = askerKey(c.get('principal'));
  if (input.retry) input.rateKey = c.get('principal').rateKey;
  const selectors = [body.deviceKeys, body.toGroup, body.userId].filter(v => v !== undefined);
  if ((body.deviceKeys !== undefined && (!Array.isArray(body.deviceKeys) || !body.deviceKeys.length ||
      body.deviceKeys.length > 90 || body.deviceKeys.some(k => typeof k !== 'string' || !k.trim()))) ||
      [body.toGroup, body.userId].some(v => v !== undefined && (typeof v !== 'string' || !v.trim())) ||
      (input.choices && selectors.length > 1)) return errorResponse(400, 'Invalid or ambiguous recipient');
  const target = scopedTarget({ ...normalizeTarget(body), allowMultiple: body.allowMultiple === true }, c.get('principal'));
  const scheduledAt = parseTime(body.scheduledAt);
  if (isEmptyMessage(input)) return errorResponse(400, EMPTY_MESSAGE_ERROR);
  const passkeyError = passkeyRequirementError(body.requirePasskey, input);
  if (passkeyError) return errorResponse(400, passkeyError);
  if (requireSchedule && !scheduledAt) return errorResponse(400, 'scheduledAt is required');

  // /api/send queues only future times; /api/schedule queues any time (a past one runs on next cron).
  if (scheduledAt && (requireSchedule || scheduledAt > Date.now() + 1000)) {
    assertPayloadFits(input);
    const id = crypto.randomUUID();
    await insertScheduled(c.env.DB, { id, payload: JSON.stringify({ input, target: await freezeTarget(c.env, input, target) }), scheduled_at: scheduledAt, created_at: Date.now() });
    return c.json({ success: true, scheduled: true, id, scheduledAt });
  }
  return c.json({ success: true, ...(await deliverMessage(c.env, input, target)) });
}

// Public endpoints send CORS (`*` or CORS_ORIGINS allowlist); private routes send none.
const publicCors = cors({
  origin: (origin, c) => {
    const allowed = String((c.env as AppEnv['Bindings']).CORS_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
    return !allowed.length ? '*' : allowed.includes(origin) ? origin : null;
  },
  allowMethods: ['GET', 'POST', 'OPTIONS'],
  allowHeaders: ['Authorization', 'Content-Type', 'X-API-Key'],
  maxAge: 86400,
});
for (const path of ['/api/send', '/api/schedule', '/api/vapid-key', '/api/version', '/api/questions/*']) api.use(path, publicCors);

api.get('/api/vapid-key', async (c) => c.json({ publicKey: (await getVapidKeys(c.env)).publicKey }));
api.get('/api/version', (c) => c.json({ version: VERSION, commit: COMMIT }));

api.post('/api/subscribe', async (c) => {
  const body = await c.req.json<{
    endpoint?: string; keys?: { p256dh?: string; auth?: string }; userId?: string; name?: string; platform?: string; deviceSecret?: string; expectedAccountId?: string;
  }>().catch(() => null);
  if (typeof body?.endpoint !== 'string' || !body.keys?.p256dh || !body.keys?.auth ||
      !await validSubscription(c.env, body.endpoint, body.keys.p256dh, body.keys.auth)) return errorResponse(400, 'Missing endpoint or keys');

  // An endpoint can locate a row but cannot authorize an update.
  if ([body.deviceSecret, body.userId, body.name, body.platform].some(v => v != null && typeof v !== 'string'))
    return errorResponse(400, 'Invalid device metadata');
  const installId = readInstallId(c.req.raw);
  const installHash = installId ? await sha256Hex(installId) : null;
  let existing = await getDeviceByEndpoint(c.env.DB, body.endpoint);
  if (!existing && body.deviceSecret) existing = await getDeviceBySecretHash(c.env.DB, await sha256Hex(body.deviceSecret));
  let reinstalled = false;
  if (!existing && installHash) { existing = await getDeviceByInstallHash(c.env.DB, installHash); reinstalled = Boolean(existing); }

  const auth = await authenticate(c.req.raw, c.env, { allowSession: true });
  if (auth.status === 'invalid' && (await recordAuthFailure(c.env, c.req.raw))) return tooManyAuthFailures();

  if (existing && !existing.auth) return gateResponse(403, 'device_disabled', 'This subscription is blocked.');
  if (existing) {
    const secretMatches = typeof body.deviceSecret === 'string' && existing.secret_hash === await sha256Hex(body.deviceSecret);
    const installMatches = installHash && existing.install_hash === installHash;
    const legacyAdmin = !existing.secret_hash && auth.status === 'ok' && hasScope(auth.principal, 'admin');
    if (!secretMatches && !installMatches && !legacyAdmin)
      return authFailure(c.env, c.req.raw, 'Device proof required');
    reinstalled = Boolean(installMatches && !secretMatches);
  }

  let disabled = existing?.disabled ?? 0;
  if (!existing) {
    const approved = c.env.OPEN_REGISTRATION === 'true' || (auth.status === 'ok' && hasScope(auth.principal, 'admin')) || (await countDevices(c.env.DB)) === 0;
    disabled = approved ? 0 : DEVICE_PENDING;
  }

  let ownerId = existing?.owner_id ?? null;
  const user = await optionalUser(c);
  if (body.expectedAccountId !== undefined && user?.userId !== body.expectedAccountId)
    return gateResponse(409, 'account_changed', 'The signed-in account changed.');
  if (isAccountsMode(c.env) && ownerId && user?.userId !== ownerId)
    return gateResponse(403, 'claim_required', 'Sign in as the owner to update this registration.');
  if (user && !ownerId) { ownerId = user.userId; if (disabled !== DEVICE_DISABLED) disabled = 0; }

  let deviceSecret: string | undefined;
  let secretHash = reinstalled ? null : (existing?.secret_hash ?? null);
  if (!secretHash) { deviceSecret = randomDeviceSecret(); secretHash = await sha256Hex(deviceSecret); }

  const now = Date.now();
  const row: DeviceRow = {
    id: existing?.id ?? (isAccountsMode(c.env) ? crypto.randomUUID() : await endpointHashId(body.endpoint)),
    device_key: existing?.device_key ?? randomDeviceKey(),
    name: body.name ?? existing?.name ?? '', endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth,
    muted_groups: existing?.muted_groups ?? '[]', user_id: body.userId ?? existing?.user_id ?? null,
    platform: body.platform ?? existing?.platform ?? '', disabled,
    claim_version: existing?.claim_version ?? 0,
    notification_version: existing?.notification_version ?? '', notification_identity: existing?.notification_identity ?? '',
    created_at: existing?.created_at ?? now, updated_at: now, last_seen_at: now,
    secret_hash: secretHash, owner_id: ownerId, install_hash: installHash ?? existing?.install_hash ?? null,
  };
  if (!await upsertDevice(c.env.DB, row)) return gateResponse(409, 'snapshot_changed', 'Subscription changed. Refresh and retry.');
  if (existing && !existing.owner_id && ownerId) {
    await claimDeviceOwner(c.env.DB, { ...existing, secret_hash: secretHash, claim_version: existing.claim_version + (existing.secret_hash !== secretHash ? 1 : 0) }, ownerId);
  }
  const saved = await getDeviceById(c.env.DB, row.id);
  if (!saved || saved.secret_hash !== secretHash) return gateResponse(409, 'snapshot_changed', 'The device was removed. Register it again.');
  if (!existing) await joinDefaultGroup(c.env.DB, row.id);
  if (user && !await activateRegistration(c.env.DB, saved, user))
    return gateResponse(409, 'snapshot_changed', 'Registration changed. Refresh and retry.');

  return c.json({
    success: true, id: row.id, deviceKey: saved.device_key,
    group: (await groupsOfDevice(c.env.DB, row.id))[0] ?? '',
    userId: row.user_id, approval: deviceApproval(saved.disabled), pending: Boolean(saved.disabled),
    ...(isAccountsMode(c.env) ? { owned: Boolean(user) && saved.owner_id === user?.userId, ownedByOther: Boolean(saved.owner_id && saved.owner_id !== user?.userId) } : {}),
    ...(deviceSecret ? { deviceSecret } : {}),
  });
});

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
  const values = ['limit', 'before', 'since', 'until'].map((name) => {
    const raw = c.req.query(name);
    if (raw === undefined) return undefined;
    const n = Number(raw);
    return !raw.trim() || !Number.isSafeInteger(n) ? errorResponse(400, `Invalid ${name}`) : n;
  });
  const error = values.find((v) => v instanceof Response);
  if (error instanceof Response) return error;
  const [limit, before, since, until] = values as (number | undefined)[];
  const severity = c.req.query('severity');
  if (severity !== undefined && !(SEVERITIES as readonly string[]).includes(severity)) return errorResponse(400, 'Invalid severity');
  return {
    group: c.req.query('group') || undefined, limit, before, since, until, cursor,
    q: c.req.query('q') || undefined, source: c.req.query('source'), severity,
    fingerprint: c.req.query('fingerprint'), grouped, silenced, occurrencesOf: c.req.query('occurrencesOf'),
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
  if (c.get('device').owner_id !== user.userId || c.get('device').push_session_id !== user.sessionId) {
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
  const owners = tokens.some((t) => t.owner_id)
    ? new Map((await listUsersWithDeviceCounts(c.env.DB)).map((u) => [u.id, { email: u.email, name: u.name }]))
    : null;
  return c.json({
    success: true,
    tokens: tokens.map((t) => ({ ...publicToken(t), ...(t.owner_id ? { owner: owners?.get(t.owner_id) ?? null } : {}) })),
  });
});

api.post('/api/admin/tokens', requireScope('admin'), async (c) => {
  const body = await readJsonObj<{ name?: unknown; scopes?: unknown; expiresAt?: unknown }>(c);
  if (body instanceof Response) return body;
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  if (!name) return errorResponse(400, 'name is required');
  if (!Array.isArray(body.scopes) || !body.scopes.length || !body.scopes.every(isScope)) {
    return errorResponse(400, 'scopes must be a non-empty array of "notify", "send", "read" or "admin"');
  }
  const scopes = [...new Set(body.scopes as Scope[])];
  const expiresAt = body.expiresAt;
  if (expiresAt !== undefined && (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()))
    return errorResponse(400, 'expiresAt must be a future Unix timestamp in milliseconds');
  const token = newApiToken();
  const row: ApiTokenRow = {
    expires_at: expiresAt ?? null,
    id: crypto.randomUUID(), name, token_hash: await sha256Hex(token), scopes: JSON.stringify(scopes),
    created_at: Date.now(), last_used_at: null, revoked_at: null, owner_id: null,
  };
  await insertApiToken(c.env.DB, row);
  return c.json({ success: true, token, apiToken: publicToken(row) });
});

api.delete('/api/admin/tokens/:id', requireScope('admin'), async (c) =>
  (await revokeApiToken(c.env.DB, c.req.param('id'))) === 0 ? errorResponse(404, 'Token not found or already revoked') : c.json({ success: true }));

// ---------------------------------------------------------------- device API

const selfDevice = (device: DeviceRow, groups: string[]) => ({
  id: device.id, name: device.name, deviceKey: device.device_key, ...groupFields(groups),
  mutedGroups: parseJsonArray(device.muted_groups), claimVersion: device.claim_version,
  approval: deviceApproval(device.disabled), pending: Boolean(device.disabled),
  platform: device.platform, createdAt: device.created_at, lastSeenAt: device.last_seen_at,
});

function deviceAccount(c: Context<AppEnv>, device: DeviceRow, user: Awaited<ReturnType<typeof optionalUser>>) {
  if (!isAccountsMode(c.env)) return undefined;
  const owner = !device.owner_id ? 'none' : device.owner_id === user?.userId ? 'you' : 'other';
  return { signedIn: Boolean(user), owner, ...(user ? { userId: user.userId, email: user.email, name: user.name } : {}) };
}

api.post('/api/me/seen', (c) => c.body(null, 204));

api.get('/api/me', async (c) => {
  const device = c.get('device');
  const [user, groups, hash] = await Promise.all([
    optionalUser(c), groupsOfDevice(c.env.DB, device.id),
    subscriptionHash(device.endpoint, device.p256dh, device.auth),
  ]);
  const account = deviceAccount(c, device, user);
  const permitted = !account || account.owner === 'you' || !device.owner_id;
  const needsActivation = account?.owner === 'you' && device.push_session_id !== user?.sessionId;
  return c.json({ success: true, subscriptionHash: permitted ? hash : undefined, needsActivation,
    device: { ...selfDevice(device, permitted ? groups : []), ...(account ? { account } : {}),
      ...(!permitted ? { deviceKey: '', name: '', mutedGroups: [], userId: null } : {}) } });
});

const ownerMutation: MiddlewareHandler<AppEnv> = async (c, next) => {
  const device = c.get('device');
  if (isAccountsMode(c.env) && device.owner_id && (await optionalUser(c))?.userId !== device.owner_id)
    return gateResponse(403, 'claim_required', 'Sign in as the owner to modify this registration.');
  await next();
};

api.put('/api/me/subscription', ownerMutation, async (c) => {
  const device = c.get('device');
  const body = await readJsonObj<{ recovery?: boolean; previousHash?: unknown; endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }>(c);
  if (body instanceof Response) return body;
  const { endpoint, keys, previousHash } = body;
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') ||
      typeof keys?.p256dh !== 'string' || !keys.p256dh || typeof keys.auth !== 'string' || !keys.auth ||
      typeof previousHash !== 'string' || !await validSubscription(c.env, endpoint, keys.p256dh, keys.auth)) return errorResponse(400, 'Missing or invalid subscription');
  if (body.recovery && device.disabled !== 0) return errorResponse(409, 'Device is not active');
  if (previousHash !== await subscriptionHash(device.endpoint, device.p256dh, device.auth) ||
      !await updateSubscription(c.env.DB, device, endpoint, keys.p256dh, keys.auth)) {
    return errorResponse(409, 'Subscription changed or endpoint already registered');
  }
  return c.body(null, 204);
});

api.patch('/api/me', ownerMutation, async (c) => {
  const device = c.get('device');
  const body = await readJsonObj<Record<string, unknown>>(c);
  if (body instanceof Response) return body;
  const forbidden = Object.keys(body).filter((k) => k !== 'name' && k !== 'mutedGroups');
  if (forbidden.length) return errorResponse(400, `Cannot change ${forbidden.join(', ')}`);
  const fields: Parameters<typeof updateDeviceFields>[2] = {};
  if (body.name !== undefined) fields.name = String(body.name).slice(0, 100);
  if (body.mutedGroups !== undefined) {
    if (!Array.isArray(body.mutedGroups)) return errorResponse(400, 'mutedGroups must be an array');
    fields.muted_groups = JSON.stringify([...new Set(body.mutedGroups.map((g) => String(g).trim()).filter(Boolean))]);
  }
  await updateDeviceFields(c.env.DB, device.id, fields);
  const [updated, groups] = await Promise.all([getDeviceById(c.env.DB, device.id), groupsOfDevice(c.env.DB, device.id)]);
  return c.json({ success: true, device: selfDevice(updated ?? device, groups) });
});

api.get('/api/me/messages', async (c) => {
  const device = c.get('device');
  if (device.disabled) return c.json({ success: true, messages: [], nextCursor: null, groups: [], unread: 0 });
  const options = eventListOptions(c);
  if (options instanceof Response) return options;
  return c.json({ success: true, ...(await listDeviceEventMessages(c.env.DB, device, { ...options, open: c.req.query('open') === '1', facets: c.req.query('facets') !== '0' })) });
});

api.get('/api/me/summary', async (c) => {
  const device = c.get('device');
  if (device.disabled) return c.json({ success: true, unread: 0, groups: [] });
  return c.json({ success: true, ...(await getDeviceInboxSummary(c.env.DB, device)) });
});

api.post('/api/me/messages/read-all', async (c) => {
  const device = c.get('device');
  if (!device.disabled) await markAllDeviceMessagesRead(c.env.DB, device);
  return c.json({ success: true, unread: 0 });
});

api.get('/api/me/messages/:id', async (c) => {
  const device = c.get('device');
  const message = device.disabled ? null : await getDeviceMessage(c.env.DB, device, c.req.param('id'));
  return message ? c.json({ success: true, message }) : errorResponse(404, 'Message not found');
});

async function setDeviceMessageRead(c: Context<AppEnv>, read: boolean): Promise<Response> {
  const device = c.get('device');
  const message = device.disabled ? null : await getDeviceMessage(c.env.DB, device, c.req.param('id') ?? '');
  if (!message) return errorResponse(404, 'Message not found');
  const stmts = read ? markDeviceMessageReadStatements(c.env.DB, device, message.id) : [markDeviceMessageUnreadStatement(c.env.DB, device, message.id)];
  const res = await c.env.DB.batch([...stmts, countDeviceUnreadStatement(c.env.DB, device)]);
  return c.json({ success: true, unread: (res[res.length - 1] as D1Result<{ count: number }>).results[0]?.count ?? 0 });
}

api.post('/api/me/messages/:id/read', (c) => setDeviceMessageRead(c, true));
api.post('/api/me/messages/:id/unread', (c) => setDeviceMessageRead(c, false));

api.delete('/api/me/messages/:id', async (c) => {
  const device = c.get('device');
  const changed = device.disabled ? 0 : await hideDeviceMessage(c.env.DB, device, c.req.param('id'));
  return changed === 0 ? errorResponse(404, 'Message not found') : c.json({ success: true, unread: await countDeviceUnread(c.env.DB, device) });
});

type AnswerBody = { choice?: unknown; text?: unknown; assertion?: AuthenticationResponseJSON };

async function questionAndAnswer(c: Context<AppEnv>): Promise<Response | { message: MessageRow; answer: string; typed: boolean; body: AnswerBody | null }> {
  const device = c.get('device');
  const message = device.disabled ? null : await getDeviceMessage(c.env.DB, device, c.req.param('id') ?? '');
  if (!message) return errorResponse(404, 'Message not found');
  if (message.choices === null) return errorResponse(400, 'This message is not a question');
  const choices = parseJsonArray(message.choices);
  const body = await c.req.json<AnswerBody>().catch(() => null);
  if (body?.text !== undefined) {
    if (!message.allow_text) return errorResponse(400, 'This question takes one of its choices, not text');
    const text = normalizeTextAnswer(body.text);
    return text ? { message, answer: text, typed: true, body } : errorResponse(400, 'text must not be empty');
  }
  const choice = typeof body?.choice === 'string' ? body.choice : '';
  return choices.includes(choice)
    ? { message, answer: choice, typed: false, body }
    : errorResponse(400, choices.length ? `choice must be one of: ${choices.join(', ')}` : 'text is required');
}

api.post('/api/me/messages/:id/answer/challenge', async (c) => {
  const parsed = await questionAndAnswer(c);
  if (parsed instanceof Response) return parsed;
  const { message, answer, typed } = parsed;
  if (!answerNeedsPasskey(message, answer, typed)) return errorResponse(400, "This answer doesn't need a passkey");
  const owner = deviceOwner(c.env, c.get('device'));
  const options = owner ? await answerOptions(c.env, c.req.raw, owner, message.id, answer) : null;
  return options ? c.json({ success: true, options }) : gateResponse(409, 'passkey_not_enrolled', 'Enroll a passkey to give this answer.');
});

api.post('/api/me/messages/:id/answer', async (c) => {
  const device = c.get('device');
  const parsed = await questionAndAnswer(c);
  if (parsed instanceof Response) return parsed;
  const { message, answer: choice, typed, body } = parsed;
  let verified = false;
  if (answerNeedsPasskey(message, choice, typed)) {
    const owner = deviceOwner(c.env, device);
    verified = owner !== null && typeof body?.assertion === 'object' && body.assertion !== null &&
      (await verifyAnswer(c.env, c.req.raw, owner, message.id, choice, body.assertion));
    if (!verified) return gateResponse(403, 'passkey_required', 'Confirm this answer with your passkey.');
  }
  let recorded: boolean;
  try { recorded = await answerQuestion(c.env.DB, message.id, choice, device.name, verified, device.id, device.notification_identity, device.owner_id, isAccountsMode(c.env) ? device.push_session_id ?? undefined : undefined); }
  catch { reportClosureFailure(); return errorResponse(503, 'Question closure unavailable; please retry'); }
  if (!recorded && !await getDeviceMessage(c.env.DB, device, message.id)) return errorResponse(404, 'Message not found');
  const batchResults = await c.env.DB.batch([
    ...markDeviceMessageReadStatements(c.env.DB, device, message.id),
    getQuestionStatement(c.env.DB, message.id),
    countDeviceUnreadStatement(c.env.DB, device),
  ]);
  const qRow = (batchResults[batchResults.length - 2] as D1Result<QuestionRow>).results[0];
  const question = qRow ? toQuestion(qRow) : null;
  const unread = (batchResults[batchResults.length - 1] as D1Result<{ count: number }>).results[0]?.count ?? 0;
  if (!recorded) return c.json({ success: false, error: question?.expired ? 'This question has expired' : 'Already answered', question }, question?.expired ? 410 : 409);
  c.executionCtx.waitUntil(wakeAnswerWaiters(c.env, message.id));
  c.executionCtx.waitUntil(runQuestionClosures(c.env, {}, message.id).catch(reportClosureFailure));
  return c.json({ success: true, question, unread });
});

// ---------------------------------------------------------------- questions API

const MAX_QUESTION_WAIT_SECONDS = 60;

// Only the original credential may withdraw its still-open question.
api.post('/api/questions/:id/cancel', requireScope('send'), async (c) => {
  const id = c.req.param('id');
  const now = Date.now();
  const row = await c.env.DB.prepare(`UPDATE messages SET closed_at = ?, deadline_at = ?
    WHERE id = ? AND asked_by = ? AND choices IS NOT NULL AND answer IS NULL AND closed_at IS NULL
      AND deadline_at > ? RETURNING id`).bind(now, now, id, askerKey(c.get('principal')), now).first();
  if (!row) return errorResponse(404, 'Open question not found');
  c.executionCtx.waitUntil(wakeAnswerWaiters(c.env, id));
  c.executionCtx.waitUntil(runQuestionClosures(c.env, {}, id).catch(reportClosureFailure));
  return c.json({ success: true });
});

api.get('/api/questions/:id', requireScope('send'), async (c) => {
  const askedBy = await questionAsker(c.env.DB, c.req.param('id'));
  if (askedBy === undefined || !mayReadAnswer(c.get('principal'), askedBy)) return errorResponse(404, 'Question not found');
  const wait = Math.min(Math.max(toInt(c.req.query('wait')) ?? 0, 0), MAX_QUESTION_WAIT_SECONDS);
  const question = await waitForAnswer(c.env.DB, c.req.param('id'), wait * 1000, answerPause(c.env, c.req.param('id')));
  return question ? c.json({ success: true, question }) : errorResponse(404, 'Question not found');
});

// ---------------------------------------------------------------- admin API

api.get('/api/admin/stats', requireScope('read'), async (c) => {
  const [[devRes, logRes], questionClosures] = await Promise.all([
    c.env.DB.batch([deviceStatsStatement(c.env.DB), pushLogStatsStatement(c.env.DB, Date.now() - 24 * 3600_000)]),
    closureStats(c.env.DB),
  ]);
  const devRow = (devRes as D1Result<{ total: number; disabled: number }>).results[0];
  const logs = Object.fromEntries(((logRes as D1Result<{ status: string; count: number }>).results ?? []).map((r) => [r.status, r.count]));
  return c.json({
    success: true, questionClosures,
    devices: { total: devRow?.total ?? 0, disabled: devRow?.disabled ?? 0 },
    last24h: { sent: logs.sent ?? 0, failed: logs.failed ?? 0, skipped: logs.skipped ?? 0 },
  });
});

api.post('/api/send', requireScope('notify'), (c) => handleSendRequest(c, false));
api.post('/api/schedule', requireScope('notify'), (c) => handleSendRequest(c, true));

api.get('/api/scheduled', requireScope('read'), async (c) => {
  const params = parseListQuery(c, SCHEDULED_STATUSES);
  if (params instanceof Response) return params;
  const page = await listScheduled(c.env.DB, params);
  return c.json({
    success: true, nextCursor: page.nextCursor,
    scheduled: page.items.map((r) => ({ id: r.id, scheduledAt: r.scheduled_at, status: r.status, createdAt: r.created_at, sentAt: r.sent_at, error: r.error, payload: hasScope(c.get('principal'), 'admin') ? safeJson<unknown>(r.payload, null) : undefined })),
  });
});

api.delete('/api/scheduled/:id', requireScope('admin'), async (c) =>
  (await cancelScheduled(c.env.DB, c.req.param('id'))) === 0 ? errorResponse(404, 'Scheduled push not found or already processed') : c.json({ success: true }));

api.get('/api/devices', requireScope('read'), async (c) => {
  const [devices, groups, users] = await Promise.all([
    listDevices(c.env.DB), deviceGroupNames(c.env.DB),
    isAccountsMode(c.env) ? listUsersWithDeviceCounts(c.env.DB) : Promise.resolve(null),
  ]);
  const owners = users ? new Map(users.map((u) => [u.id, { id: u.id, email: u.email, name: u.name }])) : null;
  return c.json({
    success: true, count: devices.length,
    devices: devices.map((d) => ({ ...publicDevice(d, groups.get(d.id) ?? []), ...(!hasScope(c.get('principal'), 'admin') ? { deviceKey: undefined } : {}), ...(owners ? { owner: (d.owner_id && owners.get(d.owner_id)) || null } : {}) })),
  });
});

const BULK_ACTIONS = ['approve', 'disable', 'delete', 'addToGroup'] as const;
const BULK_MAX_DEVICES = 500;

api.post('/api/devices/bulk', requireScope('admin'), async (c) => {
  const body = await readJsonObj<{ ids?: unknown; action?: unknown; group?: unknown; ownerId?: unknown }>(c);
  if (body instanceof Response) return body;
  const action = BULK_ACTIONS.find((a) => a === body.action);
  if (!action) return errorResponse(400, `action must be one of ${BULK_ACTIONS.join(', ')}`);
  if (!Array.isArray(body.ids) || !body.ids.length || body.ids.some((id) => typeof id !== 'string')) return errorResponse(400, 'ids must be a non-empty array of device ids');
  const ids = [...new Set(body.ids as string[])];
  if (ids.length > BULK_MAX_DEVICES) return errorResponse(400, `At most ${BULK_MAX_DEVICES} devices per request`);

  let change: Parameters<typeof bulkChangeDevices>[2];
  if (action === 'approve' || action === 'disable') change = { kind: 'disabled', disabled: action === 'disable' };
  else if (action === 'delete') change = { kind: 'delete' };
  else {
    const name = typeof body.group === 'string' ? body.group.trim() : '';
    const group = name ? (await getGroupsByNames(c.env.DB, [name])).get(name) : undefined;
    if (!group) return errorResponse(400, 'group must name an existing group');
    change = { kind: 'addToGroup', groupId: group.id };
  }
  const changed = new Set(await bulkChangeDevices(c.env.DB, ids, change));
  return c.json({ success: true, action, changed: changed.size, missing: ids.filter((id) => !changed.has(id)) });
});

api.patch('/api/devices/:id', requireScope('admin'), async (c) => {
  const body = await readJsonObj<{ name?: string; groups?: unknown; group?: unknown; mutedGroups?: string[]; tags?: unknown; disabled?: boolean; ownerId?: string | null }>(c);
  if (body instanceof Response) return body;
  const device = await getDeviceById(c.env.DB, c.req.param('id'));
  if (!device) return errorResponse(404, 'Device not found');
  if (body.mutedGroups !== undefined && !Array.isArray(body.mutedGroups)) return errorResponse(400, 'mutedGroups must be an array');
  if (body.tags !== undefined) return errorResponse(400, 'tags were merged into device groups: use groups');

  let groupNames: string[] | undefined;
  if (body.groups !== undefined) {
    if (!Array.isArray(body.groups)) return errorResponse(400, 'groups must be an array of group names');
    groupNames = body.groups.map((g) => String(g).trim());
  } else if (body.group !== undefined) groupNames = [String(body.group).trim()];

  let groupIds: number[] | undefined;
  if (groupNames) {
    const found = await getGroupsByNames(c.env.DB, groupNames);
    const unknown = groupNames.filter((name) => !found.has(name));
    if (unknown.length) return errorResponse(400, `Unknown group: ${unknown.join(', ')}`);
    groupIds = groupNames.map((name) => found.get(name)!.id);
  }
  if (body.ownerId !== undefined) return errorResponse(400, 'Registration owners are immutable. Revoke the registration instead.');
  const fields: Parameters<typeof updateDeviceFields>[2] = {};
  if (body.name !== undefined) fields.name = String(body.name).slice(0, 100);
  if (body.mutedGroups !== undefined) fields.muted_groups = JSON.stringify(body.mutedGroups.map(String));
  if (body.disabled !== undefined) fields.disabled = body.disabled ? DEVICE_DISABLED : 0;
  await updateDeviceFields(c.env.DB, device.id, fields);
  if (groupIds) await setDeviceGroups(c.env.DB, device.id, groupIds);
  const [updated, deviceGroups] = await Promise.all([getDeviceById(c.env.DB, device.id), groupsOfDevice(c.env.DB, device.id)]);
  return c.json({ success: true, device: updated ? publicDevice(updated, deviceGroups) : null });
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
function parseGroupName(value: unknown): string | { error: string } {
  const name = typeof value === 'string' ? value.trim() : '';
  return !name ? { error: 'name is required' } : name.length > GROUP_NAME_MAX ? { error: `name must be at most ${GROUP_NAME_MAX} characters` } : name;
}
const publicGroup = (row: { id: number; name: string; created_at: number; device_count?: number }) => ({
  id: row.id, name: row.name, isDefault: row.id === DEFAULT_GROUP_ID, deviceCount: row.device_count ?? 0, createdAt: row.created_at,
});
const groupIdParam = (c: Context<AppEnv>) => { const id = Number(c.req.param('id')); return Number.isInteger(id) && id > 0 ? id : null; };

api.get('/api/groups', requireScope('admin'), async (c) => c.json({ success: true, groups: (await listGroups(c.env.DB)).map(publicGroup) }));
api.post('/api/groups', requireScope('admin'), async (c) => {
  const body = await readJsonObj<{ name?: unknown }>(c);
  if (body instanceof Response) return body;
  const name = parseGroupName(body.name);
  if (typeof name !== 'string') return errorResponse(400, name.error);
  const row = await createGroup(c.env.DB, name);
  return row ? c.json({ success: true, group: publicGroup(row) }) : errorResponse(409, `A group named "${name}" already exists`);
});
api.patch('/api/groups/:id', requireScope('admin'), async (c) => {
  const id = groupIdParam(c);
  const group = id ? await getGroupById(c.env.DB, id) : null;
  if (!group) return errorResponse(404, 'Group not found');
  const body = await readJsonObj<{ name?: unknown }>(c);
  if (body instanceof Response) return body;
  const name = parseGroupName(body.name);
  if (typeof name !== 'string') return errorResponse(400, name.error);
  if (name !== group.name && !(await renameGroup(c.env.DB, group.id, name))) return errorResponse(409, `A group named "${name}" already exists`);
  const updated = (await listGroups(c.env.DB)).find((g) => g.id === group.id);
  return c.json({ success: true, group: publicGroup(updated ?? { ...group, name }) });
});
api.delete('/api/groups/:id', requireScope('admin'), async (c) => {
  const id = groupIdParam(c);
  if (id === DEFAULT_GROUP_ID) return errorResponse(400, 'The default group cannot be deleted');
  return (id ? await deleteGroup(c.env.DB, id) : 0) === 0 ? errorResponse(404, 'Group not found') : c.json({ success: true });
});

api.get('/api/messages', requireScope('read'), async (c) => {
  const options = eventListOptions(c);
  if (options instanceof Response) return options;
  const result = await listEventMessages(c.env.DB, options);
  return c.json({ success: true, ...result, messages: result.messages.map(m => readableMessage(c.get('principal'), m)) });
});
api.post('/api/messages/read-all', requireScope('admin'), async (c) => { await markAllMessagesRead(c.env.DB); return c.json({ success: true, unread: 0 }); });
api.get('/api/messages/:id', requireScope('read'), async (c) => {
  const message = await getMessage(c.env.DB, c.req.param('id'));
  return message ? c.json({ success: true, message: readableMessage(c.get('principal'), message) }) : errorResponse(404, 'Message not found');
});
api.post('/api/messages/:id/read', requireScope('admin'), async (c) => {
  const message = await getMessage(c.env.DB, c.req.param('id'));
  if (!message) return errorResponse(404, 'Message not found');
  const res = await c.env.DB.batch([...markMessageReadStatements(c.env.DB, message.id), countUnreadStatement(c.env.DB)]);
  return c.json({ success: true, unread: (res[res.length - 1] as D1Result<{ count: number }>).results[0]?.count ?? 0 });
});
api.delete('/api/messages/:id', requireScope('admin'), async (c) =>
  (await deleteMessage(c.env.DB, c.req.param('id'))) === 0 ? errorResponse(404, 'Message not found') : c.json({ success: true, unread: await countUnread(c.env.DB) }));

api.get('/api/logs', requireScope('read'), async (c) => {
  const params = parseListQuery(c, PUSH_LOG_STATUSES);
  if (params instanceof Response) return params;
  const page = await listPushLogs(c.env.DB, {
    ...params, deviceId: c.req.query('device') || undefined, since: toInt(c.req.query('since')), until: toInt(c.req.query('until')),
  });
  return c.json({ success: true, logs: page.items, nextCursor: page.nextCursor });
});
