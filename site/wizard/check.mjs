import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { readD1Migrations } from '@cloudflare/vitest-plugin';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { JSDOM } from 'jsdom';
import { wizard } from './handler.js';
import site from '../worker.js';

const origin = 'https://biubiubiu.app';
const bundle = JSON.parse(readFileSync('site/dist/wizard-package.json'));
const env = {
  WIZARD_OAUTH: JSON.stringify({ client: 'local', scopes: ['workers-scripts.write', 'd1.write'] }),
  ASSETS: { fetch: url => new Response(readFileSync('site/dist' + new URL(url).pathname)) },
};
const input = { account: 'a'.repeat(32), name: 'biu-123456789abc', upgrade: false,
  code: 'private-code', key: 'b'.repeat(64), verifier: 'c'.repeat(64), version: bundle.version };
function install(fields = {}, from = origin) {
  const body = JSON.stringify({ ...input, ...fields });
  return wizard(new Request(origin + '/deploy/install', { method: 'POST', body,
    headers: { Origin: from, 'Content-Type': 'application/json', 'Content-Length': String(body.length) } }), env);
}

test('package contains production modules and assets without build paths or maps', () => {
  assert.ok(bundle.modules['index.js'].includes('QuestionWaiter'));
  assert.ok(bundle.manifest['/sw.js']);
  assert.deepEqual(bundle.migration, { tag: 'v1', new_sqlite_classes: ['QuestionWaiter'] });
  assert.deepEqual(bundle.objects, [{ name: 'QUESTION_WAITER', class_name: 'QuestionWaiter' }]);
  assert.deepEqual(bundle.ratelimits.map(limit => limit.name).sort(),
    ['ACCOUNT_LIMITER', 'AUTH_LIMITER', 'RECOVERY_LIMITER', 'SEND_LIMITER']);
  assert.deepEqual(bundle.crons, ['* * * * *', '17 * * * *']);
  assert.doesNotMatch(JSON.stringify(bundle), /fixture@example\.com|biu-fixture|00000000-0000-4000-8000-000000000067/);
  assert.ok(bundle.manifest['/manifest.json']);
  assert.ok(!JSON.stringify(bundle).includes(process.cwd()));
  for (const path of Object.keys({ ...bundle.modules, ...bundle.manifest })) assert.doesNotMatch(path, /\.map$|\.dev\.vars/);
});

test('the packaged accounts Worker initializes exactly one administrator with the wizard key', async t => {
  const instance = 'https://' + input.name + '.sample.workers.dev';
  const worker = new Miniflare(convertV4MiniflareOptions({
    port: 0,
    compatibilityDate: bundle.compatibility_date,
    compatibilityFlags: bundle.compatibility_flags,
    modules: Object.entries(bundle.modules).map(([path, contents]) => ({ type: 'ESModule', path, contents })),
    bindings: { AUTH_MODE: 'accounts', MASTER_KEY: input.key },
    ratelimits: Object.fromEntries(bundle.ratelimits.map(({ name, ...limit }) => [name, limit])),
    d1Databases: ['DB'],
    durableObjects: { QUESTION_WAITER: { className: 'QuestionWaiter', useSQLite: true } },
  }));
  t.after(() => worker.dispose());
  const db = await worker.getD1Database('DB');
  const migrations = await readD1Migrations('migrations');
  assert.deepEqual(bundle.migrations.map(m => m.name), migrations.map(m => m.name));
  for (const { queries } of migrations) await db.batch(queries.map(sql => db.prepare(sql)));
  const mode = async () => (await worker.dispatchFetch(instance + '/api/account/mode')).json();
  const bootstrap = masterKey => worker.dispatchFetch(instance + '/api/account/bootstrap', {
    method: 'POST', headers: { Origin: instance, 'Content-Type': 'application/json' },
    body: JSON.stringify({ masterKey, email: 'admin@example.com', name: 'Admin', password: 'local-test-password' }),
  });
  assert.equal((await mode()).hasUsers, false);
  assert.equal((await bootstrap('wrong')).status, 401);
  const created = await bootstrap(input.key);
  assert.equal(created.status, 200);
  assert.equal((await created.json()).user.role, 'admin');
  assert.equal((await mode()).hasUsers, true);
  assert.equal((await bootstrap(input.key)).status, 409);
});

