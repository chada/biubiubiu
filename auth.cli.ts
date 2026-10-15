// Reference only: shows which fields Better Auth and its plugins expect, via
//   npx @better-auth/cli@1.4 generate --config auth.cli.ts --output tmp/auth-schema.ts
// (pass an output path inside the repo; the CLI treats absolute paths as relative).
// The real schema is workers/db/schema.ts, kept by hand: with the admin plugin on, the CLI
// names the session table "session" instead of "sessions".
import { betterAuth } from 'better-auth/minimal';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { authOptions } from './workers/accounts';

export const auth = betterAuth({
  ...authOptions(),
  database: drizzleAdapter({} as never, { provider: 'sqlite' }),
});
