const params = new URLSearchParams(location.search);
const callback = location.pathname === '/deploy/callback';
if (callback) history.replaceState(null, '', '/deploy/');
const $ = id => document.getElementById(id);
const random = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), byte => byte.toString(16).padStart(2, '0')).join('');
const storage = 'biubiubiu:oauth';
const pending = callback ? JSON.parse(sessionStorage.getItem(storage)) : null;
sessionStorage.removeItem(storage);
const zh = (pending?.lang || params.get('lang')) === 'zh';
const t = (cn, en) => zh ? cn : en;
const lang = t('zh', 'en');
document.documentElement.lang = lang;
$('language').textContent = t('English', '简体中文');
$('language').href = '/deploy/?lang=' + t('en', 'zh');
$('manual').textContent = t('手动部署指南', 'Manual deployment');
$('restart').href = '/deploy/?lang=' + lang;
$('restart').textContent = t('重新开始', 'Start over');
$('revoke').textContent = t('在 Cloudflare 查看或撤销授权 ↗', 'Review or revoke access on Cloudflare ↗');
$('heading').textContent = t('部署到自己的账号', 'Deploy to your account');
$('intro').textContent = t(
  '只需 Cloudflare 账号。请先在 Workers & Pages 开通 workers.dev。授权官网本次使用 Workers Scripts 和 D1 写权限，范围可能覆盖账号内其他资源。无需提供 API 密钥。',
  'Only a Cloudflare account is needed. Set up workers.dev in Workers & Pages first. This site requests Workers Scripts and D1 write access for this run. Access may cover other resources in the account. No API key needed.');
const status = text => { $('status').textContent = text; };
const invalid = t('授权已取消、过期或无法验证，请重新开始。', 'Authorization cancelled, expired or invalid. Start over.');
const errors = {
  oauth: invalid,
  exchange: t('官网暂时无法连接 Cloudflare 授权服务。请稍后重试。', 'Unable to reach the Cloudflare token service. Try again later.'),
  package: t('版本已变化或不可用，请重新开始。', 'Build changed or unavailable. Start over.'),
  domain: t('检查账号 ID、权限和 workers.dev 子域名。', 'Check account ID, permissions and workers.dev subdomain.'),
  identity: t('实例冲突或无法确认由向导创建，请核对名称和绑定。', 'Name conflict or unrecognized installation. Check name and bindings.'),
  assets: t('静态资源上传失败，请检查配额后重试。', 'Asset upload failed. Check quotas and retry.'),
  database: t('D1 创建失败，请检查同名数据库和配额。', 'D1 creation failed. Check for a name conflict or quota.'),
  schema: t('数据库迁移未确认，请检查 D1 迁移记录和备份。', 'Migration unconfirmed. Inspect D1 migration history and backups.'),
  worker: t('Worker 上传未确认，请先检查控制台。', 'Worker upload unconfirmed. Check the dashboard first.'),
  cron: t('Worker 已上传，定时任务未确认。检查配额后选择升级重试。', 'Worker uploaded. Check Cron quotas and retry with Update.'),
  publish: t('Worker 已上传，域名未确认。检查 workers.dev 后选择升级重试。', 'Worker uploaded. Check workers.dev and retry with Update.'),
};

function setup(config) {
  $('setup').hidden = false;
  $('action').textContent = t('操作', 'Action');
  $('mode').options[0].text = t('新建实例', 'New installation');
  $('mode').options[1].text = t('升级向导创建的实例', 'Update a wizard installation');
  $('dashboard').textContent = t('打开 Cloudflare，在账号菜单复制 Account ID ↗', 'Open Cloudflare and copy Account ID from the account menu ↗');
  $('authorize').textContent = t('前往 Cloudflare 授权 →', 'Authorize on Cloudflare →');
  $('mode').onchange = () => {
    const upgrade = $('mode').value === 'upgrade';
    $('name').readOnly = !upgrade;
    $('name').value = upgrade ? '' : 'biu-' + random(6);
    $('name').placeholder = 'biu-0123456789ab';
    $('resources').textContent = upgrade
      ? t('先备份 D1。保留数据和主密钥，替换代码、绑定和定时任务，重新启用公开网址。', 'Back up D1 first. Keeps data and master key, replaces code, bindings and schedules and re-enables the public URL.')
      : t('将创建公开的 Worker、D1 数据库、Durable Object 和两项定时任务。可能产生费用。', 'Creates a public Worker, D1 database, Durable Object and two Cron triggers. Usage charges may apply.');
  };
  $('mode').onchange();
  $('authorize').onclick = async () => {
    const account = $('account').value.trim().toLowerCase();
    const name = $('name').value.trim();
    if (!/^[a-f0-9]{32}$/.test(account) || !/^biu-[a-f0-9]{12}$/.test(name))
      return status(t('请检查账号 ID 和 Worker 名称。', 'Check account ID and Worker name.'));
    const verifier = random(32);
    const state = random(32);
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(hash))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
    sessionStorage.setItem(storage, JSON.stringify({ account, name, upgrade: $('mode').value === 'upgrade',
      verifier, state, lang, version: config.version, expires: Date.now() + 600000 }));
    location.assign('https://dash.cloudflare.com/oauth2/auth?' + new URLSearchParams({
      response_type: 'code', client_id: config.client, redirect_uri: location.origin + '/deploy/callback',
      scope: config.scopes.join(' '), state, code_challenge: challenge, code_challenge_method: 'S256',
    }));
  };
}

