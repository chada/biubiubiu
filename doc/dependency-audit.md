# Dependency audit: 2026-11-01

## Scope

This report supersedes the earlier audit of the local pre-alignment lockfile.
It examines `origin/main` at `3057014` and the event-inbox branch based on it.
The feature branch does not change `package.json` or `package-lock.json`.
No dependency PR was merged and no production deployment was performed.

Commands used:

```bash
npm ci
npm audit --package-lock-only --json
npm audit --package-lock-only --omit=dev --json
npm explain proxy-addr body-parser fast-uri undici
npm explain vitest drizzle-kit
npm run build
```

Audit data changes as advisories are published. These are dated observations,
not a permanent security certification. Counts below are affected package
entries, including parent packages flagged because of their dependencies;
they are not independent exploitable flaws.

## Results

| Snapshot | Critical | High | Moderate | Low | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Old local lockfile (`3e2ddbb`) | 1 | 12 | 19 | 1 | 33 |
| Current `origin/main` lockfile (`3057014`) | 0 | 18 | 14 | 1 | 33 |
| Current lockfile, `--omit=dev` | 0 | 1 | 7 | 0 | 8 |

The current full audit references 27 distinct advisory URLs. The unchanged
total of 33 is a coincidence: several old alerts have been fixed, while the
current tree includes additional development/video tooling and newer alerts.

`--omit=dev` is not a precise inventory of deployed Worker code. For example,
`vitest` and `drizzle-kit` remain in that audit because Better Auth declares
them as optional peers, despite their root declarations being dev dependencies.
Runtime exposure must also be checked against imports and build output.

### Cross-check against GitHub alerts

The repository's Dependabot API currently lists **18 open alerts: 0 critical,
4 high, 10 medium, 4 low**. These are alert records, not npm's affected-package
entries. GitHub's stored alert state and npm's live advisory response also
have different coverage/update timing, so the two totals must not be treated
as interchangeable.

One discrepancy was checked explicitly: [alert #44](https://github.com/chada/biubiubiu/security/dependabot/44)
is still open for development dependency `braces@3.0.3`, but its advisory
[GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) is
**withdrawn**. The advisory states that it is not practically exploitable;
there is no patched version listed. Review and close that stale alert with
the withdrawal evidence rather than choosing a speculative package downgrade.
This audit did not dismiss or otherwise modify any GitHub alerts.

## The former critical alert is fixed

The old tree contained `proxy-addr@2.0.7`, through MCP SDK's Express dependency.
The current lockfile resolves `proxy-addr@2.0.8`, the first patched version for
[GHSA-jqcg-44mw-7w3h](https://github.com/advisories/GHSA-jqcg-44mw-7w3h).

That advisory concerns trusting incorrectly configured IPv4-mapped IPv6 proxy
subnets, potentially accepting a spoofed `X-Forwarded-For` address. The project
uses Hono on Workers and the MCP Web Standard HTTP transport, not an Express
server. Neither `proxy-addr` nor `body-parser` appears in the inspected
application build's source maps. The version fix is confirmed; the old audit
alone was not evidence of an exploitable production critical vulnerability.

## Remaining issues, ranked by practical follow-up

| Dependency | Current finding | Observed use | Recommended next step |
| --- | --- | --- | --- |
| `fast-uri@3.1.8` | Moderate; URI parsing/normalization advisories require 3.1.9 | Included in `build/server/index.js.map`, through MCP SDK -> Ajv -> fast-uri | Review and test [PR #25](https://github.com/chada/biubiubiu/pull/25) first; verify MCP schema/URI behavior |
| `body-parser@2.3.0` | High; compressed-body trailing-byte DoS, fixed in 2.4.0 | MCP SDK -> Express; not present in inspected application build | Review [PR #27](https://github.com/chada/biubiubiu/pull/27); keep the dependency tree patched even though this adapter is not used |
| `undici@7.29.1` | High; multiple network/TLS/cache advisories, fixed in 7.30.1 | Cloudflare development tools; not in inspected application build | Review the coordinated Cloudflare/undici update in [PR #26](https://github.com/chada/biubiubiu/pull/26), rather than overriding one tightly coupled package |
| `vitest` / `@vitest/mocker@4.1.11` | Moderate; mock registration and traversal | Test tooling, not in inspected application build | Review [PR #22](https://github.com/chada/biubiubiu/pull/22), then re-run the Worker tests |
| Nested `vite@7.3.5` | High package rating; development-server/editor advisories | Under `vite-node`; root Vite is already 8.3.4 | Verify the nested resolution after test-tool upgrades. Updating only root Vite is not sufficient evidence of a fix |
| Nested Zod copies | High; oversized constrained-collection memory exhaustion | Zod 4.5.4 under Remotion, 4.6.5 under Cloudflare's test plugin, and 3.25.76 under shadcn/registry | Root Zod is already 4.6.7. Update the affected parents and re-audit each nested copy; do not force all Zod 3 consumers onto Zod 4 |
| `minimatch`, `deepmerge`, `systeminformation`, `valibot` | Moderate/low/high depending on package | UI/code-generation, build and local development dependencies | Review [PR #23](https://github.com/chada/biubiubiu/pull/23) and [PR #20](https://github.com/chada/biubiubiu/pull/20), but confirm actual lockfile resolution rather than assuming all alerts disappear |
| Old nested `esbuild` under Drizzle tooling | Moderate development-server issue | Migration tooling, not in inspected application build | Seek an upstream-compatible update; do not downgrade Drizzle Kit solely to satisfy audit output |

The `fast-uri` build finding establishes inclusion, not a demonstrated exploit.
Whether untrusted input reaches an affected URI operation needs a narrower
MCP/Ajv analysis. Upgrading the patch-level dependency is still the preferred
first follow-up.

The build inventory found no `undici`, `@vitest/mocker`, `drizzle-kit`,
`esbuild`, shadcn or Remotion modules in the application build source maps.
This does not make development-machine exposure irrelevant, and it does not
cover a different deployment or future import changes.

## Do not use a blind force fix

In this audit, npm proposes `drizzle-kit@0.18.1` and Remotion packages at
`4.0.277` as some force-fix routes. Those are downgrades from the versions in
use, not a safe upgrade plan. They could change migration or video tooling
without solving the intended runtime problem.

Keep security remediation separate from event-inbox functionality. For each
dependency update:

1. Inspect all nested resolutions and peer requirements.
2. Run type checking, the complete Worker tests, application and marketing-site
   builds; run video-specific checks when changing Remotion.
3. Re-run full and omit-dev audits and inspect the production bundle.
4. Record remaining alerts with explicit exposure reasoning; do not equate
   an audit count with proven production reachability.

The existing Dependabot PRs overlap on Cloudflare/Remotion tooling. They should
be refreshed against the latest main after each merge, not combined blindly.
