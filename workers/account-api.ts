import { newInstallCookie } from './install';
import { Hono, type Context } from 'hono';
import {
  ADMIN_SESSION_TTL_MS,
  createAuth,
  getUserSession,
  hasUserSessionCookie,
  isAccountsMode,
  type Auth,
  type UserSession,
} from './accounts';
import {
  assignUnownedDevices,
  claimInvite,
  completePasswordReset,
  countActiveAdmins,
  countUsers,
  deleteOpenInvite,
  deleteSessionByToken,
  deleteUser,
  findOpenInvite,
  findDeviceReset,
  getUserByEmail,
  getUserById,
  insertInvite,
  listOpenInvites,
  listUsersWithDeviceCounts,
  markEmailVerified,
  releaseInvite,
  setSessionKind,
  setUserBanned,
  setUserRole,
  type InviteRow,
  type UserRow,
} from './account-store';
import {
  accountLimitResponse,
  authFailure,
  errorResponse,
  isSafeMethod,
  isSameOrigin,
  newApiToken,
  overAccountLimit,
  overRecoveryLimit,
  requireDevice,
  requireScope,
  type AppEnv,
} from './auth';
import {
  DEVICE_DISABLED,
  deviceGroupNames,
  getDeviceById,
  groupsOfDevice,
  insertApiToken,
  listApiTokensByOwner,
  listDevicesByOwner,
  revokeApiToken,
  claimDeviceOwner, activateRegistration,
  deviceApproval,
  updateDeviceFields,
} from './store';
import { deliverMessage } from './deliver';
import { emailEnabled, linkEmail, sendAccountEmail } from './mailer';
import {
  FRESH_SESSION_MS,
  deleteCredential,
  listCredentials,
  publicCredential,
  registrationOptions,
  type RegistrationBody,
  verifyRegistration,
} from './passkeys';
import type { ApiTokenRow, DeviceRow, Env, MessageInput } from './types';
import { b64url, credentialsEqual, groupFields, parseJsonArray, sha256Hex } from './util';

/**
 * User accounts (AUTH_MODE=accounts): Better Auth's own routes under /api/auth, plus
 * bootstrap, dashboard sign-in, invites and user management. Everything here except
 * GET /api/account/mode answers 404 in master mode.
 */
export const accountApi = new Hono<AppEnv>();

export const INVITE_TTL_MS = 48 * 3600_000;
export const SELF_RESET_TTL_MS = 30 * 60_000;
export const ADMIN_RESET_TTL_MS = 24 * 3600_000;
const ROLES = ['admin', 'user'] as const;
type Role = (typeof ROLES)[number];

const BETTER_AUTH_ROUTES = new Set([
  'get-session', 'sign-in/email', 'sign-out', 'change-password',
  'list-sessions', 'revoke-session', 'revoke-sessions', 'revoke-other-sessions',
]);
const PASSWORD_ROUTES = new Set(['sign-in/email', 'change-password']);

accountApi.get('/api/account/mode', async (c) => {
  if (!isAccountsMode(c.env)) return c.json({ success: true, mode: 'master' });
  return c.json({ success: true, mode: 'accounts', hasUsers: (await countUsers(c.env.DB)) > 0, emailEnabled: emailEnabled(c.env) });
});

async function accountsOnly(c: Context<AppEnv>, next: () => Promise<void>) {
  if (!isAccountsMode(c.env)) return errorResponse(404, 'Not Found');
  await next();
}
for (const path of ['/api/auth/*', '/api/account/*', '/api/admin/users', '/api/admin/users/*', '/api/admin/invites', '/api/admin/invites/*']) {
  accountApi.use(path, accountsOnly);
}

// ---------------------------------------------------------------- Better Auth

