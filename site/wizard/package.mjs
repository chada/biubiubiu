// Package only production output from the generic config. Never ship source maps,
// build paths, personal config, dotfiles or arbitrary files in the server directory.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import { buildDefines } from '../../scripts/build-info.mjs';

const output = '.cloudflare/output';
const worker = output + '/v1/workers/default';
const { buildContext } = JSON.parse(readFileSync(output + '/v1/config.json'));
const built = JSON.parse(readFileSync(worker + '/worker.config.json'));
// Only export the allowlisted public metadata needed by the upload API.
if (!existsSync(output + '/generic') || buildContext.mode !== 'production' || buildContext.isPreview ||
    built.name !== 'biubiubiu' || built.manifest.mainModule !== 'index.js' ||
    built.domains?.length || built.env.DB?.id ||
    built.exports?.QuestionWaiter?.storage !== 'sqlite' || built.env.QUESTION_WAITER?.exportName !== 'QuestionWaiter') {
  throw Error('Expected generic app build with QuestionWaiter v1');
}
const client = worker + '/assets';
const server = worker + '/bundle';
const types = {
  '.js': 'application/javascript', '.css': 'text/css', '.woff2': 'font/woff2',
  '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
};
const files = dir => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => entry.parentPath.slice(dir.length + 1) + (entry.parentPath === dir ? '' : '/') + entry.name);
const manifest = {};
const assets = {};
for (const path of files(client)) {
  if (path === '.assetsignore') continue;
  const type = types[extname(path)];
  if (!type || path.split('/').some(part => part.startsWith('.'))) throw Error('Unexpected asset ' + path);
  const data = readFileSync(client + '/' + path);
  const hash = createHash('sha256').update(type).update(data).digest('hex').slice(0, 32);
  manifest['/' + path] = { hash, size: data.length };
  assets[hash] = { type, data: data.toString('base64') };
}
const modules = {};
for (const path of files(server)) {
  if (path === 'index.js' || /^assets\/[\w-][\w.-]*\.js$/.test(path))
    modules[path] = readFileSync(server + '/' + path, 'utf8');
  else if (!path.endsWith('.map') && !path.endsWith('.css')) throw Error('Unexpected module ' + path);
}
const migrations = readdirSync('migrations').filter(name => name.endsWith('.sql')).sort().map(name => {
  if (!/^\d+_\w+\.sql$/.test(name)) throw Error(name);
  return { name, sql: readFileSync('migrations/' + name, 'utf8') };
});
const ratelimits = Object.entries(built.env)
  .filter(([, binding]) => binding.type === 'rate-limit')
  .map(([name, { namespace, simple }]) => ({ name, namespace_id: namespace, simple }));
const defines = buildDefines();
const version = JSON.parse(defines.__BIUBIUBIU_VERSION__) + '+' + JSON.parse(defines.__BIUBIUBIU_COMMIT__);
const bundle = {
  version, modules, assets, manifest, migrations, ratelimits,
  compatibility_date: built.compatibilityDate,
  compatibility_flags: built.compatibilityFlags,
  crons: built.triggers.filter(t => t.type === 'scheduled').map(t => t.schedule),
  objects: [{ name: 'QUESTION_WAITER', class_name: 'QuestionWaiter' }],
  migration: { tag: 'v1', new_sqlite_classes: ['QuestionWaiter'] },
};
writeFileSync('site/dist/wizard-package.json', JSON.stringify(bundle));
writeFileSync('site/dist/wizard-version.json', JSON.stringify({ version }));
