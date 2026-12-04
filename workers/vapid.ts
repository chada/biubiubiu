import type { Env } from './types';
import { b64url, b64urlDecode } from './util';

/** Raised when VAPID_PRIVATE_KEY / VAPID_PUBLIC_KEY cannot be turned into a signing key. */
export class VapidKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VapidKeyError';
  }
}

export interface VapidPrivateJwk extends JsonWebKey {
  kty: 'EC';
  crv: 'P-256';
  d: string;
  x: string;
  y: string;
}

/**
 * Accepts VAPID_PRIVATE_KEY as either a JWK JSON string or the base64url raw 32-byte
 * private scalar printed by `npx web-push generate-vapid-keys` / `npm run setup`.
 * The raw form needs the uncompressed 65-byte VAPID_PUBLIC_KEY to fill in x/y.
 */
export function parseVapidPrivateKey(privateKey: string | undefined, publicKey: string | undefined): VapidPrivateJwk {
  const trimmed = (privateKey ?? '').trim();
  if (!trimmed) throw new VapidKeyError('VAPID_PRIVATE_KEY is not set.');

  if (trimmed.startsWith('{')) {
    let jwk: Partial<VapidPrivateJwk>;
    try {
      jwk = JSON.parse(trimmed) as Partial<VapidPrivateJwk>;
    } catch {
      throw new VapidKeyError('VAPID_PRIVATE_KEY looks like JSON but could not be parsed as a JWK.');
    }
    if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.d || !jwk.x || !jwk.y) {
      throw new VapidKeyError('VAPID_PRIVATE_KEY JWK must be an EC P-256 private key with d, x and y.');
    }
    return jwk as VapidPrivateJwk;
  }

  let d: Uint8Array;
  let pub: Uint8Array;
  try {
    d = b64urlDecode(trimmed);
    pub = b64urlDecode((publicKey ?? '').trim());
  } catch {
    throw new VapidKeyError('VAPID keys must be base64url strings or a JWK JSON string.');
  }
  if (d.length !== 32) {
    throw new VapidKeyError(`VAPID_PRIVATE_KEY must decode to 32 bytes (got ${d.length}).`);
  }
  if (pub.length !== 65 || pub[0] !== 0x04) {
    throw new VapidKeyError(
      'VAPID_PUBLIC_KEY must be a base64url uncompressed P-256 point (65 bytes) when VAPID_PRIVATE_KEY is in raw form.'
    );
  }
  return {
    kty: 'EC',
    crv: 'P-256',
    d: b64url(d),
    x: b64url(pub.slice(1, 33)),
    y: b64url(pub.slice(33, 65)),
  };
}

export interface VapidKeys {
  /** base64url uncompressed P-256 point, handed to browsers as applicationServerKey. */
  publicKey: string;
  privateJWK: VapidPrivateJwk;
}

const SETTINGS_KEY = 'vapid_private_jwk';

/** Generated keys never change once stored, so each isolate reads D1 at most once. */
let storedKeys: VapidKeys | null = null;
let envKeysCache: { key: string; value: VapidKeys } | null = null;

function keysFromJwk(jwk: VapidPrivateJwk): VapidKeys {
  const x = b64urlDecode(jwk.x);
  const y = b64urlDecode(jwk.y);
  const point = new Uint8Array(65);
  point[0] = 0x04;
  point.set(x, 1);
  point.set(y, 33);
  return { publicKey: b64url(point), privateJWK: jwk };
}

/**
 * The VAPID key pair: VAPID_PRIVATE_KEY / VAPID_PUBLIC_KEY when set, otherwise a pair
 * generated on first use and kept in D1, so a fresh deployment works with no key setup.
 * Concurrent first calls race on INSERT OR IGNORE and all read back the winning pair.
 */
export async function getVapidKeys(
  env: Pick<Env, 'DB' | 'VAPID_PUBLIC_KEY' | 'VAPID_PRIVATE_KEY'>
): Promise<VapidKeys> {
  const priv = (env.VAPID_PRIVATE_KEY ?? '').trim();
  const pub = (env.VAPID_PUBLIC_KEY ?? '').trim();
  if (priv || pub) {
    const cacheKey = `${priv}\0${pub}`;
    if (envKeysCache?.key === cacheKey) return envKeysCache.value;
    const privateJWK = parseVapidPrivateKey(priv, pub);
    const value = { publicKey: keysFromJwk(privateJWK).publicKey, privateJWK };
    envKeysCache = { key: cacheKey, value };
    return value;
  }
  if (storedKeys) return storedKeys;

  const select = () =>
    env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(SETTINGS_KEY).first<string>('value');
  let value = await select();
  if (!value) {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    const { kty, crv, d, x, y } = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey;
    await env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
      .bind(SETTINGS_KEY, JSON.stringify({ kty, crv, d, x, y }))
      .run();
    value = await select();
  }
  if (!value) throw new VapidKeyError('Could not store a generated VAPID key pair in D1.');
  storedKeys = keysFromJwk(parseVapidPrivateKey(value, ''));
  return storedKeys;
}
