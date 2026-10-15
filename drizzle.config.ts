import { defineConfig } from 'drizzle-kit';

// Drizzle Kit only writes migrations/*.sql; `wrangler d1 migrations apply` runs them.
// migrations/meta holds the snapshot Drizzle diffs against (baseline: 0005_settings).
export default defineConfig({
  dialect: 'sqlite',
  schema: './workers/db/schema.ts',
  out: './migrations',
});