test('short installer URL preserves language and private testing is the default', async () => {
  const res = await site.fetch(new Request(origin + '/deploy?lang=zh'), env);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/deploy/?lang=zh');
  const config = () => new Request(origin + '/deploy/config');
  assert.equal((await (await site.fetch(config(), env)).json()).privateClient, true);
  const WIZARD_OAUTH = JSON.stringify({ ...JSON.parse(env.WIZARD_OAUTH), visibility: 'public' });
  assert.equal((await (await site.fetch(config(), { ...env, WIZARD_OAUTH })).json()).privateClient, false);
});

test('missing configuration fails closed and callback cannot load analytics or be framed', async () => {
  assert.equal((await wizard(new Request(origin + '/deploy/config'), {})).status, 503);
  for (const scope of ['workers-scripts.edit', 'workers-scripts.admin', 'offline_access']) {
    const WIZARD_OAUTH = JSON.stringify({ client: 'local', scopes: [scope, 'd1.write'] });
    assert.equal((await wizard(new Request(origin + '/deploy/config'), { ...env, WIZARD_OAUTH })).status, 503);
  }
  const page = await wizard(new Request(origin + '/deploy/callback?code=private-code'), env);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  assert.match(page.headers.get('cache-control'), /no-store/);
  assert.doesNotMatch(await page.text(), /private-code|googletag|ga\.js/);
});

test('bad state is consumed, URL cleaned and no deployment requested', async t => {
  wizardPage(t, '/deploy/callback?state=wrong&code=private-code');
  sessionStorage.setItem('biubiubiu:oauth', JSON.stringify({ state: 'right', expires: Date.now() + 60000, version: bundle.version }));
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({ version: bundle.version }));
  await import('./wizard.js');
  assert.equal(location.search, '');
  assert.equal(sessionStorage.length, 0);
  assert.equal(document.querySelector('#confirm').hidden, true);
  assert.match(document.querySelector('#status').textContent, /invalid/);
  assert.deepEqual(calls.mock.calls.map(c => c.arguments[0]), ['/deploy/config']);
});

test('rejects cross-origin, oversized, malformed and path injection before network', async t => {
  const calls = t.mock.method(globalThis, 'fetch', () => { throw Error(); });
  assert.equal((await install({}, 'https://example.org')).status, 403);
  for (const fields of [{ name: '../other' }, { account: '../' }, { key: 'short' }, { upgrade: true }, { code: 'a'.repeat(5000) }])
    assert.ok((await install(fields)).status >= 400);
  for (const authMode of [null, '', false, ['accounts'], {}, 'ACCOUNTS', 'accounts '])
    assert.equal((await install({ authMode })).status, 400);
  for (const authMode of ['master', 'accounts', null])
    assert.equal((await install({ upgrade: true, key: undefined, authMode })).status, 400);
  assert.equal((await install({ AUTH_MODE: 'accounts' })).status, 400);
  assert.equal(calls.mock.callCount(), 0);
});

test('Worker uses manual redirects and never follows token endpoint redirects', async t => {
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.redirect('https://example.org/', 307));
  const response = await install();
  assert.deepEqual(await response.json(), { stage: 'exchange' });
  assert.equal(calls.mock.callCount(), 1);
  assert.equal(calls.mock.calls[0].arguments[1].redirect, 'manual');
});

test('rejected grant and upstream errors cannot leak credentials', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(input, { status: 401 }));
  const res = await install();
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { stage: 'oauth' });
});

