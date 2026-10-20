// The release this build was made from, and how to tell whether a newer one is out.
// Both values are compiled in by Vite (see scripts/build-info.mjs).
declare const __BIUBIUBIU_VERSION__: string;
declare const __BIUBIUBIU_COMMIT__: string | null;

export const VERSION = __BIUBIUBIU_VERSION__;
export const COMMIT = __BIUBIUBIU_COMMIT__;

// Forks and Deploy to Cloudflare copies still update from the upstream project.
export const UPSTREAM_REPO = "chada/biubiubiu";
export const RELEASES_URL = `https://github.com/${UPSTREAM_REPO}/releases`;

/** Compares two `x.y.z` versions (an optional leading `v` is ignored); null if either isn't one. */
export function compareVersions(a: string, b: string): number | null {
  const parse = (v: string) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim())?.slice(1).map(Number);
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return Math.sign(x[i] - y[i]);
  return 0;
}

export type LatestRelease = { version: string; url: string };

/** The newest published release upstream, from GitHub's public API (no token, 60 requests/hour per IP). */
export async function fetchLatestRelease(signal?: AbortSignal): Promise<LatestRelease | null> {
  const res = await fetch(`https://api.github.com/repos/${UPSTREAM_REPO}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json" },
    signal,
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { tag_name?: string; html_url?: string };
  if (!body.tag_name || !body.html_url) return null;
  return { version: body.tag_name.replace(/^v/, ""), url: body.html_url };
}
