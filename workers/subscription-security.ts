import type { Env } from './types';
import { b64urlDecode } from './util';

const providers = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', 'push.services.mozilla.com'];

export function trustedEndpoint(env: Env, endpoint: string) {
  try {
    const url = new URL(endpoint);
    const extra = (env.PUSH_ALLOWED_HOSTS ?? '').split(',').map(h => h.trim().toLowerCase());
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash &&
      (providers.includes(url.hostname) || url.hostname.endsWith('.notify.windows.com') ||
        url.hostname.endsWith('.push.apple.com') || extra.includes(url.hostname));
  } catch { return false; }
}

export async function validSubscription(env: Env, endpoint: string, key: string, auth: string) {
  if (!trustedEndpoint(env, endpoint) || typeof key !== 'string' || typeof auth !== 'string' ||
      !/^[\w-]{87}=?$/.test(key) || !/^[\w-]{22}(?:==)?$/.test(auth)) return false;
  try {
    await crypto.subtle.importKey('raw', b64urlDecode(key), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    return true;
  } catch { return false; }
}
