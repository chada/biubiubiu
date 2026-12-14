import { reactRouter } from "@react-router/dev/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { configPath } from "./scripts/config-path.mjs";
import { defineConfig } from "vite";
import { buildDefines } from "./scripts/build-info.mjs";

const genericBuild = configPath() === path.resolve("wrangler.jsonc");

export default defineConfig({
  plugins: [
    cloudflare({
      types: { generate: false },
      persistState: { path: ".wrangler/state" },
    }),
    {
      name: "installer-build-origin",
      // Vite plugin 2 clears the output directory before every build.
      // Only mark builds that used the checked-in configuration.
      buildApp: {
        order: "post",
        async handler() {
          if (genericBuild) {
            await writeFile(".cloudflare/output/generic", "wrangler.jsonc");
          }
        },
      },
    },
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
