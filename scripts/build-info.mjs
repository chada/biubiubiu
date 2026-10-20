// The version and commit compiled into the app and Worker, exposed as globals through Vite's
// `define`. The version is package.json's, which release-please bumps on each release.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

function commit() {
  // GitHub Actions, then Cloudflare Workers Builds, then a local checkout.
  const sha = process.env.GITHUB_SHA || process.env.WORKERS_CI_COMMIT_SHA;
  if (sha) return sha.slice(0, 7);
  try {
    return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch {
    return null;
  }
}

export function buildDefines() {
  return {
    __BIUBIUBIU_VERSION__: JSON.stringify(version),
    __BIUBIUBIU_COMMIT__: JSON.stringify(commit()),
  };
}
