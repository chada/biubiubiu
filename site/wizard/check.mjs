import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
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
  assert.equal(bundle.ratelimits.length, 4);
  assert.deepEqual(bundle.crons, ['* * * * *', '17 * * * *']);
  assert.doesNotMatch(JSON.stringify(bundle), /fixture@example\.com|biu-fixture|00000000-0000-4000-8000-000000000067/);
  assert.ok(bundle.manifest['/manifest.json']);
  assert.ok(!JSON.stringify(bundle).includes(process.cwd()));
  for (const path of Object.keys({ ...bundle.modules, ...bundle.manifest })) assert.doesNotMatch(path, /\.map$|\.dev\.vars/);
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
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const uuid = '12345678-1234-1234-1234-123456789abc';
  const script = '/workers/scripts/' + input.name;
  const jwt = 'header.e30.signature';
  let current, fail, writes = 0;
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
      return ok({ jwt: 'complete' });
    }
    if (path === '/d1/database') return ok({ uuid });
    if (path === '/d1/database/' + uuid) return ok({ name: input.name + '-db' });
    if (path.endsWith('/query')) {
      const { sql } = JSON.parse(opts.body);
      const results = sql.startsWith('SELECT') ? db.prepare(sql).all() : (db.exec(sql), []);
      return ok([{ success: true, results }]);
    }
    if (path === script) {
      const meta = JSON.parse(opts.body.get('metadata'));
      assert.equal(meta.assets.jwt, 'complete');
      assert.equal(meta.bindings.filter(b => b.type === 'ratelimit').length, 4);
      assert.ok(opts.body.has('index.js'));
      metadata.push(meta);
      current ||= meta;
      return ok({ id: input.name });
    }
    if (path === script + '/schedules') return ok({ schedules: JSON.parse(opts.body) });
    if (path === script + '/subdomain') return ok({ enabled: true });
    throw Error('Unexpected request');
  });
  const result = await install();
  assert.deepEqual(await result.json(), { address: 'https://' + input.name + '.sample.workers.dev' });
  assert.equal(db.prepare('SELECT count(*) AS n FROM d1_migrations').get().n, bundle.migrations.length);
  assert.equal(metadata[0].bindings.find(b => b.name === 'MASTER_KEY').text, input.key);
  assert.deepEqual(metadata[0].migrations.steps[0].new_sqlite_classes, ['QuestionWaiter']);
  writes = 0;
  assert.equal((await install()).status, 502);
  const upgrade = { upgrade: true, key: undefined };
  const original = current;
  current = { bindings: [] };
  assert.equal((await install(upgrade)).status, 502);
  current = { bindings: [...original.bindings, { name: 'OTHER_SECRET', type: 'secret_text' }] };
  assert.equal((await install(upgrade)).status, 502);
  assert.equal(writes, 0);
  current = original;
  fail = script + '/schedules';
  assert.deepEqual(await (await install(upgrade)).json(), { stage: 'cron' });
  assert.deepEqual(metadata[1].bindings.find(b => b.name === 'MASTER_KEY'), { name: 'MASTER_KEY', type: 'inherit' });
  assert.ok(!metadata[1].migrations);
  db.exec("INSERT INTO d1_migrations (name) VALUES ('future.sql')");
  assert.deepEqual(await (await install(upgrade)).json(), { stage: 'schema' });
  assert.equal(metadata.length, 2);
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
    ? Response.json({ version }) : Response.json({ address: 'https://example.org' }));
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
  await Promise.all([get('install').onclick(), get('install').onclick()]);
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
  install.resolve(Response.json({ address: 'https://' + name + '.sample.workers.dev' }));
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
  const get = wizardPage(t, '/deploy/callback?state=ok&code=private-code');
  const { account, name, version, verifier } = input;
  sessionStorage.setItem('biubiubiu:oauth', JSON.stringify({ account, name, version, verifier,
    lang: 'en', upgrade: false, state: 'ok', expires: Date.now() + 60000 }));
  const calls = t.mock.method(globalThis, 'fetch', async path => path === '/deploy/config'
    ? Response.json({ version }) : Response.json({ stage: 'publish' }, { status: 502 }));
  await import('./wizard.js?retry');
  get('saved').click();
  await get('install').onclick();
  assert.equal(get('retry').hidden, false);
  assert.equal(get('destination').hidden, true);
  get('retry').click();
  assert.equal(get('details').hidden, false);
  assert.equal(get('name').readOnly, false);
  assert.equal(get('name').value, name);
  assert.equal(get('account').value, account);
  assert.equal(get('key').value, '');
  get('next').click();
  assert.equal(get('authorize').hidden, false);
  assert.equal(calls.mock.callCount(), 2);
});
