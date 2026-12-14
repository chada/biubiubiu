import { docsLinks } from './docs-links.js';
import { messages } from './wizard-i18n.js';
import { celebrate, ico, showStack } from './wizard-art.js';

const params = new URLSearchParams(location.search);
const callback = location.pathname === '/deploy/callback';
if (callback) history.replaceState(null, '', '/deploy/');
const $ = (id) => document.getElementById(id);
const random = (n) =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
const storage = 'biubiubiu:oauth';
let pending;
try {
  if (callback) pending = JSON.parse(sessionStorage.getItem(storage));
  sessionStorage.removeItem(storage);
} catch {
  pending = null;
}

const root = document.documentElement;
const browser = document.defaultView;
const preference = pending?.lang || params.get('lang') || browser.navigator.language.split('-')[0];
let lang = Object.hasOwn(messages, preference) ? preference : 'en';
let config,
  step = 0,
  upgrade = false,
  authMode = 'master',
  message = '',
  busy = false;
const generated = 'biu-' + random(6);
const code = params.get('code');
const validAccount = (value) => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const validName = (value) => typeof value === 'string' && /^biu-[a-f0-9]{12}$/.test(value);
const systemDark = browser.matchMedia?.('(prefers-color-scheme: dark)');
const dark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : systemDark?.matches);
function showTheme() {
  $('theme').innerHTML = ico(dark() ? 'sun' : 'moon');
}
$('theme').onclick = () => {
  root.dataset.theme = dark() ? 'light' : 'dark';
  try {
    browser.localStorage.setItem('biubiubiu-site-theme', root.dataset.theme);
  } catch {}
  showTheme();
};
systemDark?.addEventListener('change', showTheme);
showTheme();
$('globe').innerHTML = ico('globe', 16);
for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = ico(el.dataset.icon);

function status(key) {
  message = key;
  const success = authMode === 'accounts' ? (upgrade ? 'updatedAccounts' : 'publishedAccounts') : 'published';
  $('status').textContent = messages[lang][key === 'published' ? success : key] || '';
  $('status').classList.toggle('error', !!key && key !== 'published');
}

function showCopy(button, copied) {
  const label = button.id === 'copy' ? 'copy' : 'copyUrl';
  button.classList.toggle('copied', copied);
  button.setAttribute('aria-label', messages[lang][copied ? 'copied' : label]);
  button.innerHTML = ico(copied ? 'tick' : 'copy');
}

function bindCopy(button, source) {
  let timer;
  button.onclick = async () => {
    try {
      await browser.navigator.clipboard.writeText(source.value ?? source.textContent);
      if (busy || button.closest('[hidden]')) return;
      browser.clearTimeout(timer);
      showCopy(button, true);
      timer = browser.setTimeout(() => showCopy(button, false), 2000);
    } catch {
      if (busy || button.closest('[hidden]')) return;
      showCopy(button, false);
      if (source === $('key')) {
        source.type = 'text';
        source.select();
      } else {
        browser.getSelection().selectAllChildren(source);
      }
    }
  };
}
bindCopy($('copy'), $('key'));
bindCopy($('copyUrl'), $('address'));