accountApi.all('/api/auth/*', async (c) => {
  const route = c.req.path.slice('/api/auth/'.length);
  if (!BETTER_AUTH_ROUTES.has(route)) return errorResponse(404, 'Not Found');
  if (PASSWORD_ROUTES.has(route)) {
    const body = await c.req.raw.clone().json<{ email?: unknown }>().catch((): { email?: unknown } => ({}));
    if (await overAccountLimit(c.env, c.req.raw, typeof body.email === 'string' ? body.email : undefined)) return accountLimitResponse();
  }
  return (await createAuth(c.env, c.req.raw)).handler(c.req.raw);
});

interface Credentials { email: string; name: string; password: string; }

function readCredentials(body: Record<string, unknown>, { needName }: { needName: boolean }): Credentials | Response {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return errorResponse(400, 'A valid email is required');
  if (needName && !name) return errorResponse(400, 'name is required');
  if (password.length < 10 || password.length > 256) return errorResponse(400, 'password must be 10 to 256 characters');
  return { email, name, password };
}

async function jsonBody(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  return body && typeof body === 'object' ? body : {};
}

const apiErrorStatus = (err: unknown): number | null =>
  err && typeof err === 'object' && 'statusCode' in err && typeof err.statusCode === 'number' ? err.statusCode : null;

async function startSession(c: Context<AppEnv>, auth: Auth, { email, password }: { email: string; password: string }, kind: 'client' | 'admin') {
  let result;
  try {
    result = await auth.api.signInEmail({ body: { email, password, rememberMe: true }, headers: c.req.raw.headers, returnHeaders: true });
  } catch (err) {
    const status = apiErrorStatus(err);
    if (status === 401) return authFailure(c.env, c.req.raw, 'Invalid email or password.');
    if (status === 403) return errorResponse(403, 'This account is disabled.');
    throw err;
  }
  const { headers, response } = result;
  const user = response.user as { id: string; email: string; name: string; role?: string | null };
  const role = user.role ?? 'user';
  if (kind === 'admin') {
    if (role !== 'admin') { await deleteSessionByToken(c.env.DB, response.token); return errorResponse(403, 'This account is not an administrator.'); }
    await setSessionKind(c.env.DB, response.token, 'admin');
  }
  for (const cookie of headers.getSetCookie()) {
    c.header('Set-Cookie', kind === 'admin' ? cookie.replace(/Max-Age=\d+/i, `Max-Age=${ADMIN_SESSION_TTL_MS / 1000}`) : cookie, { append: true });
  }
  return { id: user.id, email: user.email, name: user.name, role };
}

const publicUser = (user: UserRow & { deviceCount?: number }) => ({
  id: user.id, email: user.email, name: user.name, role: user.role ?? 'user',
  banned: Boolean(user.banned), createdAt: new Date(user.createdAt).getTime(),
  ...(user.deviceCount === undefined ? {} : { deviceCount: user.deviceCount }),
});

const publicInvite = (invite: InviteRow) => ({
  id: invite.id, email: invite.email, role: invite.role, createdAt: invite.createdAt, expiresAt: invite.expiresAt,
});

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

export function newInviteCode(): string {
  const chars: string[] = [];
  while (chars.length < 8) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      // Rejection sampling preserves uniform distribution.
      if (byte < 240 && chars.length < 8) chars.push(CODE_ALPHABET[byte % CODE_ALPHABET.length]);
    }
  }
  return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}

export const normalizeInviteCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

async function findInvite(c: Context<AppEnv>, body: Record<string, unknown>, purpose: 'invite' | 'reset' = 'invite'): Promise<(InviteRow & { proof?: { deviceId: string; sessionId: string; identity: string } }) | null> {
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  const code = typeof body.code === 'string' ? normalizeInviteCode(body.code) : '';
  if (purpose === 'reset' && token.startsWith('device:')) {
    const user = await optionalUser(c);
    if (!user) return null;
    const device = await requireDevice(c.req.raw, c.env);
    if (device instanceof Response || device.disabled || device.owner_id !== user.userId || device.push_session_id !== user.sessionId) return null;
    const reset = await findDeviceReset(c.env.DB, token.slice(7), user.userId);
    return reset && { ...reset, proof: { deviceId: device.id, sessionId: user.sessionId, identity: device.notification_identity } };
  }
  return !token && code.length !== 8 ? null : findOpenInvite(c.env.DB, await sha256Hex(token || code), purpose, Date.now());
}

