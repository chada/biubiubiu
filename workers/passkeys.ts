// Passkey (WebAuthn) checks for high-risk answers.
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { Hono } from 'hono';
import { getUserById } from './account-store';
import { isAccountsMode } from './accounts';
import { errorResponse, requireScope, type AppEnv, type Principal } from './auth';
import type { DeviceRow, Env } from './types';
import { b64url, b64urlDecode, parseJsonArray, sha256Hex } from './util';

export const CHALLENGE_TTL_MS = 5 * 60_000;
export const FRESH_SESSION_MS = 10 * 60_000;
export const MASTER_OWNER = 'master';
const RP_NAME = 'biubiubiu';
const MAX_NAME_LENGTH = 60;

// WebAuthn attestation/certificate code is ~1/4 of bundle size; lazy-load on passkey paths only.
const webauthn = () => import('@simplewebauthn/server');

export class PasskeyNotEnrolledError extends Error {
  constructor() { super('No recipient has a passkey enrolled, so the passkey-protected answers could never be given.'); }
}

export interface CredentialRow {
  id: string; owner: string; public_key: string; counter: number;
  transports: string | null; name: string; created_at: number; last_used_at: number | null;
}

interface ChallengeRow {
  challenge: string; owner: string; purpose: 'register' | 'answer';
  message_id: string | null; answer_hash: string | null; expires_at: number;
}

export async function listCredentials(db: D1Database, owner?: string): Promise<CredentialRow[]> {
  const stmt = owner
    ? db.prepare('SELECT * FROM webauthn_credentials WHERE owner = ? ORDER BY created_at').bind(owner)
    : db.prepare('SELECT * FROM webauthn_credentials ORDER BY created_at');
  return (await stmt.all<CredentialRow>()).results ?? [];
}

export async function deleteCredential(db: D1Database, id: string, owner?: string): Promise<boolean> {
  const stmt = owner
    ? db.prepare('DELETE FROM webauthn_credentials WHERE id = ? AND owner = ?').bind(id, owner)
    : db.prepare('DELETE FROM webauthn_credentials WHERE id = ?').bind(id);
  return ((await stmt.run()).meta.changes ?? 0) > 0;
}

export async function anyOwnerEnrolled(db: D1Database, owners: string[]): Promise<boolean> {
  const unique = [...new Set(owners)];
  if (!unique.length) return false;
  return (await db.prepare(`SELECT 1 FROM webauthn_credentials WHERE owner IN (${unique.map(() => '?').join(', ')}) LIMIT 1`).bind(...unique).first()) !== null;
}