function render() {
  const t = messages[lang];
  root.lang = lang;
  document.title = 'biubiubiu · ' + t.wizard;
  $('language').value = lang;
  $('language').setAttribute(
    'aria-label',
    { zh: '语言', en: 'Language', ja: '言語', ko: '언어', es: 'Idioma' }[lang],
  );
  const links = docsLinks(lang);
  $('home').href = links.home;
  $('guide').href = links.installer;
  $('manual').href = links.manual;
  $('restart').href = '/deploy/?lang=' + lang;
  $('theme').setAttribute('aria-label', t.theme);
  for (const button of [$('copy'), $('copyUrl')]) showCopy(button, button.classList.contains('copied'));
  for (const el of document.querySelectorAll('[data-text]')) el.textContent = t[el.dataset.text];

  const failed = step === 4 && message !== 'published';
  const art = $('art');
  showStack(art.querySelector('.figure'), step, upgrade, failed, busy);
  $('progress').hidden = !busy;
  $('progress').setAttribute('aria-label', t.busy);
  $('stage').classList.toggle('deploying', busy);
  $('stage').classList.toggle('published', message === 'published');
  art.querySelector('.figlabel').textContent =
    'FIG. 0' +
    (step + 1) +
    '  /  ' +
    ['STACK', 'ACCOUNT', 'OAUTH', busy ? 'DEPLOY' : upgrade ? 'UPDATE' : 'SECRET', failed ? 'RETRY' : 'PUSH'][
      step
    ];
  art.querySelector('.caption').textContent = busy
    ? t.captions[0]
    : failed
      ? t.failed
      : step === 3 && upgrade
        ? t.updateHint
        : t.captions[step];
  const steps = $('steps');
  t.steps.forEach((label, i) => {
    let item = steps.children[i * 2];
    if (!item) {
      if (i) steps.append(document.createElement('i'));
      item = document.createElement('button');
      steps.append(item);
      item.onclick = () => go(i);
    }
    if (i) item.previousElementSibling.classList.toggle('complete', i <= step);
    const past = i < step && !failed;
    item.className = 'step ' + (past ? 'past' : i === step ? 'active' : '');
    item.disabled = !past || step >= 3;
    item.setAttribute('aria-label', label);
    if (i === step) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
    item.innerHTML = '<em>' + (past ? ico('tick', 13) : i + 1) + '</em><span></span>';
    item.lastChild.textContent = label;
  });
  $('steps').hidden = failed;
  $('heading').textContent = [
    t.start,
    t.connect,
    t.access,
    upgrade ? t.upgrade : t.secure,
    failed ? t.failed : t.done,
  ][step];
  $('intro').textContent = [
    t.startHint,
    t.connectHint,
    t.accessHint,
    upgrade ? t.replace : (authMode === 'accounts' ? t.accountsHint : t.secureHint) + ' ' + t.forward,
    '',
  ][step];
  if (busy) {
    $('heading').textContent = t.busy;
    $('intro').textContent = t.busyHint;
  }
  if (step === 3 && upgrade) $('intro').textContent += ' ' + t.avoidChanges;
  $('private').hidden = !config?.privateClient || step >= 3;
  $('mode').hidden = step !== 0;
  $('new').setAttribute('aria-pressed', String(!upgrade));
  $('upgrade').setAttribute('aria-pressed', String(upgrade));
  $('details').hidden = step !== 1;
  $('authChoice').hidden = upgrade;
  $('authMode').value = authMode;
  $('authSelection').textContent =
    upgrade && message !== 'published' ? t.updateHint : t.authLabel + ' · ' + t[authMode];
  $('authCost').hidden = upgrade || authMode !== 'accounts' || message === 'published';
  $('visit').textContent = authMode === 'accounts' ? t.admin : t.visit;
  $('hint').textContent = upgrade ? [t.existing, t.upgradeOnly, t.backup].join(' ') : t.generated;
  $('summary').hidden = step < 2 || !$('worker').textContent;
  $('review').hidden = step !== 2;
  $('summary').classList.toggle('permissions', step === 2);
  $('workerLabel').textContent = step === 2 ? 'Workers Scripts' : 'Worker';
  $('destination').hidden = $('open').hidden = message !== 'published';
  const partial = message === 'publish' || message === 'cron';
  $('retry').hidden = !failed || (!partial && message !== 'domain');
  $('retry').textContent = partial ? t.retryUpdate : t.reviewAccount;
  $('confirm').hidden = step !== 3 || busy;
  $('secret').hidden = upgrade || busy || step !== 3;
  $('save').textContent = upgrade ? t.backed : t.saved;
  $('install').textContent = upgrade ? t.upgrade : t.install;
  $('actions').hidden = step === 4 || busy;
  $('next').hidden = step > 1;
  $('back').hidden = step === 0 || step >= 3;
  $('authorize').hidden = step !== 2;
  $('install').hidden = step !== 3;
  $('restart').hidden = step < 3 || busy;
  status(message);
}
function go(to, key = '') {
  step = to;
  message = key;
  render();
  $('heading').focus();
}
$('language').onchange = () => {
  lang = $('language').value;
  history.replaceState(null, '', '/deploy/?lang=' + lang);
  render();
};
function selectMode(update) {
  if (upgrade !== update || !$('name').value) $('name').value = update ? '' : generated;
  upgrade = update;
  if (upgrade) authMode = 'master';
  $('name').readOnly = !upgrade;
  render();
}
$('authMode').onchange = () => {
  authMode = $('authMode').value;
};
$('new').onclick = () => selectMode(false);
$('upgrade').onclick = () => selectMode(true);
$('back').onclick = () => go(step - 1);
$('retry').onclick = () => {
  // A partial publish already created the Worker. Always review and reauthorize before updating it.
  upgrade = upgrade || message === 'publish' || message === 'cron';
  $('account').value = $('target').textContent;
  $('name').value = $('worker').textContent;
  $('name').readOnly = !upgrade;
  go(1);
};
function showTarget(account, name) {
  $('target').textContent = account;
  $('worker').textContent = name;
  $('database').textContent = name + '-db';
}
$('next').onclick = () => {
  if (step === 0) return go(1);
  if (step !== 1) return;
  const account = $('account').value.trim().toLowerCase();
  const name = $('name').value.trim();
  if (!validAccount(account)) {
    status('invalidAccount');
    return $('account').focus();
  }
  if (!validName(name)) {
    status('invalidName');
    return $('name').focus();
  }
  showTarget(account, name);
  go(2);
};
$('details').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.isComposing && e.target.tagName === 'INPUT') $('next').click();
};

