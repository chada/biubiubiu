// Exercise the real build and CLI without account credentials or a remote D1.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'jsonc-parser';

const directory = mkdtempSync(join(tmpdir(), 'biu fixture '));
const fixture = join(directory, 'personal.jsonc');
const generic = parse(readFileSync('wrangler.jsonc', 'utf8'));
const dbId = '00000000-0000-4000-8000-000000000067';
const settings = {
  ...generic,
  name: 'biu-fixture',
  d1_databases: [{ ...generic.d1_databases[0], database_id: dbId }],
  routes: [{ pattern: 'push.example.com', custom_domain: true, zone_name: 'example.com' }],
  vars: { EMAIL_FROM: 'fixture@example.com', AUTH_MODE: 'accounts' },
  send_email: [{ name: 'EMAIL', allowed_sender_addresses: ['fixture@example.com'] }],
};

function build(config) {
  const env = { ...process.env, BIUBIUBIU_CONFIG: config };
  execFileSync('npm', ['run', 'build'], { env, stdio: 'inherit' });
  execFileSync('npm', ['exec', '--offline', '--', 'cf', 'deploy', '--prebuilt', '--dry-run'], { env, stdio: 'inherit' });
  const worker = JSON.parse(readFileSync('.cloudflare/output/v1/workers/default/worker.config.json'));
  assert.equal(worker.manifest.mainModule, 'index.js');
  assert.equal(worker.compatibilityDate, generic.compatibility_date);
  assert.deepEqual(worker.compatibilityFlags, generic.compatibility_flags);
  assert.deepEqual(worker.triggers.map(t => t.schedule), generic.triggers.crons);
  for (const { name, namespace_id, simple } of generic.ratelimits) {
    assert.deepEqual(worker.env[name], { type: 'rate-limit', namespace: namespace_id, simple });
  }
  assert.deepEqual(worker.env.QUESTION_WAITER, {
    type: 'durable-object', worker: worker.name, exportName: 'QuestionWaiter',
  });
  assert.deepEqual(worker.exports.QuestionWaiter, { type: 'durable-object', storage: 'sqlite' });
  return worker;
}

try {
  writeFileSync(fixture, JSON.stringify(settings));
  const personal = build(fixture);
  assert.equal(personal.name, settings.name);
  assert.equal(personal.env.DB.id, dbId);
  assert.equal(personal.env.EMAIL_FROM.value, settings.vars.EMAIL_FROM);
  assert.equal(personal.env.EMAIL.type, 'send-email');
  assert.deepEqual(personal.env.EMAIL.allowedSenderAddresses, [settings.vars.EMAIL_FROM]);
  assert.deepEqual(personal.domains, ['push.example.com']);
  assert.equal(existsSync('.cloudflare/output/generic'), false);
  const rejected = spawnSync(process.execPath, ['site/wizard/package.mjs'], { encoding: 'utf8' });
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /Expected generic app build/);

  const standard = build('wrangler.jsonc');
  assert.ok(existsSync('.cloudflare/output/generic'));
  assert.equal(standard.name, generic.name);
  assert.deepEqual(standard.env.DB, { type: 'd1', name: generic.d1_databases[0].database_name });
  assert.ok(!standard.env.EMAIL && !standard.env.EMAIL_FROM);
} finally {
  rmSync(directory, { recursive: true, force: true });
}
