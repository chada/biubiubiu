// Every URL, script, binding and SQL statement comes from this site build.
// Only new installations can select an authentication mode.
const marker = 'BIUBIUBIU_WIZARD';
function check(value) {
  if (!value) throw Error('Unexpected Cloudflare response');
}

// Compare settings without depending on binding order or JSON key order.
function bindingSnapshot(bindings) {
  return JSON.stringify([...bindings].sort((a, b) => a.name.localeCompare(b.name)), (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value);
}

async function uploadAssets(api, script, bundle) {
  const { buckets, jwt } = await api(script + '/assets-upload-session', 'POST', { manifest: bundle.manifest });
  check(jwt && Array.isArray(buckets));
  if (!buckets.flat().length) return jwt;
  let completion;
  // Newer upload sessions may request one raw file per request.
  const payload = jwt.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
  const single = JSON.parse(atob(payload)).wrangler_single_asset_uploads === true;
  const groups = single ? buckets.flat().map(hash => [hash]) : buckets;
  let index = 0;
  async function upload() {
    while (index < groups.length) {
      const group = groups[index++];
      const form = new FormData();
      let result;
      if (single) {
        const { data, type } = bundle.assets[group[0]];
        const file = new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type });
        result = await api('/workers/assets/upload/' + group[0], 'POST', file, jwt);
      } else {
        for (const hash of group) {
          const { data, type } = bundle.assets[hash];
          form.append(hash, new Blob([data], { type }), hash);
        }
        result = await api('/workers/assets/upload?base64=true', 'POST', form, jwt);
      }
      if (result?.jwt) completion = result.jwt;
    }
  }
  await Promise.all(Array.from({ length: Math.min(groups.length, 3) }, upload));
  check(completion);
  return completion;
}

async function migrate(api, id, migrations, upgrade) {
  const query = async sql => {
    const rows = await api('/d1/database/' + id + '/query', 'POST', { sql });
    check(Array.isArray(rows) && rows.length && rows.every(row => row.success === true));
    return rows.at(-1).results;
  };
  if (!upgrade) await query('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)');
  const done = await query('SELECT name FROM d1_migrations ORDER BY id');
  check(Array.isArray(done) && done.every((row, i) => row.name === migrations[i]?.name));
  for (const { name, sql } of migrations.slice(done.length)) {
    await query(sql + "\nINSERT INTO d1_migrations (name) VALUES ('" + name + "');");
  }
  const [last] = await query('SELECT count(*) AS total FROM d1_migrations');
  check(last.total === migrations.length);
}

export async function deploy({ account, name, upgrade, key, authMode }, token, bundle, progress) {
  const script = '/workers/scripts/' + name;
  // Without strict inheritance, an unresolved MASTER_KEY can be silently omitted at upload.
  const uploadPath = upgrade ? script + '?bindings_inherit=strict' : script;
  async function api(path, method = 'GET', data, auth = token) {
    const headers = { Authorization: 'Bearer ' + auth };
    let body = data;
    if (data && !(data instanceof FormData || data instanceof Blob)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(data);
    }
    const res = await fetch('https://api.cloudflare.com/client/v4/accounts/' + account + path,
      { method, body, headers, redirect: 'manual' });
    check(res.status < 300 || res.status >= 400);
    const response = await res.json();
    if (path === script + '/settings' && res.status === 404 && response.errors?.[0]?.code === 10007) return null;
    if (upgrade && path === uploadPath && method === 'PUT' && response.errors?.[0]?.code === 10057)
      progress('changed');
    check(res.ok && response.success === true);
    return response.result;
  }

  progress('domain');
  const { subdomain } = await api('/workers/subdomain');
  check(/^[a-z0-9-]{1,63}$/.test(subdomain) && typeof subdomain === 'string');
  progress('identity');
  const current = await api(script + '/settings');
  let id;
  let mode;
  if (upgrade) {
    const binding = name => current.bindings.find(b => b.name === name);
    check(binding(marker)?.type === 'plain_text' && binding(marker).text === name &&
      binding('MASTER_KEY')?.type === 'secret_text');
    const existing = binding('AUTH_MODE');
    if (existing) {
      check(existing.type === 'plain_text' && ['master', 'accounts'].includes(existing.text));
      mode = existing.text;
    }
    // A customized installation needs a manual upgrade. Never silently drop
    // extra secrets or bindings. Reject duplicate names as ambiguous.
    const known = new Set([marker, 'MASTER_KEY', 'AUTH_MODE', 'DB', ...bundle.ratelimits.map(b => b.name),
      ...bundle.objects.map(b => b.name)]);
    check(current.bindings.every(b => known.delete(b.name)));
    const db = binding('DB');
    check(db?.type === 'd1' && /^[a-f0-9-]{36}$/.test(db.id));
    id = db.id;
    check((await api('/d1/database/' + id)).name === name + '-db');
  } else {
    check(current === null);
    if (authMode === 'accounts') mode = authMode;
  }

  progress('assets');
  const jwt = await uploadAssets(api, script, bundle);
  if (!upgrade) {
    progress('database');
    id = (await api('/d1/database', 'POST', { name: name + '-db' })).uuid;
    check(/^[a-f0-9-]{36}$/.test(id));
  }
  progress('schema');
  await migrate(api, id, bundle.migrations, upgrade);

  progress('worker');
  const { tag, ...step } = bundle.migration;
  const metadata = {
    main_module: 'index.js',
    compatibility_date: bundle.compatibility_date,
    compatibility_flags: bundle.compatibility_flags,
    assets: { jwt },
    bindings: [
      { name: 'DB', type: 'd1', id },
      { name: marker, type: 'plain_text', text: name },
      ...(mode ? [{ name: 'AUTH_MODE', type: 'plain_text', text: mode }] : []),
      upgrade ? { name: 'MASTER_KEY', type: 'inherit' } : { name: 'MASTER_KEY', type: 'secret_text', text: key },
      ...bundle.ratelimits.map(limit => ({ ...limit, type: 'ratelimit' })),
      ...bundle.objects.map(object => ({ ...object, type: 'durable_object_namespace' })),
    ],
    ...(!upgrade && { migrations: { new_tag: tag, steps: [step] } }),
  };
  const form = new FormData();
  form.set('metadata', JSON.stringify(metadata));
  for (const [path, code] of Object.entries(bundle.modules))
    form.set(path, new Blob([code], { type: 'application/javascript+module' }), path);
  if (upgrade) {
    // Uploads and migrations can take time. Recheck immediately before replacing the Worker.
    progress('changed');
    const latest = await api(script + '/settings');
    check(latest && bindingSnapshot(latest.bindings) === bindingSnapshot(current.bindings));
    progress('worker');
  }
  check(await api(uploadPath, 'PUT', form));
  progress('cron');
  const { schedules } = await api(script + '/schedules', 'PUT', bundle.crons.map(cron => ({ cron })));
  check(bundle.crons.every(cron => schedules.some(item => item.cron === cron)));
  progress('publish');
  const published = await api(script + '/subdomain', 'POST', { enabled: true, previews_enabled: false });
  check(published.enabled === true);
  return { address: 'https://' + name + '.' + subdomain + '.workers.dev', authMode: mode ?? 'master' };
}
