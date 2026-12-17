import { randomDeviceSecret } from './util';

/**
 * Install id: a random, HttpOnly cookie set on every page this browser loads. Since iOS 17.2,
 * Safari copies a site's cookies into a Home Screen web app when it is added, so every install
 * made from the same Safari carries the same id, even after the app (and its storage) was deleted.
 * /api/subscribe uses it to rebind a reinstalled app to its old device row.
 *
 * Only a hash is stored. Like the device secret, the id is proof of ownership: only this
 * browser and the apps installed from it have it.
 */
const COOKIE = 'bb.install';
// Browsers cap cookie lifetime at 400 days; every page load pushes the expiry out again.
const MAX_AGE_S = 400 * 24 * 60 * 60;
const ID_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function readInstallId(request: Request): string | null {
  const match = (request.headers.get('Cookie') ?? '').match(/(?:^|;\s*)bb\.install=([^;]*)/);
  return match && ID_PATTERN.test(match[1]) ? match[1] : null;
}

export function newInstallCookie(request: Request, id = randomDeviceSecret()) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${id}; Path=/; Max-Age=${MAX_AGE_S}; HttpOnly; SameSite=Lax${secure}`;
}

/** Sets (or refreshes) the install cookie on an HTML page response. */
export function withInstallCookie(request: Request, response: Response): Response {
  if (request.method !== 'GET' || !response.headers.get('Content-Type')?.includes('text/html')) {
    return response;
  }
  const id = readInstallId(request) ?? randomDeviceSecret();
  const res = new Response(response.body, response);
  res.headers.append('Set-Cookie', newInstallCookie(request, id));
  return res;
}
