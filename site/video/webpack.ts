import path from "node:path";
import { enableTailwind } from "@remotion/tailwind-v4";
import type { WebpackOverrideFn } from "@remotion/bundler";

const app = path.join(process.cwd(), "app");

/** Tailwind v4 for the app's components, and the client's `@/` import alias. */
export const webpackOverride: WebpackOverrideFn = (config) => {
  const tailwind = enableTailwind(config);
  return {
    ...tailwind,
    resolve: { ...tailwind.resolve, alias: { ...(tailwind.resolve?.alias as object), "@": app } },
  };
};
