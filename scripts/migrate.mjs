import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { localDatabaseId, settings } from './settings.mjs';

const local = process.argv[2] === '--local';
if (!local && process.argv[2] !== '--remote') throw Error('Specify --local or --remote');
const id = settings()?.databaseId ?? (local ? localDatabaseId : undefined);
if (!id) throw Error('Set databaseId in cloudflare.local.json or BIUBIUBIU_SETTINGS before deploying');
const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve('cf/package.json')), 'bin/cf');
execFileSync(process.execPath, [cli, 'd1', 'migrations', 'apply', id, ...(local ? ['--local'] : [])], { stdio: 'inherit' });