test('install, collision, upgrade, migration guard and partial publish failure', async t => {
  let db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const uuid = '12345678-1234-1234-1234-123456789abc';
  const script = '/workers/scripts/' + input.name;
  const jwt = 'header.e30.signature';
  let current, fail, duringUpload, writes = 0, rejectInheritance = false;
  const metadata = [];
  const ok = result => Response.json({ success: true, result });
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(opts.redirect, 'manual');
    if (url === 'https://dash.cloudflare.com/oauth2/token') {
      assert.equal(opts.body.get('code_verifier'), input.verifier);
      return Response.json({ access_token: 'sensitive' });
    }
    const base = 'https://api.cloudflare.com/client/v4/accounts/' + input.account;
    assert.ok(url.startsWith(base));
    const path = url.slice(base.length);
    assert.equal(opts.headers.Authorization, 'Bearer ' + (path.includes('upload?') ? jwt : 'sensitive'));
    if (opts.method !== 'GET') writes++;
    if (path === fail) return Response.json({ success: false, errors: [input] });
    if (path === '/workers/subdomain') return ok({ subdomain: 'sample' });
    if (path === script + '/settings') return current ? ok(current) : Response.json({ errors: [{ code: 10007 }] }, { status: 404 });
    if (path === script + '/assets-upload-session') return ok({ jwt, buckets: [Object.keys(bundle.assets)] });
    if (path === '/workers/assets/upload?base64=true') {
      assert.equal([...opts.body.keys()].length, Object.keys(bundle.assets).length);
      duringUpload?.();
      return ok({ jwt: 'complete' });
    }
    if (path === '/d1/database') return ok({ uuid });
    if (path === '/d1/database/' + uuid) return ok({ name: input.name + '-db' });
    if (path.endsWith('/query')) {
      const { sql } = JSON.parse(opts.body);
      const results = sql.startsWith('SELECT') ? db.prepare(sql).all() : (db.exec(sql), []);
      return ok([{ success: true, results }]);
    }
    if (path === script || path === script + '?bindings_inherit=strict') {
      assert.equal(path, current ? script + '?bindings_inherit=strict' : script);
      const meta = JSON.parse(opts.body.get('metadata'));
      assert.equal(meta.assets.jwt, 'complete');
      assert.equal(meta.bindings.filter(b => b.type === 'ratelimit').length, 4);
      assert.ok(opts.body.has('index.js'));
      if (rejectInheritance)
        return Response.json({ success: false, errors: [{ code: 10057 }] }, { status: 400 });
      metadata.push(meta);
      current ||= meta;
      return ok({ id: input.name });
    }
    if (path === script + '/schedules') return ok({ schedules: JSON.parse(opts.body) });
    if (path === script + '/subdomain') return ok({ enabled: true });
    throw Error('Unexpected request');
  });
  const result = await install();
  assert.deepEqual(await result.json(), { address: 'https://' + input.name + '.sample.workers.dev', authMode: 'master' });
  assert.equal(db.prepare('SELECT count(*) AS n FROM d1_migrations').get().n, bundle.migrations.length);
  assert.equal(metadata[0].bindings.find(b => b.name === 'MASTER_KEY').text, input.key);
  assert.ok(!Object.hasOwn(metadata[0], 'bindings_inherit'));
  assert.deepEqual(metadata[0].migrations.steps[0].new_sqlite_classes, ['QuestionWaiter']);
  writes = 0;
  assert.equal((await install()).status, 502);
  const upgrade = { upgrade: true, key: undefined };
  const original = current;
  current = { bindings: [] };
  assert.equal((await install(upgrade)).status, 502);
  current = { bindings: [...original.bindings, { name: 'OTHER_SECRET', type: 'secret_text' }] };
  assert.equal((await install(upgrade)).status, 502);
  const binding = (text, type = 'plain_text') => ({ name: 'AUTH_MODE', type, text });
  for (const extra of [[binding('other')], [binding('accounts', 'secret_text')], [binding(['master'])],
    [binding('master'), binding('accounts')], [binding('accounts'), { name: 'CUSTOM', type: 'plain_text' }]]) {
    current = { bindings: [...original.bindings, ...extra] };
    assert.deepEqual(await (await install(upgrade)).json(), { stage: 'identity' });
  }
  assert.equal(writes, 0);
  current = original;
  // The key disappears after the final settings read, while Cloudflare resolves the upload.
  rejectInheritance = true;
  assert.deepEqual(await (await install(upgrade)).json(), { stage: 'changed' });
  assert.equal(metadata.length, 1);
  rejectInheritance = false;
  fail = script + '/schedules';
  assert.deepEqual(await (await install(upgrade)).json(), { stage: 'cron' });
  assert.deepEqual(metadata[1].bindings.find(b => b.name === 'MASTER_KEY'), { name: 'MASTER_KEY', type: 'inherit' });
  assert.ok(!metadata[1].migrations);
  fail = undefined;
  db.exec(`
    INSERT INTO users (id, name, email, role) VALUES ('u1', 'Admin', 'admin@example.com', 'admin');
    INSERT INTO accounts (id, account_id, provider_id, user_id, password, updated_at)
      VALUES ('a1', 'u1', 'credential', 'u1', 'stored-hash', 1);
  `);
  const readAdmin = () => db.prepare(`
    SELECT users.email, users.role, accounts.password FROM users JOIN accounts ON users.id = accounts.user_id
    WHERE users.id = 'u1'
  `).get();
  const admin = readAdmin();
  assert.equal(admin.role, 'admin');
  // The settings API may return the same bindings in a different order.
  duringUpload = () => { current = { bindings: [...current.bindings].reverse() }; };
  for (const mode of [undefined, 'master', 'accounts']) {
    current = { bindings: mode ? [...original.bindings, binding(mode)] : original.bindings };
    assert.equal((await (await install(upgrade)).json()).authMode, mode ?? 'master');
    const { bindings } = metadata.at(-1);
    assert.deepEqual(bindings.find(b => b.name === 'AUTH_MODE'), mode && binding(mode));
    assert.deepEqual(bindings.find(b => b.name === 'DB'), { name: 'DB', type: 'd1', id: uuid });
    assert.deepEqual(bindings.find(b => b.name === 'MASTER_KEY'), { name: 'MASTER_KEY', type: 'inherit' });
    assert.deepEqual(readAdmin(), admin);
  }
  const before = metadata.length;
  for (const latest of [
    [...original.bindings, binding('master')],
    original.bindings,
    [...original.bindings, binding('accounts'), { name: 'NEW_SECRET', type: 'secret_text' }],
    current.bindings.map(b => b.name === 'DB' ? { ...b, id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' } : b),
  ]) {
    current = { bindings: [...original.bindings, binding('accounts')] };
    duringUpload = () => { current = { bindings: latest }; };
    assert.deepEqual(await (await install(upgrade)).json(), { stage: 'changed' });
    assert.equal(metadata.length, before);
    assert.deepEqual(readAdmin(), admin);
  }
  duringUpload = undefined;
  current = original;
  db.exec("INSERT INTO d1_migrations (name) VALUES ('future.sql')");
  assert.deepEqual(await (await install(upgrade)).json(), { stage: 'schema' });
  assert.equal(metadata.length, before);

  for (const authMode of ['master', 'accounts']) {
    db.close();
    db = new DatabaseSync(':memory:');
    current = null;
    assert.equal((await (await install({ authMode })).json()).authMode, authMode);
    assert.equal(current.bindings.find(b => b.name === 'MASTER_KEY').text, input.key);
    assert.deepEqual(current.bindings.find(b => b.name === 'AUTH_MODE'),
      authMode === 'accounts' ? binding(authMode) : undefined);
  }
});