async function createOneTimeLink(c: Context<AppEnv>, fields: { purpose: 'invite' | 'reset'; email: string; role: string; userId: string | null; ttlMs: number }) {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const code = newInviteCode();
  const now = Date.now();
  const row: InviteRow = {
    id: crypto.randomUUID(), purpose: fields.purpose, userId: fields.userId, email: fields.email, role: fields.role,
    tokenHash: await sha256Hex(token), codeHash: await sha256Hex(normalizeInviteCode(code)),
    createdBy: c.get('principal')?.userId ?? null, createdAt: now, expiresAt: now + fields.ttlMs, usedAt: null,
  };
  await insertInvite(c.env.DB, row);
  // Fragment token never touches server or proxy logs.
  const page = fields.purpose === 'invite' ? 'join' : 'reset';
  return { row, url: `${new URL(c.req.url).origin}/${page}#${token}`, code };
}

async function deliverReset(env: Env, user: UserRow, url: string, code: string, requestId: string): Promise<void> {
  const input: MessageInput = {
    title: 'Reset your biubiubiu password', subtitle: '',
    body: 'Open the app to review this request. If you did not request it, ignore it.',
    markdown: false, url: new URL('/reset#device:' + requestId, url).href, group: 'account', level: 'timeSensitive', isArchive: false,
  };
  await Promise.allSettled([
    deliverMessage(env, input, { ownerScope: user.id }),
    sendAccountEmail(env, {
      to: user.email, subject: 'Reset your biubiubiu password',
      ...linkEmail({
        intro: 'Someone asked to reset the password for this biubiubiu account. Open this link within 30 minutes to choose a new one:',
        url, code, footer: "If you didn't ask for this, ignore this email; your password stays the same.",
      }),
    }),
  ]);
}

// ---------------------------------------------------------------- bootstrap and sign-in

accountApi.post('/api/account/bootstrap', async (c) => {
  const body = await jsonBody(c);
  const credentials = readCredentials(body, { needName: true });
  if (credentials instanceof Response) return credentials;
  if (await overAccountLimit(c.env, c.req.raw, credentials.email)) return accountLimitResponse();
  const masterKey = typeof body.masterKey === 'string' ? body.masterKey.trim() : '';
  if (!(await credentialsEqual(masterKey, c.env.MASTER_KEY))) return authFailure(c.env, c.req.raw, 'Invalid master key.');
  if ((await countUsers(c.env.DB)) > 0) return errorResponse(409, 'An admin account already exists.');

  const auth = await createAuth(c.env, c.req.raw);
  const { user } = await auth.api.createUser({
    body: { email: credentials.email, password: credentials.password, name: credentials.name, role: 'admin' },
  });
  await markEmailVerified(c.env.DB, user.id);
  const devicesAssigned = await assignUnownedDevices(c.env.DB, user.id);
  const session = await startSession(c, auth, credentials, 'admin');
  return session instanceof Response ? session : c.json({ success: true, user: session, devicesAssigned });
});

accountApi.post('/api/account/admin-session', async (c) => {
  const body = await jsonBody(c);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) return errorResponse(400, 'email and password are required');
  if (await overAccountLimit(c.env, c.req.raw, email)) return accountLimitResponse();
  const session = await startSession(c, await createAuth(c.env, c.req.raw), { email, password }, 'admin');
  return session instanceof Response ? session : c.json({ success: true, user: session });
});

