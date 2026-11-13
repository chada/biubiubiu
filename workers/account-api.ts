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
  claimDeviceOwner,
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
/** A reset the user asked for (sent to their devices or email) vs one an admin hands over. */
export const SELF_RESET_TTL_MS = 30 * 60_000;
export const ADMIN_RESET_TTL_MS = 24 * 3600_000;
const ROLES = ['admin', 'user'] as const;
type Role = (typeof ROLES)[number];

/** Better Auth routes the app uses. Everything else, sign-up and /admin/* included, is 404. */
const BETTER_AUTH_ROUTES = new Set([
  'get-session',
  'sign-in/email',
  'sign-out',
  'change-password',
  'list-sessions',
  'revoke-session',
  'revoke-sessions',
  'revoke-other-sessions',
]);
/** Routes that check a password, so each attempt costs a hash and counts against ACCOUNT_LIMITER. */
const PASSWORD_ROUTES = new Set(['sign-in/email', 'change-password']);

accountApi.get('/api/account/mode', async (c) => {
  if (!isAccountsMode(c.env)) return c.json({ success: true, mode: 'master' });
  return c.json({
    success: true,
    mode: 'accounts',
    hasUsers: (await countUsers(c.env.DB)) > 0,
    emailEnabled: emailEnabled(c.env),
  });
});

accountApi.use('/api/auth/*', accountsOnly);
accountApi.use('/api/account/*', accountsOnly);
accountApi.use('/api/admin/users', accountsOnly);
accountApi.use('/api/admin/users/*', accountsOnly);
accountApi.use('/api/admin/invites', accountsOnly);
accountApi.use('/api/admin/invites/*', accountsOnly);

async function accountsOnly(c: Context<AppEnv>, next: () => Promise<void>) {
  if (!isAccountsMode(c.env)) return errorResponse(404, 'Not Found');
  await next();
}

// ---------------------------------------------------------------- Better Auth

accountApi.all('/api/auth/*', async (c) => {
  const route = c.req.path.slice('/api/auth/'.length);
  if (!BETTER_AUTH_ROUTES.has(route)) return errorResponse(404, 'Not Found');
  if (PASSWORD_ROUTES.has(route)) {
    const body = await c.req.raw
      .clone()
      .json<{ email?: unknown }>()
      .catch((): { email?: unknown } => ({}));
    const email = typeof body.email === 'string' ? body.email : undefined;
    if (await overAccountLimit(c.env, c.req.raw, email)) return accountLimitResponse();
  }
  const auth = await createAuth(c.env, c.req.raw);
  return auth.handler(c.req.raw);
});

// ---------------------------------------------------------------- helpers

interface Credentials {
  email: string;
  name: string;
  password: string;
}

/** Validates email, name and password from a JSON body, or returns a 400 Response. */
function readCredentials(body: Record<string, unknown>, { needName }: { needName: boolean }): Credentials | Response {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return errorResponse(400, 'A valid email is required');
  }
  if (needName && !name) return errorResponse(400, 'name is required');
  if (password.length < 10 || password.length > 256) {
    return errorResponse(400, 'password must be 10 to 256 characters');
  }
  return { email, name, password };
}

async function jsonBody(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  return body && typeof body === 'object' ? body : {};
}

/** Better Auth's errors carry the HTTP status they would have answered with. */
function apiErrorStatus(err: unknown): number | null {
  if (err && typeof err === 'object' && 'statusCode' in err && typeof err.statusCode === 'number') {
    return err.statusCode;
  }
  return null;
}

/**
 * Signs in through Better Auth and copies its Set-Cookie headers onto `c`. An admin
 * session is marked kind 'admin', which the admin API requires. Returns the user, or a
 * Response for a failed sign-in.
 */