test('valid callback requires saving a fresh key and clears it even on failure', async t => {
  const get = wizardPage(t, '/deploy/callback?state=valid&code=private-code');
  const { account, name, version, verifier, upgrade } = input;
  sessionStorage.setItem('biubiubiu:oauth', JSON.stringify({ account, name, version, verifier, upgrade,
    state: 'valid', expires: Date.now() + 60000 }));
  const calls = t.mock.method(globalThis, 'fetch', async path => path === '/deploy/config'
    ? Response.json({ version }) : Response.json({ stage: 'worker' }, { status: 502 }));
  await import('./wizard.js?confirm');
  assert.equal(get('confirm').hidden, false);
  assert.equal(get('authSelection').textContent, 'Sign-in mode · Personal');
  assert.equal(get('authCost').hidden, true);
  assert.equal(get('install').disabled, true);
  assert.equal(sessionStorage.length, 0);
  assert.equal(calls.mock.callCount(), 1);
  const key = get('key').value;
  assert.match(key, /^[a-f0-9]{64}$/);
  get('language').value = 'es';
  get('language').onchange();
  assert.equal(get('key').value, key);
  assert.equal(sessionStorage.length, 0);
  get('language').value = 'en';
  get('language').onchange();
  get('saved').click();
  assert.equal(get('install').disabled, false);
  await get('install').onclick();
  assert.equal(get('key').value, '');
  assert.equal(get('install').disabled, true);
  assert.equal(get('open').hidden, true);
  assert.match(get('status').textContent, /unconfirmed/);
  assert.equal(calls.mock.calls[1].arguments[0], '/deploy/install');
  assert.equal(calls.mock.calls[1].arguments[1].referrer, origin + '/deploy/');
  assert.equal(JSON.parse(calls.mock.calls[1].arguments[1].body).key, key);
});

