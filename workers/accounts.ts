import { betterAuth, type BetterAuthOptions } from 'better-auth/minimal';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { admin } from 'better-auth/plugins/admin';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from './db/schema';
import { PBKDF2_ITERATIONS, hashPassword, verifyPassword } from './password';
import type { Env } from './types';
import { b64url } from './util';

/** PWA sessions slide for 90 days. */
export const CLIENT_SESSION_TTL_S = 90 * 24 * 3600;
/** Dashboard sessions are valid for 12 h from creation, however often they are refreshed. */
export const ADMIN_SESSION_TTL_MS = 12 * 3600_000;

export type SessionKind = 'client' | 'admin';

export function isAccountsMode(env: Pick<Env, 'AUTH_MODE'>): boolean {
  return env.AUTH_MODE === 'accounts';
}

/** PASSWORD_ITERATIONS, or 100,000 (the Workers maximum) when unset or invalid. */
export function passwordIterations(env: Pick<Env, 'PASSWORD_ITERATIONS'>): number {
  const value = Number(env.PASSWORD_ITERATIONS);
  return Number.isInteger(value) && value >= 1_000 && value <= PBKDF2_ITERATIONS ? value : PBKDF2_ITERATIONS;
}

/** Options shared by the Worker and the schema generator (auth.cli.ts). */
export function authOptions(iterations = PBKDF2_ITERATIONS) {
  return {
    basePath: '/api/auth',
    telemetry: { enabled: false },
    // Every failed sign-in would log a warning; failures are already counted by the limiters.
    logger: { level: 'error' },
    // Better Auth's limiter counts per isolate; ACCOUNT_LIMITER guards these routes instead.
    rateLimit: { enabled: false },
    emailAndPassword: {
      enabled: true,
      // No public sign-up: accounts are created on the server, from invites.
      disableSignUp: true,
      minPasswordLength: 10,
      maxPasswordLength: 256,
      password: { hash: (password: string) => hashPassword(password, iterations), verify: verifyPassword },
    },
    session: {
      modelName: 'sessions',
      expiresIn: CLIENT_SESSION_TTL_S,
      updateAge: 24 * 3600,
      additionalFields: {
        kind: { type: 'string', required: false, defaultValue: 'client', input: false },
      },
    },
    user: { modelName: 'users' },
    account: { modelName: 'accounts' },
    verification: { modelName: 'verifications' },
    plugins: [admin()],
    advanced: {
      cookiePrefix: 'bb',
      database: { generateId: () => crypto.randomUUID() },
    },
  } satisfies Omit<BetterAuthOptions, 'database' | 'secret' | 'baseURL'>;
}

/** The Better Auth secret: HKDF-SHA256 of MASTER_KEY, so deploys still need one secret. */
async function authSecret(masterKey: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(masterKey), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: encoder.encode('biubiubiu accounts v1') },
    key,
    256
  );
  return b64url(new Uint8Array(bits));
}

/** A Better Auth instance for one request; bindings exist only inside fetch(). */
export async function createAuth(env: Env, request: Request) {
  if (!env.MASTER_KEY) throw new Error('MASTER_KEY is required in accounts mode.');
  return betterAuth({
    ...authOptions(passwordIterations(env)),
    database: drizzleAdapter(drizzle(env.DB, { schema }), { provider: 'sqlite', schema }),
    secret: await authSecret(env.MASTER_KEY),
    baseURL: new URL(request.url).origin,
  });
}

export type Auth = Awaited<ReturnType<typeof createAuth>>;

/** A signed-in Better Auth session, as the rest of the Worker needs it. */
export interface UserSession {
  sessionId: string;
  userId: string;
  email: string;
  name: string;
  role: string;
  kind: SessionKind;
  createdAt: number;
}

/** The request's Better Auth session, read without refreshing it (so no cookie needs to be sent). */
export async function getUserSession(env: Env, request: Request): Promise<UserSession | null> {
  const auth = await createAuth(env, request);
  const result = await auth.api.getSession({ headers: request.headers, query: { disableRefresh: true } });
  if (!result || result.user.banned) return null;
  return {
    sessionId: result.session.id,
    userId: result.user.id,
    email: result.user.email,
    name: result.user.name,
    role: result.user.role ?? 'user',
    kind: result.session.kind === 'admin' ? 'admin' : 'client',
    createdAt: new Date(result.session.createdAt).getTime(),
  };
}

/** True for Better Auth's session cookie: `bb.session_token`, `__Secure-` prefixed over HTTPS. */
export function hasUserSessionCookie(request: Request): boolean {
  return /(?:^|;\s*)(?:__Secure-)?bb\.session_token=/.test(request.headers.get('Cookie') ?? '');
}
