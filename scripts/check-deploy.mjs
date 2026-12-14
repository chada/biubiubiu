// Exercise the real build and CLI without account credentials or a remote D1.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const dbId = '00000000-0000-4000-8000-000000000067';
const settings = {
  name: 'biu-fixture',
  databaseId: dbId,
  domains: ['push.example.com'],
  vars: { EMAIL_FROM: 'fixture@example.com', AUTH_MODE: 'accounts' },
  email: true,
};

function build(generic) {
  const env = { ...process.env, BIUBIUBIU_GENERIC: generic ? '1' : '0', BIUBIUBIU_SETTINGS: JSON.stringify(settings) };
  execFileSync('npm', ['run', 'build'], { env, stdio: 'inherit' });
  execFileSync('npm', ['exec', '--offline', '--', 'cf', 'deploy', '--prebuilt', '--dry-run'], { env, stdio: 'inherit' });
  const worker = JSON.parse(readFileSync('.cloudflare/output/v1/workers/default/worker.config.json'));
  assert.equal(worker.manifest.mainModule, 'index.js');
  assert.equal(worker.compatibilityDate, '2026-09-01');
  assert.deepEqual(worker.compatibilityFlags, ['nodejs_compat']);
  assert.deepEqual(worker.triggers.map(t => t.schedule), ['* * * * *', '17 * * * *']);
  for (const [name, namespace, limit] of [
    ['AUTH_LIMITER', '4101', 10], ['SEND_LIMITER', '4102', 60],
    ['ACCOUNT_LIMITER', '4103', 10], ['RECOVERY_LIMITER', '4104', 3],
  ]) {
    assert.deepEqual(worker.env[name], { type: 'rate-limit', namespace, simple: { limit, period: 60 } });
  }
  assert.deepEqual(worker.env.QUESTION_WAITER, {
    type: 'durable-object', worker: worker.name, exportName: 'QuestionWaiter',
  });
  assert.deepEqual(worker.exports.QuestionWaiter, { type: 'durable-object', storage: 'sqlite' });
  return worker;
}

const personal = build(false);
assert.equal(personal.name, settings.name);
assert.equal(personal.env.DB.id, dbId);
assert.equal(personal.env.EMAIL_FROM.value, settings.vars.EMAIL_FROM);
assert.equal(personal.env.EMAIL.type, 'send-email');
assert.deepEqual(personal.domains, ['push.example.com']);
assert.equal(existsSync('.cloudflare/output/generic'), false);
const rejected = spawnSync(process.execPath, ['site/wizard/package.mjs'], { encoding: 'utf8' });
assert.notEqual(rejected.status, 0);
assert.match(rejected.stderr, /Expected generic app build/);

const standard = build(true);
assert.ok(existsSync('.cloudflare/output/generic'));
assert.equal(standard.name, 'biubiubiu');
assert.deepEqual(standard.env.DB, { type: 'd1', name: 'biubiubiu-db' });
assert.ok(!standard.env.EMAIL && !standard.env.EMAIL_FROM);