accountApi.post('/api/account/invite/lookup', async (c) => {
  if (await overAccountLimit(c.env, c.req.raw)) return accountLimitResponse();
  const invite = await findInvite(c, await jsonBody(c));
  return invite
    ? c.json({ success: true, invite: { email: invite.email, role: invite.role, expiresAt: invite.expiresAt } })
    : authFailure(c.env, c.req.raw, 'This invite is invalid or has expired.');
});

accountApi.post('/api/account/invite/redeem', async (c) => {
  if (await overAccountLimit(c.env, c.req.raw)) return accountLimitResponse();
  const body = await jsonBody(c);
  const invite = await findInvite(c, body);
  if (!invite) return authFailure(c.env, c.req.raw, 'This invite is invalid or has expired.');
  const credentials = readCredentials({ ...body, email: invite.email }, { needName: true });
  if (credentials instanceof Response) return credentials;
  if (await getUserByEmail(c.env.DB, invite.email)) return errorResponse(409, 'An account with this email already exists.');
  if (!(await claimInvite(c.env.DB, invite.id, Date.now()))) return errorResponse(409, 'This invite was already used or has expired.');

  const auth = await createAuth(c.env, c.req.raw);
  let userId: string;
  try {
    const { user } = await auth.api.createUser({
      body: { email: invite.email, password: credentials.password, name: credentials.name, role: invite.role === 'admin' ? 'admin' : 'user' },
    });
    userId = user.id;
  } catch (err) {
    await releaseInvite(c.env.DB, invite.id);
    throw err;
  }
  await markEmailVerified(c.env.DB, userId);
  const session = await startSession(c, auth, credentials, 'client');
  return session instanceof Response ? session : c.json({ success: true, user: session });
});

accountApi.post('/api/account/password-reset/request', async (c) => {
  const body = await jsonBody(c);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email) return errorResponse(400, 'email is required');
  if ((await overAccountLimit(c.env, c.req.raw, email)) || (await overRecoveryLimit(c.env, email))) return accountLimitResponse();
  const user = await getUserByEmail(c.env.DB, email);
  if (user && !user.banned) {
    const { row, url, code } = await createOneTimeLink(c, {
      purpose: 'reset', email: user.email, role: user.role ?? 'user', userId: user.id, ttlMs: SELF_RESET_TTL_MS,
    });
    c.executionCtx.waitUntil(deliverReset(c.env, user, url, code, row.id));
  }
  return c.json({ success: true });
});

accountApi.post('/api/account/password-reset/lookup', async (c) => {
  if (await overAccountLimit(c.env, c.req.raw)) return accountLimitResponse();
  const reset = await findInvite(c, await jsonBody(c), 'reset');
  return reset
    ? c.json({ success: true, reset: { email: reset.email, expiresAt: reset.expiresAt } })
    : authFailure(c.env, c.req.raw, 'This reset link is invalid or has expired.');
});

accountApi.post('/api/account/password-reset', async (c) => {
  if (await overAccountLimit(c.env, c.req.raw)) return accountLimitResponse();
  const body = await jsonBody(c);
  const reset = await findInvite(c, body, 'reset');
  if (!reset?.userId) return authFailure(c.env, c.req.raw, 'This reset link is invalid or has expired.');
  const credentials = readCredentials({ ...body, email: reset.email }, { needName: false });
  if (credentials instanceof Response) return credentials;
  const user = await getUserById(c.env.DB, reset.userId);
  if (!user || user.banned) return authFailure(c.env, c.req.raw, 'This reset link is invalid or has expired.');
  const auth = await createAuth(c.env, c.req.raw);
  const hash = await (await auth.$context).password.hash(credentials.password);
  if (!(await completePasswordReset(c.env.DB, reset.id, user.id, hash, Date.now(), reset.proof))) {
    return errorResponse(409, 'This reset link was already used or has expired.');
  }
  // Recovery committed: failure to auto-sign-in must never invite a second reset.
  try {
    const session = await startSession(c, auth, { email: user.email, password: credentials.password }, 'client');
    if (!(session instanceof Response)) return c.json({ success: true, passwordReset: true, signedIn: true, user: session });
  } catch { /* do not log passwords, tokens, or adapter SQL/binds */ }
  return c.json({ success: true, passwordReset: true, signedIn: false });
});

