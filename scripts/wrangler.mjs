#!/usr/bin/env node
// Runs wrangler with wrangler.local.jsonc when that file exists, otherwise wrangler.jsonc.
// `wrangler deploy` needs no wrapper: it reads the config the Vite build wrote.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const local = join(root, 'wrangler.local.jsonc');
const args = process.argv.slice(2);
if (existsSync(local)) args.push('--config', local);

const { status } = spawnSync('npx', ['wrangler', ...args], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(status ?? 1);