async function startSession(
  c: Context<AppEnv>,
  auth: Auth,
  { email, password }: { email: string; password: string },
  kind: 'client' | 'admin'
): Promise<{ id: string; email: string; name: string; role: string } | Response> {
  let result;
  try {
    result = await auth.api.signInEmail({
      body: { email, password, rememberMe: true },
      headers: c.req.raw.headers,
      returnHeaders: true,
    });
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
    if (role !== 'admin') {
      await deleteSessionByToken(c.env.DB, response.token);
      return errorResponse(403, 'This account is not an administrator.');
    }
    await setSessionKind(c.env.DB, response.token, 'admin');
  }
  for (const cookie of headers.getSetCookie()) {
    // Dashboard cookies live as long as the session: 12 h, not the 90-day default.
    const value = kind === 'admin' ? cookie.replace(/Max-Age=\d+/i, `Max-Age=${ADMIN_SESSION_TTL_MS / 1000}`) : cookie;
    c.header('Set-Cookie', value, { append: true });
  }
  return { id: user.id, email: user.email, name: user.name, role };
}

function publicUser(user: UserRow & { deviceCount?: number }) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role ?? 'user',
    banned: Boolean(user.banned),
    createdAt: new Date(user.createdAt).getTime(),
    ...(user.deviceCount === undefined ? {} : { deviceCount: user.deviceCount }),
  };
}

function publicInvite(invite: InviteRow) {
  return {
    id: invite.id,
    email: invite.email,
    role: invite.role,
    createdAt: invite.createdAt,
    expiresAt: invite.expiresAt,
  };
}

/** Code alphabet without look-alikes (no 0/O, 1/I/L, U). */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

/** "XXXX-XXXX": eight characters, about 39 bits; guessing is bounded by ACCOUNT_LIMITER per IP. */
export function newInviteCode(): string {
  const chars: string[] = [];
  while (chars.length < 8) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      // Rejection sampling keeps every character equally likely.
      if (byte < 240 && chars.length < 8) chars.push(CODE_ALPHABET[byte % CODE_ALPHABET.length]);
    }
  }
  return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}

/** Codes are typed by hand: case, spaces and dashes don't matter. */
export function normalizeInviteCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** The open invite or reset named by `token` (from the link) or `code` (typed), or null. */
async function findInvite(
  c: Context<AppEnv>,
  body: Record<string, unknown>,
  purpose: 'invite' | 'reset' = 'invite'
): Promise<InviteRow | null> {
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  const code = typeof body.code === 'string' ? normalizeInviteCode(body.code) : '';
  if (!token && code.length !== 8) return null;
  return findOpenInvite(c.env.DB, await sha256Hex(token || code), purpose, Date.now());
}

/**
 * Stores a one-time link token and code (replacing any open one for the same email and
 * purpose). The plain values exist only in the return value.
 */
async function createOneTimeLink(
  c: Context<AppEnv>,
  fields: { purpose: 'invite' | 'reset'; email: string; role: string; userId: string | null; ttlMs: number }
): Promise<{ row: InviteRow; url: string; code: string }> {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const code = newInviteCode();
  const now = Date.now();
  const row: InviteRow = {
    id: crypto.randomUUID(),
    purpose: fields.purpose,
    userId: fields.userId,
    email: fields.email,
    role: fields.role,
    tokenHash: await sha256Hex(token),
    codeHash: await sha256Hex(normalizeInviteCode(code)),
    createdBy: c.get('principal')?.userId ?? null,
    createdAt: now,
    expiresAt: now + fields.ttlMs,
    usedAt: null,
  };
  await insertInvite(c.env.DB, row);
  // The token rides in the fragment, so it never reaches server or proxy logs.
  const page = fields.purpose === 'invite' ? 'join' : 'reset';
  return { row, url: `${new URL(c.req.url).origin}/${page}#${token}`, code };
}

/**
 * Sends a reset link to the user's own approved devices (a push that is not archived, so the
 * link never lands in any inbox) and, when configured, by email.
 */
