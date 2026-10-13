import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { FIXTURES } from "./test/fixtures";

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
          // The real limiters (from wrangler.jsonc) with limits no suite reaches; the 429
          // paths are tested with an injected fake limiter.
          ratelimits: {
            AUTH_LIMITER: { namespace_id: "4101", simple: { limit: 100_000, period: 60 } },
            SEND_LIMITER: { namespace_id: "4102", simple: { limit: 100_000, period: 60 } },
          },
        },
      };
    }),
  ],
  test: {
    setupFiles: ["./test/apply-migrations.ts"],
  },
});