accountApi.get('/api/admin/users', requireScope('admin'), async (c) => {
  const [users, invites] = await Promise.all([listUsersWithDeviceCounts(c.env.DB), listOpenInvites(c.env.DB, Date.now())]);
  return c.json({ success: true, users: users.map(publicUser), invites: invites.map(publicInvite) });
});

accountApi.patch('/api/admin/users/:id', requireScope('admin'), async (c) => {
  const user = await getUserById(c.env.DB, c.req.param('id'));
  if (!user) return errorResponse(404, 'User not found');
  const { role, banned } = await jsonBody(c);
  if (role !== undefined && !ROLES.includes(role as Role)) return errorResponse(400, 'role must be "admin" or "user"');
  if (banned !== undefined && typeof banned !== 'boolean') return errorResponse(400, 'banned must be a boolean');
  if (user.role === 'admin' && !user.banned && (role === 'user' || banned === true) && (await countActiveAdmins(c.env.DB, user.id)) === 0) {
    return errorResponse(409, 'At least one active admin is required.');
  }
  if (role !== undefined) await setUserRole(c.env.DB, user.id, role as Role);
  if (banned !== undefined) await setUserBanned(c.env.DB, user.id, banned);
  return c.json({ success: true, user: publicUser((await getUserById(c.env.DB, user.id))!) });
});

accountApi.delete('/api/admin/users/:id', requireScope('admin'), async (c) => {
  const user = await getUserById(c.env.DB, c.req.param('id'));
  if (!user) return errorResponse(404, 'User not found');
  if (user.role === 'admin' && !user.banned && (await countActiveAdmins(c.env.DB, user.id)) === 0) {
    return errorResponse(409, 'At least one active admin is required.');
  }
  await deleteUser(c.env.DB, user.id);
  return c.json({ success: true });
});

accountApi.post('/api/admin/invites', requireScope('admin'), async (c) => {
  const body = await jsonBody(c);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const role = body.role ?? 'user';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return errorResponse(400, 'A valid email is required');
  if (!ROLES.includes(role as Role)) return errorResponse(400, 'role must be "admin" or "user"');
  if (await getUserByEmail(c.env.DB, email)) return errorResponse(409, 'An account with this email already exists.');
  const { row, url, code } = await createOneTimeLink(c, { purpose: 'invite', email, role: role as Role, userId: null, ttlMs: INVITE_TTL_MS });
  const emailed = await sendAccountEmail(c.env, {
    to: email, subject: "You're invited to biubiubiu",
    ...linkEmail({
      intro: "You've been invited to a biubiubiu push server. Open this link within 48 hours to create your account:",
      url, code, footer: 'On iPhone, add the app to your Home Screen first, then open /join in it and enter the code.',
    }),
  });
  return c.json({ success: true, invite: publicInvite(row), url, code, emailed });
});

accountApi.post('/api/admin/users/:id/reset', requireScope('admin'), async (c) => {
  const user = await getUserById(c.env.DB, c.req.param('id'));
  if (!user) return errorResponse(404, 'User not found');
  const { url, code, row } = await createOneTimeLink(c, {
    purpose: 'reset', email: user.email, role: user.role ?? 'user', userId: user.id, ttlMs: ADMIN_RESET_TTL_MS,
  });
  const emailed = await sendAccountEmail(c.env, {
    to: user.email, subject: 'Reset your biubiubiu password',
    ...linkEmail({
      intro: 'An administrator started a password reset for your biubiubiu account. Open this link within 24 hours to choose a new password:',
      url, code, footer: "If you didn't expect this, contact your administrator.",
    }),
  });
  return c.json({ success: true, url, code, expiresAt: row.expiresAt, emailed });
});

