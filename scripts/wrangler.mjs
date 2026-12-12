#!/usr/bin/env node
// Keep secrets and D1 commands on the same config as vite.config.ts.
// Deploy itself reads the generated config from the Vite build.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const local = join(root, 'wrangler.local.jsonc');
const config = process.env.BIUBIUBIU_CONFIG
  ? resolve(root, process.env.BIUBIUBIU_CONFIG)
  : existsSync(local) ? local : join(root, 'wrangler.jsonc');

// Invoke the installed CLI directly so paths with spaces survive on Windows too.
const require = createRequire(import.meta.url);
const manifest = require.resolve('wrangler/package.json');
const cli = join(dirname(manifest), require(manifest).bin.wrangler);
const args = [cli, ...process.argv.slice(2), '--config', config];
const { status, error } = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
if (error) throw error;
process.exitCode = status ?? 1;