function wizardPage(t, path) {
  const dom = new JSDOM(readFileSync('site/dist/wizard-shell.txt'), { url: origin + path });
  // Exercise the reduced-motion path without requiring a canvas implementation.
  dom.window.matchMedia = () => ({ matches: false, addEventListener() {} });
  for (const k of ['location', 'history', 'document', 'sessionStorage']) {
    globalThis[k] = dom.window[k];
    t.after(() => { delete globalThis[k]; });
  }
  t.after(() => dom.window.close());
  return id => document.getElementById(id);
}

test('all five languages preserve wizard state and validation before PKCE consent', async t => {
  const get = wizardPage(t, '/deploy/?lang=zh');
  const config = JSON.parse(env.WIZARD_OAUTH);
  const calls = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ ...config, version: bundle.version, privateClient: true }));
  const assign = t.mock.fn();
  globalThis.location = { origin, pathname: '/deploy/', search: '?lang=zh', assign };
  await import('./wizard.js?steps');
  assert.match(get('private').textContent, /Eraire/);
  assert.equal(get('private').hidden, false);
  assert.equal(get('name').readOnly, true);
  get('upgrade').click();
  get('next').click();
  assert.equal(get('name').readOnly, false);
  get('account').value = 'invalid';
  get('next').click();
  assert.equal(get('review').hidden, true);
  const { messages } = await import('./wizard-i18n.js');
  for (const lang of ['zh', 'en', 'ja', 'ko', 'es']) {
    get('language').value = lang;
    get('language').onchange();
    assert.deepEqual(Object.keys(messages[lang]).sort(), Object.keys(messages.en).sort());
    assert.equal(document.documentElement.lang, lang);
    const docs = (lang === 'en' ? '/' : '/' + lang + '/') + 'docs/';
    assert.equal(get('guide').getAttribute('href'), docs + 'web-installer/');
    assert.ok(get('manual').getAttribute('href').startsWith(docs + 'deployment/#'));
    assert.equal(get('status').textContent, messages[lang].invalidAccount);
    assert.equal(get('account').value, 'invalid');
    assert.equal(get('steps').querySelectorAll('button').length, 4);
    assert.equal(get('details').hidden, false);
  }
  get('account').value = input.account;
  get('next').click();
  assert.equal(get('status').textContent, messages.es.invalidName);
  get('name').value = input.name;
  get('next').click();
  get('back').click();
  get('account').value = 'D'.repeat(32);
  get('next').click();
  assert.equal(get('target').textContent, 'd'.repeat(32));
  assert.equal(get('review').hidden, false);
  assert.equal(get('summary').querySelectorAll('.perm').length, 3);
  assert.equal(get('steps').querySelectorAll('i.complete').length, 2);
  assert.equal(get('steps').querySelectorAll('[aria-current]').length, 1);
  assert.equal(get('workerLabel').textContent, 'Workers Scripts');
  assert.equal(sessionStorage.length, 0);
  assert.equal(assign.mock.callCount(), 0);
  await get('authorize').onclick();
  const url = new URL(assign.mock.calls[0].arguments[0]);
  const pending = JSON.parse(sessionStorage.getItem('biubiubiu:oauth'));
  assert.equal(pending.lang, 'es');
  assert.equal(pending.upgrade, true);
  assert.ok(!Object.hasOwn(pending, 'authMode'));
  assert.equal(pending.account, get('target').textContent);
  assert.equal(url.searchParams.get('scope'), config.scopes.join(' '));
  assert.equal(url.searchParams.get('state'), pending.state);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.href.includes(pending.verifier), false);
  assert.equal(calls.mock.callCount(), 1);
});