accountApi.delete('/api/admin/invites/:id', requireScope('admin'), async (c) =>
  (await deleteOpenInvite(c.env.DB, c.req.param('id'))) === 0 ? errorResponse(404, 'Invite not found or already used') : c.json({ success: true }));

export async function optionalUser(c: Context<AppEnv>): Promise<UserSession | null> {
  if (!isAccountsMode(c.env) || !hasUserSessionCookie(c.req.raw)) return null;
  if (!isSafeMethod(c.req.method) && !isSameOrigin(c.req.raw)) return null;
  return getUserSession(c.env, c.req.raw);
}

export const gateResponse = (status: 401 | 403 | 409, reason: string, message: string) =>
  new Response(JSON.stringify({ success: false, error: message, code: status, reason }), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });

async function requireUser(c: Context<AppEnv>, next: () => Promise<void>) {
  if (hasUserSessionCookie(c.req.raw) && !isSafeMethod(c.req.method) && !isSameOrigin(c.req.raw)) return errorResponse(403, 'Cross-origin request rejected.');
  const user = await optionalUser(c);
  if (!user) return gateResponse(401, 'sign_in_required', 'Sign in first.');
  c.set('user', user);
  await next();
}

for (const path of ['/api/account/devices', '/api/account/devices/*', '/api/account/tokens', '/api/account/tokens/*', '/api/account/passkeys', '/api/account/passkeys/*']) {
  accountApi.use(path, requireUser);
}

function ownDevice(device: DeviceRow, groups: string[]) {
  return {
    id: device.id, name: device.name, ...groupFields(groups), mutedGroups: parseJsonArray(device.muted_groups),
    approval: deviceApproval(device.disabled), pending: Boolean(device.disabled),
    platform: device.platform, createdAt: device.created_at, lastSeenAt: device.last_seen_at,
  };
}

accountApi.get('/api/account/devices', async (c) => {
  const [devices, groups] = await Promise.all([
    listDevicesByOwner(c.env.DB, c.get('user').userId),
    deviceGroupNames(c.env.DB),
  ]);
  return c.json({ success: true, devices: devices.map((d) => ownDevice(d, groups.get(d.id) ?? [])) });
});

/**
 * Claims the device whose secret is in `Authorization: Device <secret>` for the signed-in
 * user. Ownerless pending devices are approved, never admin-disabled ones. An owned registration
 * can only be revoked, never moved. Confirmation binds the account and device snapshot.
 */
