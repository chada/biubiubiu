import { reactRouter } from "@react-router/dev/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { existsSync } from "fs";
import path from "path";
import { defineConfig } from "vite";

// A gitignored wrangler.local.jsonc (your own name, domain, database_id) wins over the
// generic wrangler.jsonc; the build output, and so `wrangler deploy`, follow it.
const localConfig = path.resolve(__dirname, "wrangler.local.jsonc");

export default defineConfig({
  plugins: [
    cloudflare({
      viteEnvironment: { name: "ssr" },
      configPath: existsSync(localConfig) ? localConfig : undefined,
    }),
    tailwindcss(),
    reactRouter(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./app"),
    },
    tsconfigPaths: true,
  },
});