test('upgrade requires backup confirmation, never sends a key and rejects unrelated result URLs', async t => {
  const get = wizardPage(t, '/deploy/callback?state=ok&code=private-code');
  const { account, name, version, verifier } = input;
  sessionStorage.setItem('biubiubiu:oauth', JSON.stringify({ account, name, version, verifier,
    lang: 'ja', upgrade: true, state: 'ok', expires: Date.now() + 60000 }));
  const calls = t.mock.method(globalThis, 'fetch', async path => path === '/deploy/config'
    ? Response.json({ version }) : Response.json({ authMode: 'accounts', address: 'https://example.org' }));
  await import('./wizard.js?update');
  assert.equal(document.documentElement.lang, 'ja');
  assert.equal(get('secret').hidden, true);
  assert.equal(get('key').value, '');
  assert.equal(get('install').disabled, true);
  await get('install').onclick();
  assert.equal(calls.mock.callCount(), 1);
  get('saved').click();
  get('language').value = 'ko';
  get('language').onchange();
  assert.equal(get('saved').checked, true);
  assert.equal(location.search, '?lang=ko');
  const { messages } = await import('./wizard-i18n.js');
  assert.ok(get('intro').textContent.includes(messages.ko.avoidChanges));
  const request = get('install').onclick();
  assert.equal(get('intro').textContent, messages.ko.busyHint + ' ' + messages.ko.avoidChanges);
  await Promise.all([request, get('install').onclick()]);
  assert.equal(calls.mock.callCount(), 2);
  assert.equal(Object.hasOwn(JSON.parse(calls.mock.calls[1].arguments[1].body), 'key'), false);
  assert.equal(get('open').hidden, true);
  assert.equal(get('restart').hidden, false);
});

test('unconfigured installer offers localized recovery without an authorization action', async t => {
  const get = wizardPage(t, '/deploy/?lang=zh');
  t.mock.method(globalThis, 'fetch', async () => Response.json({ stage: 'config' }, { status: 503 }));
  await import('./wizard.js?unavailable');
  assert.match(get('status').textContent, /手动部署/);
  assert.equal(get('actions').hidden, true);
  assert.equal(get('mode').hidden, true);
  assert.equal(get('manual').hidden, false);
  assert.equal(get('open').hidden, true);
});

test('copy feedback stays on the button and deployment advances only on a verified result', async t => {
  const get = wizardPage(t, '/deploy/callback?state=ok&code=private-code');
  const { account, name, version, verifier } = input;
  sessionStorage.setItem('biubiubiu:oauth', JSON.stringify({ account, name, version, verifier,
    lang: 'en', upgrade: false, state: 'ok', expires: Date.now() + 60000 }));
  const install = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async path => path === '/deploy/config'
    ? Response.json({ version }) : install.promise);
  const writeText = t.mock.fn();
  document.defaultView.navigator.clipboard = { writeText };
  await import('./wizard.js?feedback');
  const stack = get('art').querySelector('svg');
  const symbol = () => stack.querySelector('.visible').dataset.symbol;
  assert.equal(symbol(), 'key');
  await get('copy').onclick();
  assert.equal(writeText.mock.calls[0].arguments[0], get('key').value);
  assert.equal(get('copy').getAttribute('aria-label'), 'Copied');
  assert.ok(get('copy').classList.contains('copied'));
  assert.equal(get('status').textContent, '');
  assert.equal(get('install').disabled, true);
  get('saved').click();
  const request = get('install').onclick();
  assert.equal(get('progress').hidden, false);
  assert.equal(symbol(), 'upload');
  assert.equal(get('open').hidden, true);
  install.resolve(Response.json({ authMode: 'master', address: 'https://' + name + '.sample.workers.dev' }));
  await request;
  assert.equal(get('progress').hidden, true);
  assert.equal(symbol(), 'tick');
  assert.equal(get('open').hidden, false);
  assert.equal(get('open').href, 'https://' + name + '.sample.workers.dev/');
  await get('copyUrl').onclick();
  assert.equal(writeText.mock.calls[1].arguments[0], 'https://' + name + '.sample.workers.dev');
  assert.ok(get('copyUrl').classList.contains('copied'));
  assert.equal(get('status').classList.contains('error'), false);
});

