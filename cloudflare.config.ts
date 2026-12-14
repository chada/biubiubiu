// Wrangler still manages D1 migrations and secrets. Translate the same JSONC
// for Vite and cf, rejecting unsupported deployment settings before upload.
import { readFileSync } from 'node:fs';
import { bindings, defineConfig, exports, triggers, type WorkerConfig } from 'cf/config';
import { parse, type ParseError } from 'jsonc-parser';
import { z } from 'zod';
import { configPath } from './scripts/config-path.mjs';

const route = z.union([z.string(), z.strictObject({
  pattern: z.string(), custom_domain: z.boolean().optional(),
  zone_id: z.string().optional(), zone_name: z.string().optional(),
})]);
const schema = z.strictObject({
  $schema: z.string().optional(),
  name: z.string(), main: z.string(), compatibility_date: z.string(),
  compatibility_flags: z.array(z.string()).optional(),
  account_id: z.string().optional(),
  workers_dev: z.boolean().optional(), preview_urls: z.boolean().optional(),
  routes: z.array(route).default([]), route: route.optional(),
  triggers: z.strictObject({ crons: z.array(z.string()) }).optional(),
  vars: z.record(z.string(), z.json()).default({}),
  d1_databases: z.array(z.strictObject({
    binding: z.string(), database_name: z.string(), database_id: z.string().optional(),
    migrations_dir: z.string().optional(), migrations_table: z.string().optional(),
  })),
  ratelimits: z.array(z.strictObject({
    name: z.string(), namespace_id: z.string(),
    simple: z.strictObject({ limit: z.number(), period: z.literal([10, 60]) }),
  })).default([]),
  send_email: z.array(z.strictObject({
    name: z.string(), destination_address: z.string().optional(),
    allowed_destination_addresses: z.array(z.string()).optional(),
    allowed_sender_addresses: z.array(z.string()).optional(),
  })).default([]),
  durable_objects: z.strictObject({
    bindings: z.array(z.strictObject({ name: z.string(), class_name: z.literal('QuestionWaiter') })),
  }).optional(),
  // cf manages SQLite class creation via exports. The installer still needs
  // the original migration tag for upgrades of Wrangler-created Workers.
  migrations: z.tuple([z.strictObject({
    tag: z.literal('v1'), new_sqlite_classes: z.tuple([z.literal('QuestionWaiter')]),
  })]).optional(),
});

const errors: ParseError[] = [];
const raw = parse(readFileSync(configPath(), 'utf8'), errors, { allowTrailingComma: true });
if (errors.length) throw new Error('Invalid Wrangler JSONC configuration');
const config = schema.parse(raw);
const env: NonNullable<WorkerConfig['env']> = {};
for (const [key, value] of Object.entries(config.vars)) {
  env[key] = typeof value === 'string' ? bindings.text(value) : bindings.json(value);
}
for (const db of config.d1_databases) {
  env[db.binding] = bindings.d1({ name: db.database_name, id: db.database_id });
}
for (const limit of config.ratelimits) {
  env[limit.name] = bindings.rateLimit({ namespace: limit.namespace_id, simple: limit.simple });
}
for (const email of config.send_email) {
  if (email.destination_address && email.allowed_destination_addresses) throw Error('Conflicting email restrictions');
  const destinations = email.destination_address
    ? { destinationAddress: email.destination_address }
    : { allowedDestinationAddresses: email.allowed_destination_addresses };
  env[email.name] = bindings.sendEmail({ ...destinations, allowedSenderAddresses: email.allowed_sender_addresses });
}
for (const obj of config.durable_objects?.bindings ?? []) {
  if (!config.migrations) throw Error('QuestionWaiter requires the v1 SQLite migration');
  env[obj.name] = bindings.durableObject({ worker: config.name, exportName: obj.class_name });
}
const domains = [];
const routes = [];
for (const entry of config.route ? [...config.routes, config.route] : config.routes) {
  const route = typeof entry === 'string' ? { pattern: entry } : entry;
  if (route.custom_domain) domains.push(route.pattern);
  else routes.push(triggers.fetch({ pattern: route.pattern, zone: route.zone_id ?? route.zone_name }));
}
for (const schedule of config.triggers?.crons ?? []) routes.push(triggers.scheduled({ schedule }));

export default defineConfig({
  accountId: config.account_id,
  worker: {
    name: config.name,
    entrypoint: config.main,
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    workersDev: config.workers_dev,
    previewUrls: config.preview_urls,
    domains,
    triggers: routes,
    env,
    exports: config.migrations ? { QuestionWaiter: exports.durableObject({ storage: 'sqlite' }) } : {},
  },
});
