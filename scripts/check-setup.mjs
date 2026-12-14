import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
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

test('remote migrations fail closed without personal settings', () => {
  const result = spawnSync(process.execPath, ['scripts/migrate.mjs', '--remote'], {
    encoding: 'utf8', env: { ...process.env, BIUBIUBIU_GENERIC: '1' },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Set databaseId/);
});