accountApi.post('/api/account/devices/claim', async (c) => {
  const device = await requireDevice(c.req.raw, c.env);
  if (device instanceof Response) return device;
  const user = c.get('user');
  const body = await jsonBody(c);
  if (body.expectedAccountId !== undefined && body.expectedAccountId !== user.userId) {
    return gateResponse(409, 'account_changed', 'The signed-in account changed. Review and confirm again.');
  }
  if (body.expectedDeviceId !== undefined && body.expectedDeviceId !== device.id) {
    return gateResponse(409, 'snapshot_changed', 'The device changed. Review and confirm again.');
  }
  if (device.owner_id === user.userId) {
    if (body.releaseForReplacement === true) return gateResponse(409, 'snapshot_changed', 'Device ownership changed.');
    if (device.push_session_id !== user.sessionId && !await activateRegistration(c.env.DB, device, user))
      return gateResponse(409, 'snapshot_changed', 'Refresh and retry.');
    return c.json({ success: true, claimed: false, changes: 0, device: ownDevice(device, await groupsOfDevice(c.env.DB, device.id)) });
  }
  if (device.owner_id && body.releaseForReplacement !== true) {
    // Pause delivery on account switch even if replacement is declined.
    if (body.expectedAccountId === user.userId && body.expectedDeviceId === device.id &&
        body.expectedClaimVersion === device.claim_version && body.releaseForReplacement === false) {
      await c.env.DB.prepare(`UPDATE devices SET push_session_id = NULL WHERE id = ?
        AND notification_version = ? AND push_session_id IS ? AND owner_id = ?`)
        .bind(device.id, device.notification_version, device.push_session_id, device.owner_id).run();
    }
    return gateResponse(409, 'owned_by_other', 'This device belongs to another account.');
  }
  if (typeof body.expectedAccountId !== 'string' || typeof body.expectedDeviceId !== 'string' ||
      !Number.isSafeInteger(body.expectedClaimVersion) || Number(body.expectedClaimVersion) < 0) {
    return gateResponse(409, 'confirmation_required', 'Refresh this device and confirm the account before linking it.');
  }
  if (body.releaseForReplacement === true) {
    if (!device.owner_id || device.disabled !== 0) return gateResponse(409, 'snapshot_changed', 'Only an active registration can be replaced.');
    const removed = await c.env.DB.prepare(`DELETE FROM devices WHERE id = ? AND claim_version = ?
      AND owner_id = ? AND disabled = 0 AND secret_hash = ? AND notification_version = ? RETURNING id`)
      .bind(device.id, body.expectedClaimVersion, device.owner_id, device.secret_hash, device.notification_version).first();
    if (!removed) return gateResponse(409, 'snapshot_changed', 'Refresh and confirm again.');
    c.header('Set-Cookie', newInstallCookie(c.req.raw));
    return c.json({ success: true, claimed: false, released: true });
  }
  if (body.expectedClaimVersion !== device.claim_version || !(await claimDeviceOwner(c.env.DB, device, user.userId))) {
    return gateResponse(409, 'snapshot_changed', 'Device ownership or approval changed. Review and confirm again.');
  }
  const updated = await getDeviceById(c.env.DB, device.id);
  const groups = await groupsOfDevice(c.env.DB, device.id);
  if (!updated || updated.secret_hash !== device.secret_hash || !await activateRegistration(c.env.DB, updated, user))
    return gateResponse(409, 'snapshot_changed', 'Refresh and retry.');
  return c.json({ success: true, claimed: true, changes: 1, device: ownDevice(updated, groups) });
});

/** The signed-in user's device by id, or a 404 Response (also for other users' devices). */
async function ownedDevice(c: Context<AppEnv>): Promise<DeviceRow | Response> {
  const device = await getDeviceById(c.env.DB, c.req.param('id') ?? '');
  if (!device || device.owner_id !== c.get('user').userId) return errorResponse(404, 'Device not found');
  return device;
}

accountApi.patch('/api/account/devices/:id', async (c) => {
  const device = await ownedDevice(c);
  if (device instanceof Response) return device;
  const body = await jsonBody(c);
  // Groups and approval stay the admin's call.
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
  return c.json({ success: true, device: ownDevice(updated ?? device, await groupsOfDevice(c.env.DB, device.id)) });
});

/** Removes the device from the server; it stops receiving until it subscribes again. */
accountApi.delete('/api/account/devices/:id', async (c) => {
  const device = await ownedDevice(c);
  if (device instanceof Response) return device;
  if (device.disabled === DEVICE_DISABLED) {
    return gateResponse(403, 'device_disabled', 'An administrator disabled this device. Ask them to restore or remove it.');
  }
  // Deleting and registering again must not clear an administrative disable,
  // including one committed after the ownership lookup.
  const removed = await c.env.DB.prepare('DELETE FROM devices WHERE id = ? AND owner_id = ? AND disabled != ? RETURNING id')
    .bind(device.id, c.get('user').userId, DEVICE_DISABLED).all();
  if (!removed.results.length) return gateResponse(409, 'snapshot_changed', 'Device ownership or approval changed. Refresh and try again.');
  return c.json({ success: true });
});

// ---------------------------------------------------------------- personal send tokens

function personalToken(row: ApiTokenRow) {
  return { id: row.id, name: row.name, expiresAt: row.expires_at, createdAt: row.created_at, lastUsedAt: row.last_used_at, revokedAt: row.revoked_at };
}