test('partial publication returns to account review in update mode without resubmitting', async t => {
  let get = wizardPage(t, '/deploy/callback?state=ok&code=private-code');
  const { account, name, version, verifier } = input;
  sessionStorage.setItem('biubiubiu:oauth', JSON.stringify({ account, name, version, verifier,
    lang: 'en', upgrade: false, authMode: 'accounts', state: 'ok', expires: Date.now() + 60000 }));
  const config = { ...JSON.parse(env.WIZARD_OAUTH), version };
  const calls = t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path === '/deploy/config') return Response.json(config);
    if (!JSON.parse(options.body).upgrade) return Response.json({ stage: 'publish' }, { status: 502 });
    return Response.json({ address: 'https://' + name + '.sample.workers.dev', authMode: 'accounts' });
  });
  await import('./wizard.js?retry');
  get('saved').click();
  await get('install').onclick();
  assert.equal(get('retry').hidden, false);
  assert.equal(get('destination').hidden, true);
  get('retry').click();
  assert.equal(get('authChoice').hidden, true);
  assert.equal(get('details').hidden, false);
  assert.equal(get('name').readOnly, false);
  assert.equal(get('name').value, name);
  assert.equal(get('account').value, account);
  assert.equal(get('key').value, '');
  get('next').click();
  assert.equal(get('authorize').hidden, false);
  assert.equal(calls.mock.callCount(), 2);
  const assign = t.mock.fn();
  globalThis.location = { origin, assign };
  await get('authorize').onclick();
  const pending = JSON.parse(sessionStorage.getItem('biubiubiu:oauth'));
  assert.equal(pending.upgrade, true);
  assert.ok(!Object.hasOwn(pending, 'authMode') && !Object.hasOwn(pending, 'key'));
  const state = new URL(assign.mock.calls[0].arguments[0]).searchParams.get('state');
  get = wizardPage(t, '/deploy/callback?code=fresh-code&state=' + state);
  sessionStorage.setItem('biubiubiu:oauth', JSON.stringify(pending));
  await import('./wizard.js?retryCallback');
  assert.equal(get('secret').hidden, true);
  assert.equal(get('saved').checked, false);
  get('saved').click();
  await get('install').onclick();
  const body = JSON.parse(calls.mock.calls.at(-1).arguments[1].body);
  assert.equal(body.upgrade, true);
  assert.equal(body.code, 'fresh-code');
  assert.equal(body.name, name);
  assert.equal(body.account, account);
  assert.ok(!Object.hasOwn(body, 'authMode') && !Object.hasOwn(body, 'key'));
  assert.equal(get('open').href, 'https://' + name + '.sample.workers.dev/admin');
});

test('multi-user selection survives language changes, account review and the OAuth round trip', async t => {
  const { messages } = await import('./wizard-i18n.js');
  const config = { ...JSON.parse(env.WIZARD_OAUTH), version: bundle.version };
  const assign = t.mock.fn();
  let get = wizardPage(t, '/deploy/?lang=zh');
  globalThis.location = { origin, pathname: '/deploy/', search: '?lang=zh', assign };
  const calls = t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path === '/deploy/config') return Response.json(config);
    const body = JSON.parse(options.body);
    return Response.json({ authMode: 'accounts', address: 'https://' + body.name + '.sample.workers.dev' });
  });
  await import('./wizard.js?choose');
  get('next').click();
  assert.equal(get('authChoice').hidden, false);
  assert.equal(get('authMode').value, 'master');
  get('authMode').value = 'accounts';
  get('authMode').onchange();
  get('account').value = input.account;
  get('next').click();
  get('back').click();
  for (const [lang, t] of Object.entries(messages)) {
    get('language').value = lang;
    get('language').onchange();
    assert.equal(get('authMode').selectedOptions[0].textContent, t.accounts);
    assert.match(get('paid').textContent, /Workers Paid/);
    get('next').click();
    assert.equal(get('authSelection').textContent, t.authLabel + ' · ' + t.accounts);
    assert.equal(get('authCost').hidden, false);
    get('back').click();
  }
  get('next').click();
  assert.equal(get('authSelection').textContent, messages.es.authLabel + ' · ' + messages.es.accounts);
  assert.equal(get('authCost').hidden, false);
  assert.match(get('authCost').textContent, /Workers Paid/);
  await get('authorize').onclick();
  const pending = sessionStorage.getItem('biubiubiu:oauth');
  assert.equal(JSON.parse(pending).authMode, 'accounts');
  const state = new URL(assign.mock.calls[0].arguments[0]).searchParams.get('state');
  get = wizardPage(t, '/deploy/callback?code=private-code&state=' + state);
  sessionStorage.setItem('biubiubiu:oauth', pending);
  await import('./wizard.js?accounts');
  assert.equal(get('install').disabled, true);
  assert.equal(get('authSelection').textContent, messages.es.authLabel + ' · ' + messages.es.accounts);
  assert.equal(get('authCost').hidden, false);
  assert.match(get('authCost').textContent, /Workers Paid/);
  assert.ok(get('intro').textContent.includes(messages.es.accountsHint));
  const key = get('key').value;
  assert.match(key, /^[a-f0-9]{64}$/);
  get('saved').click();
  await get('install').onclick();
  const body = JSON.parse(calls.mock.calls.at(-1).arguments[1].body);
  assert.equal(body.authMode, 'accounts');
  assert.equal(body.key, key);
  assert.equal(get('key').value, '');
  assert.equal(get('open').href, 'https://' + body.name + '.sample.workers.dev/admin');
  for (const [lang, t] of Object.entries(messages)) {
    get('language').value = lang;
    get('language').onchange();
    assert.equal(get('status').textContent, t.publishedAccounts);
    assert.match(get('status').textContent, /\/admin/);
    assert.equal(get('visit').textContent, t.admin);
  }
});

