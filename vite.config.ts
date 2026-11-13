import { reactRouter } from "@react-router/dev/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { existsSync } from "fs";
import path from "path";
import { defineConfig } from "vite";
import { buildDefines } from "./scripts/build-info.mjs";

// An explicit deployment config wins over the personal and generic defaults.
// The build output, and so `wrangler deploy`, follow the same selection.
const localConfig = path.resolve(import.meta.dirname, "wrangler.local.jsonc");

export default defineConfig({
  plugins: [
    cloudflare({
      viteEnvironment: { name: "ssr" },
      configPath: process.env.BIUBIUBIU_CONFIG
        ? path.resolve(import.meta.dirname, process.env.BIUBIUBIU_CONFIG)
        : existsSync(localConfig) ? localConfig : undefined,
    }),
    tailwindcss(),
    reactRouter(),
  ],
  define: buildDefines(),
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./app"),
    },
    tsconfigPaths: true,
  },
});