async function storeChallenge(db: D1Database, row: ChallengeRow): Promise<void> {
  await db.prepare(`INSERT INTO webauthn_challenges (challenge, owner, purpose, message_id, answer_hash, expires_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(row.challenge, row.owner, row.purpose, row.message_id, row.answer_hash, row.expires_at).run();
}

async function takeChallenge(db: D1Database, challenge: string): Promise<ChallengeRow | null> {
  const row = await db.prepare('DELETE FROM webauthn_challenges WHERE challenge = ? RETURNING *').bind(challenge).first<ChallengeRow>();
  return row && row.expires_at > Date.now() ? row : null;
}

export const deleteExpiredChallenges = async (db: D1Database, now = Date.now()) =>
  (await db.prepare('DELETE FROM webauthn_challenges WHERE expires_at <= ?').bind(now).run()).meta.changes ?? 0;

const relyingParty = (request: Request) => { const url = new URL(request.url); return { rpID: url.hostname, origin: url.origin }; };
export const deviceOwner = (env: Pick<Env, 'AUTH_MODE'>, device: Pick<DeviceRow, 'owner_id'>) =>
  isAccountsMode(env) ? device.owner_id : MASTER_OWNER;

function signedChallenge(clientDataJSON: unknown): string | null {
  if (typeof clientDataJSON !== 'string') return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(b64urlDecode(clientDataJSON))) as { challenge?: unknown };
    return typeof data.challenge === 'string' ? data.challenge : null;
  } catch { return null; }
}

const newChallenge = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
type AuthenticatorTransportFuture = 'ble' | 'cable' | 'hybrid' | 'internal' | 'nfc' | 'smart-card' | 'usb';
const transportsOf = (row: CredentialRow): AuthenticatorTransportFuture[] | undefined => {
  const list = parseJsonArray(row.transports);
  return list.length ? (list as AuthenticatorTransportFuture[]) : undefined;
};
export const publicCredential = (row: CredentialRow) =>
  ({ id: row.id, name: row.name, createdAt: row.created_at, lastUsedAt: row.last_used_at });

export async function registrationOptions(env: Env, request: Request, owner: string, userName: string) {
  const { rpID } = relyingParty(request);
  const existing = await listCredentials(env.DB, owner);
  const { generateRegistrationOptions } = await webauthn();
  const options = await generateRegistrationOptions({
    rpName: RP_NAME, rpID, userName, userID: new TextEncoder().encode(owner), challenge: newChallenge(),
    attestationType: 'none',
    excludeCredentials: existing.map((row) => ({ id: row.id, transports: transportsOf(row) })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  });
  await storeChallenge(env.DB, { challenge: options.challenge, owner, purpose: 'register', message_id: null, answer_hash: null, expires_at: Date.now() + CHALLENGE_TTL_MS });
  return options;
}

export type RegistrationBody = { response?: RegistrationResponseJSON; name?: unknown };

export async function verifyRegistration(env: Env, request: Request, owner: string, body: RegistrationBody | null): Promise<{ credential: CredentialRow } | { error: string }> {
  const response = body?.response;
  const challenge = signedChallenge(response?.response?.clientDataJSON);
  const row = challenge ? await takeChallenge(env.DB, challenge) : null;
  if (!response || !row || row.purpose !== 'register' || row.owner !== owner) return { error: 'Unknown or expired challenge; start again.' };
  const { rpID, origin } = relyingParty(request);
  let result;
  try {
    const { verifyRegistrationResponse } = await webauthn();
    result = await verifyRegistrationResponse({ response, expectedChallenge: row.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
  } catch (err) {
    return { error: `Passkey registration failed: ${(err as Error).message}` };
  }
  if (!result.verified) return { error: 'Passkey registration failed.' };
  const { credential } = result.registrationInfo;
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, MAX_NAME_LENGTH) : '';
  const stored: CredentialRow = {
    id: credential.id, owner, public_key: b64url(credential.publicKey), counter: credential.counter,
    transports: credential.transports?.length ? JSON.stringify(credential.transports) : null,
    name: name || 'Passkey', created_at: Date.now(), last_used_at: null,
  };
  const inserted = await env.DB.prepare(
    `INSERT OR IGNORE INTO webauthn_credentials (id, owner, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(stored.id, stored.owner, stored.public_key, stored.counter, stored.transports, stored.name, stored.created_at).run();
  return (inserted.meta.changes ?? 0) === 0 ? { error: 'This passkey is already enrolled.' } : { credential: stored };
}

// ---------------------------------------------------------------- answering

export const answerNeedsPasskey = (message: { passkey_choices: string | null; passkey_text: number }, answer: string, typed: boolean) =>
  typed ? message.passkey_text === 1 : parseJsonArray(message.passkey_choices).includes(answer);

export async function answerOptions(env: Env, request: Request, owner: string, messageId: string, answer: string) {
  const credentials = await listCredentials(env.DB, owner);
  if (!credentials.length) return null;
  const { generateAuthenticationOptions } = await webauthn();
  const options = await generateAuthenticationOptions({
    rpID: relyingParty(request).rpID, challenge: newChallenge(),
    allowCredentials: credentials.map((row) => ({ id: row.id, transports: transportsOf(row) })),
    userVerification: 'required',
  });
  await storeChallenge(env.DB, {
    challenge: options.challenge, owner, purpose: 'answer', message_id: messageId,
    answer_hash: await sha256Hex(answer), expires_at: Date.now() + CHALLENGE_TTL_MS,
  });
  return options;
}

export async function verifyAnswer(env: Env, request: Request, owner: string, messageId: string, answer: string, assertion: AuthenticationResponseJSON): Promise<boolean> {
  const challenge = signedChallenge(assertion?.response?.clientDataJSON);
  const row = challenge ? await takeChallenge(env.DB, challenge) : null;
  if (!row || row.purpose !== 'answer' || row.owner !== owner || row.message_id !== messageId || row.answer_hash !== (await sha256Hex(answer))) return false;
  const credential = await env.DB.prepare('SELECT * FROM webauthn_credentials WHERE id = ? AND owner = ?').bind(assertion.id, owner).first<CredentialRow>();
  if (!credential) return false;
  const { rpID, origin } = relyingParty(request);
  try {
    const { verifyAuthenticationResponse } = await webauthn();
    const result = await verifyAuthenticationResponse({
      response: assertion, expectedChallenge: row.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
      credential: { id: credential.id, publicKey: b64urlDecode(credential.public_key), counter: credential.counter, transports: transportsOf(credential) },
    });
    if (!result.verified) return false;
    await env.DB.prepare('UPDATE webauthn_credentials SET counter = ?, last_used_at = ? WHERE id = ?').bind(result.authenticationInfo.newCounter, Date.now(), credential.id).run();
    return true;
  } catch { return false; }
}

function adminOwner(env: Env, principal: Principal): { owner: string } | { status: 400 | 403; error: string; reason?: string } {
  if (principal.kind === 'token') return { status: 403, error: 'Enroll a passkey from the dashboard, not with an API token.' };
  if (isAccountsMode(env) && !principal.userId) return { status: 400, error: 'Sign in to the dashboard with your account to enroll a passkey.' };
  if (principal.sessionStartedAt !== undefined && Date.now() - principal.sessionStartedAt > FRESH_SESSION_MS) {
    return { status: 403, error: 'Sign in again to enroll a passkey.', reason: 'reauth_required' };
  }
  return { owner: principal.userId ?? MASTER_OWNER };
}

const ownerError = (result: { status: 400 | 403; error: string; reason?: string }) =>
  new Response(JSON.stringify({ success: false, error: result.error, code: result.status, reason: result.reason }), {
    status: result.status, headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });

export const passkeyAdminApi = new Hono<AppEnv>();

passkeyAdminApi.get('/api/admin/passkeys', requireScope('admin'), async (c) => {
  if (!isAccountsMode(c.env)) return c.json({ success: true, passkeys: (await listCredentials(c.env.DB, MASTER_OWNER)).map(publicCredential) });
  const { results } = await c.env.DB.prepare('SELECT c.*, u.email AS owner_email FROM webauthn_credentials c LEFT JOIN users u ON u.id = c.owner ORDER BY c.created_at')
    .all<CredentialRow & { owner_email: string | null }>();
  return c.json({ success: true, passkeys: (results ?? []).map((row) => ({ ...publicCredential(row), owner: row.owner, ownerEmail: row.owner_email })) });
});

passkeyAdminApi.post('/api/admin/passkeys/register/options', requireScope('admin'), async (c) => {
  const result = adminOwner(c.env, c.get('principal'));
  if (!('owner' in result)) return ownerError(result);
  const userName = result.owner === MASTER_OWNER ? 'biubiubiu admin' : (await getUserById(c.env.DB, result.owner))?.email ?? result.owner;
  return c.json({ success: true, options: await registrationOptions(c.env, c.req.raw, result.owner, userName) });
});

passkeyAdminApi.post('/api/admin/passkeys/register', requireScope('admin'), async (c) => {
  const result = adminOwner(c.env, c.get('principal'));
  if (!('owner' in result)) return ownerError(result);
  const verified = await verifyRegistration(c.env, c.req.raw, result.owner, await c.req.json<RegistrationBody>().catch(() => null));
  return 'error' in verified ? errorResponse(400, verified.error) : c.json({ success: true, passkey: publicCredential(verified.credential) });
});

passkeyAdminApi.delete('/api/admin/passkeys/:id', requireScope('admin'), async (c) =>
  (await deleteCredential(c.env.DB, c.req.param('id'))) ? c.json({ success: true }) : errorResponse(404, 'Passkey not found'));