test('an update uses only the server mode and offers setup if publication was interrupted', async t => {
  const get = wizardPage(t, '/deploy/callback?code=private-code&state=ok');
  const { account, name, version, verifier } = input;
  sessionStorage.setItem('biubiubiu:oauth', JSON.stringify({ account, name, version, verifier,
    lang: 'zh', upgrade: true, state: 'ok', expires: Date.now() + 60000 }));
  const calls = t.mock.method(globalThis, 'fetch', async path => path === '/deploy/config'
    ? Response.json({ version }) : Response.json({ address: 'https://' + name + '.sample.workers.dev', authMode: 'accounts' }));
  await import('./wizard.js?accountsUpgrade');
  assert.match(get('authSummary').textContent, /不能切换/);
  assert.equal(get('authChoice').hidden, true);
  get('saved').click();
  await get('install').onclick();
  const body = JSON.parse(calls.mock.calls.at(-1).arguments[1].body);
  assert.ok(!Object.hasOwn(body, 'authMode') && !Object.hasOwn(body, 'key'));
  assert.match(get('status').textContent, /原主密钥/);
  assert.match(get('open').href, /\/admin$/);
});

test('invalid or injected callback modes cannot reach confirmation', async t => {
  const { account, name, version, verifier } = input;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ version }));
  for (const [upgrade, authMode] of [[false, null], [true, 'accounts']]) {
    const get = wizardPage(t, '/deploy/callback?code=private-code&state=ok');
    sessionStorage.setItem('biubiubiu:oauth', JSON.stringify({ account, name, version, verifier,
      upgrade, authMode, state: 'ok', expires: Date.now() + 60000 }));
    await import('./wizard.js?badMode=' + upgrade);
    assert.equal(get('confirm').hidden, true);
    assert.equal(get('key').value, '');
    assert.match(get('status').textContent, /invalid/);
  }
});

test('account review after a domain failure keeps the selected mode without reusing the key', async t => {
  const get = wizardPage(t, '/deploy/callback?code=private-code&state=ok');
  const { account, name, version, verifier } = input;
  sessionStorage.setItem('biubiubiu:oauth', JSON.stringify({ account, name, version, verifier,
    upgrade: false, authMode: 'accounts', state: 'ok', expires: Date.now() + 60000 }));
  const config = { ...JSON.parse(env.WIZARD_OAUTH), version };
  t.mock.method(globalThis, 'fetch', async path => path === '/deploy/config'
    ? Response.json(config) : Response.json({ stage: 'domain' }, { status: 502 }));
  await import('./wizard.js?domainRetry');
  get('saved').click();
  await get('install').onclick();
  get('retry').click();
  assert.equal(get('authChoice').hidden, false);
  assert.equal(get('authMode').value, 'accounts');
  assert.equal(get('key').value, '');
  get('next').click();
  globalThis.location = { origin, assign: t.mock.fn() };
  await get('authorize').onclick();
  const pending = JSON.parse(sessionStorage.getItem('biubiubiu:oauth'));
  assert.equal(pending.authMode, 'accounts');
  assert.equal(pending.upgrade, false);
  assert.ok(!Object.hasOwn(pending, 'key'));
});
