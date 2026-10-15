import { b64url, b64urlDecode } from './util';

/**
 * PBKDF2-HMAC-SHA256 through WebCrypto. 100,000 iterations is the most Workers allows;
 * scrypt (Better Auth's default) runs in JS and can exceed the free plan's CPU limit.
 * Stored as "pbkdf2-sha256$<iterations>$<salt>$<hash>" so parameters can change later.
 */
export const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const HASH_BYTES = 32;

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, HASH_BYTES * 8);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(password, salt, iterations);
  return `pbkdf2-sha256$${iterations}$${b64url(salt)}$${b64url(hash)}`;
}

export async function verifyPassword({ hash, password }: { hash: string; password: string }): Promise<boolean> {
  const [algorithm, rawIterations, rawSalt, rawHash] = hash.split('$');
  const iterations = Number(rawIterations);
  if (algorithm !== 'pbkdf2-sha256' || !Number.isInteger(iterations) || !rawSalt || !rawHash) return false;
  const expected = b64urlDecode(rawHash);
  const actual = await derive(password, b64urlDecode(rawSalt), iterations);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}