async function deliverReset(env: Env, user: UserRow, url: string, code: string): Promise<void> {
  const input: MessageInput = {
    title: 'Reset your biubiubiu password',
    subtitle: '',
    body: `Tap to choose a new password, or enter code ${code}. If you didn't ask for this, ignore it.`,
    markdown: false,
    url,
    group: 'account',
    level: 'timeSensitive',
    isArchive: false,
  };
  await Promise.allSettled([
    deliverMessage(env, input, { ownerScope: user.id }),
    sendAccountEmail(env, {
      to: user.email,
      subject: 'Reset your biubiubiu password',
      ...linkEmail({
        intro: 'Someone asked to reset the password for this biubiubiu account. Open this link within 30 minutes to choose a new one:',
        url,
        code,
        footer: "If you didn't ask for this, ignore this email; your password stays the same.",
      }),
    }),
  ]);
}

// ---------------------------------------------------------------- bootstrap and sign-in

/** Creates the first admin account; needs the master key, and only works while there are no users. */
accountApi.post('/api/account/bootstrap', async (c) => {
  const body = await jsonBody(c);
  const credentials = readCredentials(body, { needName: true });
  if (credentials instanceof Response) return credentials;
  if (await overAccountLimit(c.env, c.req.raw, credentials.email)) return accountLimitResponse();

  const masterKey = typeof body.masterKey === 'string' ? body.masterKey.trim() : '';
  if (!(await credentialsEqual(masterKey, c.env.MASTER_KEY))) {
    return authFailure(c.env, c.req.raw, 'Invalid master key.');
  }
  if ((await countUsers(c.env.DB)) > 0) return errorResponse(409, 'An admin account already exists.');

  const auth = await createAuth(c.env, c.req.raw);
  const { user } = await auth.api.createUser({
    body: { email: credentials.email, password: credentials.password, name: credentials.name, role: 'admin' },
  });
  await markEmailVerified(c.env.DB, user.id);
  const devices = await assignUnownedDevices(c.env.DB, user.id);

  const session = await startSession(c, auth, credentials, 'admin');
  if (session instanceof Response) return session;
  return c.json({ success: true, user: session, devicesAssigned: devices });
});

/** Dashboard sign-in: an admin's 12 h session, separate from any PWA session. */
accountApi.post('/api/account/admin-session', async (c) => {
  const body = await jsonBody(c);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) return errorResponse(400, 'email and password are required');
  if (await overAccountLimit(c.env, c.req.raw, email)) return accountLimitResponse();

  const auth = await createAuth(c.env, c.req.raw);
  const session = await startSession(c, auth, { email, password }, 'admin');
  if (session instanceof Response) return session;
  return c.json({ success: true, user: session });
});

// ---------------------------------------------------------------- invites (public side)

/** What an invite is for, so the join page can show the email before asking for a password. */
accountApi.post('/api/account/invite/lookup', async (c) => {
  if (await overAccountLimit(c.env, c.req.raw)) return accountLimitResponse();
  const invite = await findInvite(c, await jsonBody(c));
  if (!invite) return authFailure(c.env, c.req.raw, 'This invite is invalid or has expired.');
  return c.json({ success: true, invite: { email: invite.email, role: invite.role, expiresAt: invite.expiresAt } });
});

/** Creates the invited account and signs it in on this browser (a PWA session). */
accountApi.post('/api/account/invite/redeem', async (c) => {
  if (await overAccountLimit(c.env, c.req.raw)) return accountLimitResponse();
  const body = await jsonBody(c);
  const invite = await findInvite(c, body);
  if (!invite) return authFailure(c.env, c.req.raw, 'This invite is invalid or has expired.');

  // The email comes from the invite, never from the request.
  const credentials = readCredentials({ ...body, email: invite.email }, { needName: true });
  if (credentials instanceof Response) return credentials;
  if (await getUserByEmail(c.env.DB, invite.email)) return errorResponse(409, 'An account with this email already exists.');
  if (!(await claimInvite(c.env.DB, invite.id, Date.now()))) return errorResponse(409, 'This invite was already used or has expired.');

  const auth = await createAuth(c.env, c.req.raw);
  let userId: string;
  try {
    const { user } = await auth.api.createUser({
      body: {
        email: invite.email,
        password: credentials.password,
        name: credentials.name,
        role: invite.role === 'admin' ? 'admin' : 'user',
      },
    });
    userId = user.id;
  } catch (err) {
    await releaseInvite(c.env.DB, invite.id);
    throw err;
  }
  await markEmailVerified(c.env.DB, userId);

  const session = await startSession(c, auth, credentials, 'client');
  if (session instanceof Response) return session;
  return c.json({ success: true, user: session });
});