$('authorize').onclick = async () => {
  if (step !== 2 || $('authorize').disabled) return;
  // Cloudflare only accepts the registered production callback.
  if (location.origin !== 'https://biubiubiu.app') return status('unavailable');
  $('authorize').disabled = true;
  const account = $('target').textContent,
    name = $('worker').textContent;
  try {
    const verifier = random(32);
    const state = random(32);
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(hash)))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceAll('=', '');
    sessionStorage.setItem(
      storage,
      JSON.stringify({
        account,
        name,
        upgrade,
        authMode: upgrade ? undefined : authMode,
        verifier,
        state,
        lang,
        version: config.version,
        expires: Date.now() + 600000,
      }),
    );
    location.assign(
      'https://dash.cloudflare.com/oauth2/auth?' +
        new URLSearchParams({
          response_type: 'code',
          client_id: config.client,
          redirect_uri: location.origin + '/deploy/callback',
          scope: config.scopes.join(' '),
          state,
          code_challenge: challenge,
          code_challenge_method: 'S256',
        }),
    );
  } catch {
    $('authorize').disabled = false;
    status('unavailable');
  }
};

function confirmInstall() {
  if (
    !code ||
    params.has('error') ||
    !pending?.state ||
    pending.state !== params.get('state') ||
    !(pending.expires > Date.now()) ||
    pending.version !== config.version ||
    !validAccount(pending.account) ||
    !validName(pending.name) ||
    typeof pending.upgrade !== 'boolean' ||
    (pending.upgrade
      ? pending.authMode !== undefined
      : ![undefined, 'master', 'accounts'].includes(pending.authMode)) ||
    typeof pending.verifier !== 'string' ||
    !/^[a-f0-9]{64}$/.test(pending.verifier)
  )
    return go(4, 'oauth');
  const { account, name, verifier, version } = pending;
  upgrade = pending.upgrade;
  authMode = pending.authMode ?? 'master';
  showTarget(account, name);
  $('saved').checked = false;
  $('saved').onchange = () => {
    $('install').disabled = !$('saved').checked;
  };
  if (!upgrade) $('key').value = random(32);
  go(3);
  $('install').onclick = async () => {
    if (busy || !$('saved').checked || step !== 3) return;
    $('install').disabled = true;
    busy = true;
    const body = JSON.stringify({
      account,
      name,
      upgrade,
      verifier,
      code,
      version,
      authMode: upgrade ? undefined : authMode,
      key: upgrade ? undefined : $('key').value,
    });
    $('key').value = '';
    go(3);
    try {
      // Keep the Origin header for the server's CSRF check. Never send a callback URL as Referer.
      const response = await fetch('/deploy/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        redirect: 'error',
        referrerPolicy: 'same-origin',
        referrer: location.origin + '/deploy/',
      });
      const result = await response.json();

      const errors = [
        'oauth',
        'exchange',
        'package',
        'domain',
        'identity',
        'changed',
        'assets',
        'database',
        'schema',
        'worker',
        'cron',
        'publish',
      ];
      busy = false;
      if (!response.ok) return go(4, errors.includes(result.stage) ? result.stage : 'unknown');
      const url = new URL(result.address);
      if (
        !['master', 'accounts'].includes(result.authMode) ||
        (!upgrade && result.authMode !== authMode) ||
        url.protocol !== 'https:' ||
        !url.hostname.startsWith(name + '.') ||
        !url.hostname.endsWith('.workers.dev')
      )
        return go(4, 'unknown');
      authMode = result.authMode;
      $('address').textContent = url.origin;
      $('open').href = url.origin + (authMode === 'accounts' ? '/admin' : '/');
      go(4, 'published');
    } catch {
      busy = false;
      return go(4, 'unknown');
    }
    celebrate();
  };
}
try {
  config = await (await fetch('/deploy/config')).json();
  if (!config.version) throw Error();
  $('version').textContent = config.version;
  if (callback) confirmInstall();
  else selectMode(false);
} catch {
  go(4, 'unavailable');
}
