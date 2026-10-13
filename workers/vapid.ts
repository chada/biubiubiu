import { b64url } from './util';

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

function b64urlDecode(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/**
 * Accepts VAPID_PRIVATE_KEY as either a JWK JSON string or the base64url raw 32-byte
 * private scalar printed by `npx web-push generate-vapid-keys` / `npm run setup`.
 * The raw form needs the uncompressed 65-byte VAPID_PUBLIC_KEY to fill in x/y.
 */
export function parseVapidPrivateKey(privateKey: string, publicKey: string): VapidPrivateJwk {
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
