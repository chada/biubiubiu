import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { buildDefines } from "./scripts/build-info.mjs";

export default defineConfig({
  define: buildDefines(),
  resolve: { alias: { "@": fileURLToPath(new URL("./app", import.meta.url)) } },
  test: {
    environment: "jsdom",
    environmentOptions: { jsdom: { url: "https://pwa.test" } },
    include: ["test/client/**/*.test.tsx"],
  },
});