function confirmInstall(config) {
  const code = params.get('code');
  if (!code || params.has('error') || !pending || pending.state !== params.get('state') ||
      Date.now() >= pending.expires || pending.version !== config.version) return status(invalid);
  const { account, name, upgrade, verifier, version } = pending;
  $('target').textContent = [name, name + '-db', account].join(' · ');
  $('confirm').hidden = false;
  $('secret').hidden = upgrade;
  $('install').textContent = upgrade ? t('确认升级', 'Update now') : t('确认部署', 'Deploy now');
  $('install').disabled = !upgrade;
  if (!upgrade) {
    $('key').value = random(32);
    $('copy').textContent = t('复制主密钥', 'Copy master key');
    $('copy').onclick = async () => {
      try {
        await navigator.clipboard.writeText($('key').value);
        status(t('已复制，请保存到密码管理器。', 'Copied. Save it in your password manager.'));
      } catch { $('key').type = 'text'; $('key').select(); }
    };
    $('save').textContent = t('我已保存主密钥。官网仅在本次请求中转交给 Cloudflare Secret。', 'I saved my key. The site forwards it once as a Cloudflare secret.');
    $('saved').checked = false;
    $('saved').onchange = () => { $('install').disabled = !$('saved').checked; };
  }
  $('install').onclick = async () => {
    $('install').disabled = true;
    $('saved').disabled = true;
    $('secret').hidden = true;
    status(t('正在授权和部署，请保持页面打开…', 'Authorizing and deploying. Keep this page open…'));
    const body = JSON.stringify({ account, name, upgrade, verifier, code, version, key: upgrade ? undefined : $('key').value });
    $('key').value = '';
    const unknown = t('结果未知，请先检查 Cloudflare 控制台中的 Worker 和 D1。', 'Result unknown. Check Worker and D1 in Cloudflare first.');
    try {
      // Keep the Origin header for the server's CSRF check. Never send a callback URL as Referer.
      const response = await fetch('/deploy/install', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body, redirect: 'error',
        referrerPolicy: 'same-origin', referrer: location.origin + '/deploy/',
      });
      const result = await response.json();
      if (!response.ok || !result.address) return status(errors[result.stage] || unknown);
      status(t('Cloudflare 已确认发布。网址生效后打开应用，在 /admin 使用主密钥登录。', 'Cloudflare confirmed publication. Once live, open the app and use your key at /admin.'));
      $('open').href = $('open').textContent = result.address;
      $('open').hidden = false;
    } catch { status(unknown); }
  };
}

try {
  const config = await (await fetch('/deploy/config')).json();
  if (!config.version) throw Error();
  $('version').textContent = config.version;
  if (config.privateClient) {
    $('intro').textContent = t(
      '目前仅限 Eraire 账号成员私测。请在 Cloudflare 登录该账号的成员身份，并仅选择 Eraire。其他用户请先使用手动部署指南。',
      'Private test for Eraire members only. Sign in to Cloudflare as a member and select only Eraire. Other users can follow the manual deployment guide.'
    ) + ' ' + $('intro').textContent;
  }
  if (callback) confirmInstall(config);
  else setup(config);
} catch {
  status(t('网页部署暂未开放，请参阅下方手动部署指南。', 'Web installation is unavailable. See the manual deployment guide below.'));
}