accountApi.get('/api/account/tokens', async (c) => {
  const tokens = await listApiTokensByOwner(c.env.DB, c.get('user').userId);
  return c.json({ success: true, tokens: tokens.map(personalToken) });
});

/**
 * Creates a personal token: send scope only, and every send reaches only this account's
 * devices. The plain value is returned here once and never again.
 */
accountApi.post('/api/account/tokens', async (c) => {
  const body = await jsonBody(c);
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  if (!name) return errorResponse(400, 'name is required');
  const expiresAt = body.expiresAt;
  if (expiresAt !== undefined && (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()))
    return errorResponse(400, 'expiresAt must be a future Unix timestamp in milliseconds');
  const token = newApiToken();
  const row: ApiTokenRow = {
    expires_at: expiresAt ?? null,
    id: crypto.randomUUID(),
    name,
    token_hash: await sha256Hex(token),
    scopes: JSON.stringify(['send']),
    created_at: Date.now(),
    last_used_at: null,
    revoked_at: null,
    owner_id: c.get('user').userId,
  };
  await insertApiToken(c.env.DB, row);
  return c.json({ success: true, token, apiToken: personalToken(row) });
});

accountApi.delete('/api/account/tokens/:id', async (c) => {
  const changed = await revokeApiToken(c.env.DB, c.req.param('id'), c.get('user').userId);
  if (changed === 0) return errorResponse(404, 'Token not found or already revoked');
  return c.json({ success: true });
});

// ---------------------------------------------------------------- passkeys

accountApi.get('/api/account/passkeys', async (c) => {
  const rows = await listCredentials(c.env.DB, c.get('user').userId);
  return c.json({ success: true, passkeys: rows.map(publicCredential) });
});

function requireFreshUser(c: Context<AppEnv>): UserSession | Response {
  const user = c.get('user');
  if (Date.now() - user.createdAt > FRESH_SESSION_MS) {
    return gateResponse(403, 'reauth_required', 'Sign in again to enroll a passkey.');
  }
  return user;
}

accountApi.post('/api/account/passkeys/register/options', async (c) => {
  const user = requireFreshUser(c);
  if (user instanceof Response) return user;
  return c.json({ success: true, options: await registrationOptions(c.env, c.req.raw, user.userId, user.email) });
});

accountApi.post('/api/account/passkeys/register', async (c) => {
  const user = requireFreshUser(c);
  if (user instanceof Response) return user;
  const verified = await verifyRegistration(c.env, c.req.raw, user.userId, await c.req.json<RegistrationBody>().catch(() => null));
  if ('error' in verified) return errorResponse(400, verified.error);
  return c.json({ success: true, passkey: publicCredential(verified.credential) });
});

accountApi.delete('/api/account/passkeys/:id', async (c) => {
  if (!(await deleteCredential(c.env.DB, c.req.param('id'), c.get('user').userId))) {
    return errorResponse(404, 'Passkey not found');
  }
  return c.json({ success: true });
});

// ---------------------------------------------------------------- shared with /api/admin/session

/** Ends this browser's Better Auth session, if any, and clears its cookie on `c`. */
export async function endUserSession(c: Context<AppEnv>): Promise<void> {
  if (!isAccountsMode(c.env) || !hasUserSessionCookie(c.req.raw)) return;
  const auth = await createAuth(c.env, c.req.raw);
  try {
    const { headers } = await auth.api.signOut({ headers: c.req.raw.headers, returnHeaders: true });
    for (const cookie of headers.getSetCookie()) c.header('Set-Cookie', cookie, { append: true });
  } catch {
    /* already signed out */
  }
}

/** Email and name for the dashboard's "signed in as". */
export async function principalAccount(c: Context<AppEnv>, userId: string) {
  const user = await getUserById(c.env.DB, userId);
  return user ? { email: user.email, name: user.name } : null;
}
