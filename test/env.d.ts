import type { D1Migration } from "@cloudflare/vitest-plugin";

declare global {
  interface Env {
    TEST_MIGRATIONS: D1Migration[];
    MIGRATION_DB: D1Database;
    VAPID_PUBLIC_KEY: string;
    VAPID_PRIVATE_KEY: string;
  }
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
      MIGRATION_DB: D1Database;
      VAPID_PUBLIC_KEY: string;
      VAPID_PRIVATE_KEY: string;
    }
  }
}
