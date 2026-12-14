import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function sandbox(t, script) {
  const root = mkdtempSync(join(tmpdir(), 'biubiubiu setup '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  copyFileSync(new URL(script, import.meta.url), join(root, 'scripts', script));
  return realpathSync(root);
}

test('setup preserves existing settings and never prints key assignments', (t) => {
  const cwd = sandbox(t, 'setup.mjs');
  const setup = () => execFileSync(process.execPath, ['scripts/setup.mjs'], { cwd, encoding: 'utf8' });
  const file = join(cwd, '.dev.vars');
  assert.doesNotMatch(setup(), /(?:MASTER_KEY|VAPID_\w+_KEY)=/);
  const original = readFileSync(file, 'utf8');
  assert.equal(original.match(/^(?:MASTER_KEY|VAPID_\w+_KEY)=.+/gm)?.length, 3);
  assert.doesNotMatch(setup(), /(?:MASTER_KEY|VAPID_\w+_KEY)=/);
  assert.ok(readFileSync(file, 'utf8') === original);
});

test('secret and D1 commands use explicit, local, then default config', (t) => {
  const cwd = sandbox(t, 'wrangler.mjs');
  copyFileSync(new URL('config-path.mjs', import.meta.url), join(cwd, 'scripts/config-path.mjs'));
  // Record arguments without calling Cloudflare.
  const stub = join(cwd, 'node_modules', 'wrangler');
  mkdirSync(stub, { recursive: true });
  writeFileSync(join(stub, 'package.json'), JSON.stringify({ bin: { wrangler: 'cli.cjs' } }));
  writeFileSync(join(stub, 'cli.cjs'), 'console.log(JSON.stringify(process.argv.slice(2)))');
  function check(args, expected, override = '') {
    const result = execFileSync(process.execPath, ['scripts/wrangler.mjs', ...args], {
      cwd, encoding: 'utf8', env: { ...process.env, BIUBIUBIU_CONFIG: override },
    });
    assert.deepEqual(JSON.parse(result), [...args, '--config', join(cwd, expected)]);
  }
  const secret = ['secret', 'put', 'MASTER_KEY'];
  check(secret, 'wrangler.jsonc');
  writeFileSync(join(cwd, 'wrangler.local.jsonc'), '{}');
  check(secret, 'wrangler.local.jsonc');
  check(['d1', 'migrations', 'apply', 'DB', '--local'], 'wrangler.local.jsonc');
  check(secret, 'demo config.jsonc', 'demo config.jsonc');
});