// ---------------------------------------------------------------- password reset (public side)

/**
 * Starts a self-service reset: a 30-minute link and code, pushed to the account's own
 * devices and emailed when email is set up. Always answers the same way, so it doesn't
 * reveal whether an account exists; delivery runs after the response.
 */
accountApi.post('/api/account/password-reset/request', async (c) => {
  const body = await jsonBody(c);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email) return errorResponse(400, 'email is required');
  if ((await overAccountLimit(c.env, c.req.raw, email)) || (await overRecoveryLimit(c.env, email))) {
    return accountLimitResponse();
  }
  const user = await getUserByEmail(c.env.DB, email);
  if (user && !user.banned) {
    const { url, code } = await createOneTimeLink(c, {
      purpose: 'reset',
      email: user.email,
      role: user.role ?? 'user',
      userId: user.id,
      ttlMs: SELF_RESET_TTL_MS,
    });
    c.executionCtx.waitUntil(deliverReset(c.env, user, url, code));
  }
  return c.json({ success: true });
});

/** Which account a reset link or code is for, so the reset page can show the email. */
accountApi.post('/api/account/password-reset/lookup', async (c) => {
  if (await overAccountLimit(c.env, c.req.raw)) return accountLimitResponse();
  const reset = await findInvite(c, await jsonBody(c), 'reset');
  if (!reset) return authFailure(c.env, c.req.raw, 'This reset link is invalid or has expired.');
  return c.json({ success: true, reset: { email: reset.email, expiresAt: reset.expiresAt } });
});

/** Sets a new password from a reset link or code, ends every session, and signs this browser in. */
accountApi.post('/api/account/password-reset', async (c) => {
  if (await overAccountLimit(c.env, c.req.raw)) return accountLimitResponse();
  const body = await jsonBody(c);
  const reset = await findInvite(c, body, 'reset');
  if (!reset || !reset.userId) return authFailure(c.env, c.req.raw, 'This reset link is invalid or has expired.');
  const credentials = readCredentials({ ...body, email: reset.email }, { needName: false });
  if (credentials instanceof Response) return credentials;
  const user = await getUserById(c.env.DB, reset.userId);
  if (!user || user.banned) return authFailure(c.env, c.req.raw, 'This reset link is invalid or has expired.');
  const auth = await createAuth(c.env, c.req.raw);
  const ctx = await auth.$context;
  const hash = await ctx.password.hash(credentials.password);
  if (!(await completePasswordReset(c.env.DB, reset.id, user.id, hash, Date.now()))) {
    return errorResponse(409, 'This reset link was already used or has expired.');
  }

  // Recovery is committed. Failure to open a new session must not invite a second reset.
  try {
    const session = await startSession(c, auth, { email: user.email, password: credentials.password }, 'client');
    if (!(session instanceof Response)) return c.json({ success: true, passwordReset: true, signedIn: true, user: session });
  } catch {
    // Do not log passwords, tokens, or adapter SQL/bind parameters.
  }
  return c.json({ success: true, passwordReset: true, signedIn: false });
});

// ---------------------------------------------------------------- users and invites (admin)

