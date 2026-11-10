import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { configDefaults, defineConfig } from "vitest/config";
import { FIXTURES } from "./test/fixtures";
import { buildDefines } from "./scripts/build-info.mjs";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrations = await readD1Migrations("migrations");
      return {
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            MASTER_KEY: "test-master-key",
            VAPID_PUBLIC_KEY: FIXTURES.vapidPublicKey,
            VAPID_PRIVATE_KEY: FIXTURES.vapidPrivateKey,
          },
          // An empty database for testing migrations against data written by older schemas.
          d1Databases: ["MIGRATION_DB"],
          // The real limiters (from wrangler.jsonc) with limits no suite reaches; the 429
          // paths are tested with an injected fake limiter.
          ratelimits: {
            AUTH_LIMITER: { namespace_id: "4101", simple: { limit: 100_000, period: 60 } },
            SEND_LIMITER: { namespace_id: "4102", simple: { limit: 100_000, period: 60 } },
            ACCOUNT_LIMITER: { namespace_id: "4103", simple: { limit: 100_000, period: 60 } },
            RECOVERY_LIMITER: { namespace_id: "4104", simple: { limit: 100_000, period: 60 } },
          },
        },
      };
    }),
  ],
  define: buildDefines(),
  test: {
    // Session worktrees under .claude/ hold their own copies of the tests.
    exclude: [...configDefaults.exclude, ".claude/**", "test/client/**"],
    setupFiles: ["./test/apply-migrations.ts"],
    // Tests that walk every route or run WebAuthn take ~1 s alone but several times that
    // when all files run in parallel on a busy machine; 5 s was too tight.
    testTimeout: 15_000,
    // The workers pool reports a rejected promise returned from an async function (promise
    // adoption) as unhandled before its handler attaches. Better Auth's error paths do that,
    // e.g. a wrong password; production logs no exception for them. Ignore only those.
    onUnhandledError(error) {
      return (error as { name?: string } | null)?.name === "APIError" ? false : undefined;
    },
  },
});
