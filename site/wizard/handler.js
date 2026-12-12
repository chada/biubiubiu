import { deploy } from './deploy.js';

const origin = 'https://biubiubiu.app';
const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
const json = (body, status = 200) => Response.json(body, { status, headers });
const asset = (env, file) => env.ASSETS.fetch(origin + '/' + file);

export async function wizard(request, env) {
  const url = new URL(request.url);
  let stage = 'config';
  try {
    if (request.method === 'GET' && ['/deploy/', '/deploy/callback'].includes(url.pathname)) {
      const page = await asset(env, 'wizard-shell.txt');
      return new Response(page.body, { status: page.status, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
    }
    const { client, scopes } = JSON.parse(env.WIZARD_OAUTH || '{}');
    if (!client || !Array.isArray(scopes) || scopes.length !== 2 ||
        !scopes.every(s => typeof s === 'string' && /^[\w.:-]+$/.test(s) && !s.startsWith('offline'))) return json({ stage }, 503);
    if (request.method === 'GET' && url.pathname === '/deploy/config') {
      const { version } = await (await asset(env, 'wizard-version.json')).json();
      return json({ client, scopes, version });
    }
    if (url.origin !== origin || url.pathname !== '/deploy/install' || request.method !== 'POST' ||
        request.headers.get('Origin') !== origin || request.headers.get('Content-Type') !== 'application/json' ||
        !(Number(request.headers.get('Content-Length')) > 0 && Number(request.headers.get('Content-Length')) <= 4096))
      return json({ stage: 'input' }, 403);
    stage = 'input';
    const input = await request.json();
    const { account, name, upgrade, key, code, verifier, version } = input;
    const matches = (value, re) => typeof value === 'string' && re.test(value);
    if (!matches(account, /^[a-f0-9]{32}$/) || !matches(name, /^biu-[a-f0-9]{12}$/) ||
        typeof upgrade !== 'boolean' || !(upgrade ? key === undefined : matches(key, /^[a-f0-9]{64}$/)) ||
        !matches(verifier, /^[a-f0-9]{64}$/) || !matches(code, /^\S{1,2048}$/)) return json({ stage }, 400);

    stage = 'oauth';
    const response = await fetch('https://dash.cloudflare.com/oauth2/token', {
      method: 'POST', redirect: 'error',
      body: new URLSearchParams({
        grant_type: 'authorization_code', code, client_id: client, code_verifier: verifier,
        redirect_uri: origin + '/deploy/callback',
      }),
    });
    const auth = await response.json();
    if (!response.ok || !auth.access_token || auth.refresh_token) return json({ stage }, 401);

    stage = 'package';
    const bundle = await (await asset(env, 'wizard-package.json')).json();
    if (!version || version !== bundle.version) return json({ stage }, 409);
    const address = await deploy(input, auth.access_token, bundle, next => { stage = next; });
    return json({ address });
  } catch {
    // Never log or reflect upstream bodies, request parameters or exception messages.
    return json({ stage }, 502);
  }
}