accountApi.get('/api/admin/users', requireScope('admin'), async (c) => {
  const [users, invites] = await Promise.all([
    listUsersWithDeviceCounts(c.env.DB),
    listOpenInvites(c.env.DB, Date.now()),
  ]);
  return c.json({ success: true, users: users.map(publicUser), invites: invites.map(publicInvite) });
});

accountApi.patch('/api/admin/users/:id', requireScope('admin'), async (c) => {
  const user = await getUserById(c.env.DB, c.req.param('id'));
  if (!user) return errorResponse(404, 'User not found');
  const body = await jsonBody(c);
  const role = body.role;
  const banned = body.banned;
  if (role !== undefined && !ROLES.includes(role as Role)) return errorResponse(400, 'role must be "admin" or "user"');
  if (banned !== undefined && typeof banned !== 'boolean') return errorResponse(400, 'banned must be a boolean');

  const losesAdmin = user.role === 'admin' && !user.banned && (role === 'user' || banned === true);
  if (losesAdmin && (await countActiveAdmins(c.env.DB, user.id)) === 0) {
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

/** Creates an invite; the link token and code are returned here once and never again. */
accountApi.post('/api/admin/invites', requireScope('admin'), async (c) => {
  const body = await jsonBody(c);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const role = body.role ?? 'user';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return errorResponse(400, 'A valid email is required');
  }
  if (!ROLES.includes(role as Role)) return errorResponse(400, 'role must be "admin" or "user"');
  if (await getUserByEmail(c.env.DB, email)) return errorResponse(409, 'An account with this email already exists.');

  const { row, url, code } = await createOneTimeLink(c, {
    purpose: 'invite',
    email,
    role: role as Role,
    userId: null,
    ttlMs: INVITE_TTL_MS,
  });
  const emailed = await sendAccountEmail(c.env, {
    to: email,
    subject: "You're invited to biubiubiu",
    ...linkEmail({
      intro: "You've been invited to a biubiubiu push server. Open this link within 48 hours to create your account:",
      url,
      code,
      footer: 'On iPhone, add the app to your Home Screen first, then open /join in it and enter the code.',
    }),
  });
  return c.json({ success: true, invite: publicInvite(row), url, code, emailed });
});

/** An admin-issued password reset: a one-time link and code to hand to the user (and email, if set up). */
accountApi.post('/api/admin/users/:id/reset', requireScope('admin'), async (c) => {
  const user = await getUserById(c.env.DB, c.req.param('id'));
  if (!user) return errorResponse(404, 'User not found');
  const { url, code, row } = await createOneTimeLink(c, {
    purpose: 'reset',
    email: user.email,
    role: user.role ?? 'user',
    userId: user.id,
    ttlMs: ADMIN_RESET_TTL_MS,
  });
  const emailed = await sendAccountEmail(c.env, {
    to: user.email,
    subject: 'Reset your biubiubiu password',
    ...linkEmail({
      intro: 'An administrator started a password reset for your biubiubiu account. Open this link within 24 hours to choose a new password:',
      url,
      code,
      footer: "If you didn't expect this, contact your administrator.",
    }),
  });
  return c.json({ success: true, url, code, expiresAt: row.expiresAt, emailed });
});

accountApi.delete('/api/admin/invites/:id', requireScope('admin'), async (c) => {
  const changed = await deleteOpenInvite(c.env.DB, c.req.param('id'));
  if (changed === 0) return errorResponse(404, 'Invite not found or already used');
  return c.json({ success: true });
});

// ---------------------------------------------------------------- the signed-in user's devices

/**
 * The request's account session of either kind (PWA or dashboard), or null. A session
 * cookie on a cross-origin unsafe request is ignored, as if absent.
 */
export async function optionalUser(c: Context<AppEnv>): Promise<UserSession | null> {
  if (!isAccountsMode(c.env) || !hasUserSessionCookie(c.req.raw)) return null;
  if (!isSafeMethod(c.req.method) && !isSameOrigin(c.req.raw)) return null;
  return getUserSession(c.env, c.req.raw);
}

/** A JSON error the client can branch on: `reason` says what the user should do. */
export function gateResponse(status: 401 | 403 | 409, reason: string, message: string): Response {
  return new Response(JSON.stringify({ success: false, error: message, code: status, reason }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function requireUser(c: Context<AppEnv>, next: () => Promise<void>) {
  if (hasUserSessionCookie(c.req.raw) && !isSafeMethod(c.req.method) && !isSameOrigin(c.req.raw)) {
    return errorResponse(403, 'Cross-origin request rejected.');
  }
  const user = await optionalUser(c);
  if (!user) return gateResponse(401, 'sign_in_required', 'Sign in first.');
  c.set('user', user);
  await next();
}

accountApi.use('/api/account/devices', requireUser);
accountApi.use('/api/account/devices/*', requireUser);
accountApi.use('/api/account/tokens', requireUser);
accountApi.use('/api/account/tokens/*', requireUser);
accountApi.use('/api/account/passkeys', requireUser);
accountApi.use('/api/account/passkeys/*', requireUser);

/** What an owner sees about their devices: no endpoint, keys or secret hash. */
function ownDevice(device: DeviceRow, groups: string[]) {
  return {
    id: device.id,
    name: device.name,
    ...groupFields(groups),
    mutedGroups: parseJsonArray(device.muted_groups),
    approval: deviceApproval(device.disabled),
    // Legacy "not active" flag (pending or disabled), kept for installed clients; `approval` is authoritative.
    pending: Boolean(device.disabled),
    platform: device.platform,
    createdAt: device.created_at,
    lastSeenAt: device.last_seen_at,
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
 * user. Ownerless pending devices are approved, never admin-disabled ones. A transfer
 * needs explicit intent; every ownership change also binds the account and device snapshot.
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
    return c.json({ success: true, claimed: false, changes: 0, device: ownDevice(device, await groupsOfDevice(c.env.DB, device.id)) });
  }
  if (device.owner_id && body.transfer !== true) {
    return gateResponse(409, 'owned_by_other', 'This device belongs to another account.');
  }
  if (typeof body.expectedAccountId !== 'string' || typeof body.expectedDeviceId !== 'string' ||
      !Number.isSafeInteger(body.expectedClaimVersion) || Number(body.expectedClaimVersion) < 0) {
    return gateResponse(409, 'confirmation_required', 'Refresh this device and confirm the account before linking it.');
  }
  if (body.expectedClaimVersion !== device.claim_version || !(await claimDeviceOwner(c.env.DB, device, user.userId))) {
    return gateResponse(409, 'snapshot_changed', 'Device ownership or approval changed. Review and confirm again.');
  }
  const updated = await getDeviceById(c.env.DB, device.id);
  const groups = await groupsOfDevice(c.env.DB, device.id);
  return c.json({ success: true, claimed: true, changes: 1, device: ownDevice(updated ?? device, groups) });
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
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  };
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
  const token = newApiToken();
  const row: ApiTokenRow = {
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

// Enrolling needs a fresh sign-in, so a borrowed phone that is still signed in can't add a passkey.
accountApi.post('/api/account/passkeys/register/options', async (c) => {
  const user = c.get('user');
  if (Date.now() - user.createdAt > FRESH_SESSION_MS) {
    return gateResponse(403, 'reauth_required', 'Sign in again to enroll a passkey.');
  }
  return c.json({ success: true, options: await registrationOptions(c.env, c.req.raw, user.userId, user.email) });
});

accountApi.post('/api/account/passkeys/register', async (c) => {
  const user = c.get('user');
  if (Date.now() - user.createdAt > FRESH_SESSION_MS) {
    return gateResponse(403, 'reauth_required', 'Sign in again to enroll a passkey.');
  }
  const verified = await verifyRegistration(c.env, c.req.raw, user.userId, await c.req.json().catch(() => null));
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
