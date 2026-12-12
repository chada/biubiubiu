// Package only production output from the generic config. Never ship source maps,
// build paths, personal config, dotfiles or arbitrary files in the server directory.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { buildDefines } from '../../scripts/build-info.mjs';

const config = JSON.parse(readFileSync('build/server/wrangler.json'));
if (config.userConfigPath !== resolve('wrangler.jsonc') || config.main !== 'index.js' ||
    config.migrations.length !== 1 || config.migrations[0].tag !== 'v1') {
  throw Error('Expected generic app build with QuestionWaiter v1');
}
const types = {
  '.js': 'application/javascript', '.css': 'text/css', '.woff2': 'font/woff2',
  '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
};
const files = dir => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => entry.parentPath.slice(dir.length + 1) + (entry.parentPath === dir ? '' : '/') + entry.name);
const manifest = {};
const assets = {};
for (const path of files('build/client')) {
  if (path === '.assetsignore') continue;
  const type = types[extname(path)];
  if (!type || path.split('/').some(part => part.startsWith('.'))) throw Error('Unexpected asset ' + path);
  const data = readFileSync('build/client/' + path);
  const hash = createHash('sha256').update(type).update(data).digest('hex').slice(0, 32);
  manifest['/' + path] = { hash, size: data.length };
  assets[hash] = { type, data: data.toString('base64') };
}
const modules = {};
for (const path of files('build/server')) {
  if (path === 'index.js' || /^assets\/[\w.-]+\.js$/.test(path))
    modules[path] = readFileSync('build/server/' + path, 'utf8');
  else if (path !== 'wrangler.json' && !path.endsWith('.map') && !path.endsWith('.css')) throw Error('Unexpected module ' + path);
}
const migrations = readdirSync('migrations').filter(name => name.endsWith('.sql')).sort().map(name => {
  if (!/^\d+_\w+\.sql$/.test(name)) throw Error(name);
  return { name, sql: readFileSync('migrations/' + name, 'utf8') };
});
const { compatibility_date, compatibility_flags, ratelimits, triggers, durable_objects } = config;
const defines = buildDefines();
const version = JSON.parse(defines.__BIUBIUBIU_VERSION__) + '+' + JSON.parse(defines.__BIUBIUBIU_COMMIT__);
const bundle = { version, modules, assets, manifest, migrations, compatibility_date, compatibility_flags,
  ratelimits, crons: triggers.crons, objects: durable_objects.bindings, migration: config.migrations[0] };
writeFileSync('site/dist/wizard-package.json', JSON.stringify(bundle));
writeFileSync('site/dist/wizard-version.json', JSON.stringify({ version }));
