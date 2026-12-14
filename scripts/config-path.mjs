import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export function configPath(root = process.cwd()) {
  const local = resolve(root, 'wrangler.local.jsonc');
  return process.env.BIUBIUBIU_CONFIG
    ? resolve(root, process.env.BIUBIUBIU_CONFIG)
    : existsSync(local) ? local : resolve(root, 'wrangler.jsonc');
}
