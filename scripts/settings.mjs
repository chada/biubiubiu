import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';

const schema = z.strictObject({
  name: z.string().min(1),
  databaseId: z.uuid(),
  compatibilityDate: z.iso.date().optional(),
  domains: z.array(z.string()).default([]),
  vars: z.record(z.string(), z.string()).default({}),
  email: z.boolean().default(false),
});

// The installer and tests use the public defaults even on a developer machine.
export function settings() {
  if (process.env.BIUBIUBIU_GENERIC === '1') return undefined;
  const json = process.env.BIUBIUBIU_SETTINGS ??
    (existsSync('cloudflare.local.json') ? readFileSync('cloudflare.local.json', 'utf8') : undefined);
  if (json === undefined) return undefined;
  return schema.parse(JSON.parse(json));
}

// cf requires a UUID for local migrations. Never use this ID remotely.
export const localDatabaseId = '00000000-0000-4000-8000-000000000001';
