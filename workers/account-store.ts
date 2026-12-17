import { and, count, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { devices, invites, sessions, users } from './db/schema';
import * as schema from './db/schema';

export type InviteRow = typeof invites.$inferSelect;
export type UserRow = typeof users.$inferSelect;

function db(d1: D1Database) {
  return drizzle(d1, { schema });
}

export async function countUsers(d1: D1Database): Promise<number> {
  const [row] = await db(d1).select({ n: count() }).from(users);
  return row?.n ?? 0;
}

export async function getUserByEmail(d1: D1Database, email: string): Promise<UserRow | null> {
  const [row] = await db(d1).select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
  return row ?? null;
}

export async function getUserById(d1: D1Database, id: string): Promise<UserRow | null> {
  const [row] = await db(d1).select().from(users).where(eq(users.id, id)).limit(1);
  return row ?? null;
}

export async function listUsersWithDeviceCounts(d1: D1Database): Promise<Array<UserRow & { deviceCount: number }>> {
  const rows = await db(d1)
    // Spelled out: Drizzle renders ${users.id} unqualified here, which would bind to devices.id.
    .select({ user: users, deviceCount: sql<number>`(SELECT COUNT(*) FROM devices WHERE devices.owner_id = users.id)` })
    .from(users)
    .orderBy(users.createdAt);
  return rows.map((r) => ({ ...r.user, deviceCount: Number(r.deviceCount) }));
}

/** Admins who are not banned, optionally ignoring one user (the one about to change). */
export async function countActiveAdmins(d1: D1Database, exceptUserId?: string): Promise<number> {
  const conditions = [eq(users.role, 'admin'), sql`coalesce(${users.banned}, 0) = 0`];
  if (exceptUserId) conditions.push(ne(users.id, exceptUserId));
  const [row] = await db(d1).select({ n: count() }).from(users).where(and(...conditions));
  return row?.n ?? 0;
}

export async function markEmailVerified(d1: D1Database, userId: string): Promise<void> {
  await db(d1).update(users).set({ emailVerified: true }).where(eq(users.id, userId));
}

export async function setUserRole(d1: D1Database, userId: string, role: 'admin' | 'user'): Promise<void> {
  await db(d1).update(users).set({ role }).where(eq(users.id, userId));
  // A demoted admin keeps their PWA sessions but loses their dashboard sessions.
  if (role !== 'admin') await db(d1).delete(sessions).where(and(eq(sessions.userId, userId), eq(sessions.kind, 'admin')));
}

/** Banning ends every session; the admin plugin also refuses new sign-ins while banned. */
export async function setUserBanned(d1: D1Database, userId: string, banned: boolean): Promise<void> {
  await db(d1).update(users).set({ banned, banReason: null, banExpires: null }).where(eq(users.id, userId));
  if (banned) await db(d1).delete(sessions).where(eq(sessions.userId, userId));
}

/** The retire_registrations trigger removes live devices and sanitizes blocked ones. */
export async function deleteUser(d1: D1Database, userId: string): Promise<void> {
  await d1.batch([
    d1.prepare('DELETE FROM users WHERE id = ?').bind(userId),
    // Passkeys belong to the user (owner = users.id); there is no foreign key, since 'master' owns some.
    d1.prepare('DELETE FROM webauthn_credentials WHERE owner = ?').bind(userId),
  ]);
}

/** On bootstrap: every device without an owner goes to the first admin. */
export async function assignUnownedDevices(d1: D1Database, userId: string): Promise<number> {
  const rows = await db(d1).update(devices).set({ ownerId: userId }).where(and(isNull(devices.ownerId), sql`${devices.auth} <> ''`)).returning({ id: devices.id });
  // D1 meta.changes includes claim-version trigger writes, not just assigned devices.
  return rows.length;
}

export async function setSessionKind(d1: D1Database, token: string, kind: 'client' | 'admin'): Promise<void> {
  await db(d1).update(sessions).set({ kind }).where(eq(sessions.token, token));
}

export async function deleteSessionByToken(d1: D1Database, token: string): Promise<void> {
  await db(d1).delete(sessions).where(eq(sessions.token, token));
}

// ---------------------------------------------------------------- invites

/** Replaces any unused invite for the same email and purpose. */
export async function insertInvite(d1: D1Database, row: InviteRow): Promise<void> {
  await d1.batch([
    d1
      .prepare('DELETE FROM invites WHERE email = ? AND purpose = ? AND used_at IS NULL')
      .bind(row.email, row.purpose),
    d1
      .prepare(
        `INSERT INTO invites (id, purpose, user_id, email, role, token_hash, code_hash, created_by, created_at, expires_at, used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .bind(row.id, row.purpose, row.userId, row.email, row.role, row.tokenHash, row.codeHash, row.createdBy, row.createdAt, row.expiresAt),
  ]);
}

export async function findDeviceReset(d1: D1Database, id: string, userId: string) {
  const [row] = await db(d1).select().from(invites).where(and(eq(invites.id, id), eq(invites.userId, userId),
    eq(invites.purpose, 'reset'), isNull(invites.usedAt), gt(invites.expiresAt, Date.now()))).limit(1);
  return row ?? null;
}

/** An unused, unexpired invite whose link token or short code hashes to `hash`. */
export async function findOpenInvite(d1: D1Database, hash: string, purpose: string, now: number): Promise<InviteRow | null> {
  const open = and(eq(invites.purpose, purpose), isNull(invites.usedAt), gt(invites.expiresAt, now));
  const [byToken] = await db(d1).select().from(invites).where(and(open, eq(invites.tokenHash, hash))).limit(1);
  if (byToken) return byToken;
  const [byCode] = await db(d1).select().from(invites).where(and(open, eq(invites.codeHash, hash))).limit(1);
  return byCode ?? null;
}

/** Atomically consumes an unused, unexpired invite/reset; the exact deadline is closed. */
export async function claimInvite(d1: D1Database, id: string, now: number): Promise<boolean> {
  const result = await db(d1).update(invites).set({ usedAt: now }).where(and(eq(invites.id, id), isNull(invites.usedAt), gt(invites.expiresAt, now)));
  return (result.meta.changes ?? 0) > 0;
}

/** D1 batch is a transaction. changes() chains only this batch's winning writes,
 * not a timestamp shared with another reset, and any SQL failure rolls all three back.
 * Match Better Auth 1.7.14's credential identity, including account_id = user_id.
 */
export async function completePasswordReset(d1: D1Database, id: string, userId: string, hash: string, now: number,
  proof?: { deviceId: string; sessionId: string; identity: string }): Promise<boolean> {
  const results = await d1.batch([
    d1.prepare(`UPDATE accounts SET password = ?, updated_at = ?
      WHERE user_id = ? AND account_id = ? AND provider_id = 'credential'
      AND EXISTS (SELECT 1 FROM invites i JOIN users u ON u.id = i.user_id
        WHERE i.id = ? AND i.user_id = ? AND i.purpose = 'reset' AND i.used_at IS NULL
        AND i.expires_at > ? AND coalesce(u.banned, 0) = 0)
      AND (? IS NULL OR EXISTS (SELECT 1 FROM devices d JOIN sessions s ON s.id = d.push_session_id
        WHERE d.id = ? AND d.notification_identity = ? AND d.disabled = 0 AND d.owner_id = ?
          AND s.id = ? AND s.user_id = d.owner_id AND s.expires_at > unixepoch('subsec') * 1000))`)
      .bind(hash, now, userId, userId, id, userId, now, proof?.deviceId ?? null, proof?.deviceId ?? null,
        proof?.identity ?? null, userId, proof?.sessionId ?? null),
    d1.prepare(`UPDATE invites SET used_at = ? WHERE id = ? AND user_id = ?
      AND purpose = 'reset' AND used_at IS NULL AND expires_at > ? AND changes() > 0 RETURNING id`)
      .bind(now, id, userId, now),
    d1.prepare('DELETE FROM sessions WHERE user_id = ? AND changes() > 0').bind(userId),
  ]);
  return results[1].results.length === 1;
}

export async function releaseInvite(d1: D1Database, id: string): Promise<void> {
  await db(d1).update(invites).set({ usedAt: null }).where(eq(invites.id, id));
}

export async function listOpenInvites(d1: D1Database, now: number): Promise<InviteRow[]> {
  return db(d1)
    .select()
    .from(invites)
    .where(and(eq(invites.purpose, 'invite'), isNull(invites.usedAt), gt(invites.expiresAt, now)))
    .orderBy(invites.createdAt);
}

export async function deleteOpenInvite(d1: D1Database, id: string): Promise<number> {
  const result = await db(d1).delete(invites).where(and(eq(invites.id, id), isNull(invites.usedAt)));
  return result.meta.changes ?? 0;
}

/** Hourly cleanup: expired sessions and reset tokens, and invites used or expired a day ago. */
export async function cleanupAccounts(d1: D1Database, now: number): Promise<void> {
  const cutoff = now - 24 * 3600_000;
  await d1.batch([
    d1.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    d1.prepare('DELETE FROM verifications WHERE expires_at < ?').bind(now),
    d1.prepare('DELETE FROM invites WHERE expires_at < ? OR (used_at IS NOT NULL AND used_at < ?)').bind(cutoff, cutoff),
  ]);
}
