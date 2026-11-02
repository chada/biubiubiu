# Dependency security maintenance

Date: 2026-11-02. Baseline: `origin/main` at `3057014`.

This update is separate from the event-inbox feature in PR #28. It updates
dependency manifests and the lockfile, not application behavior, database
schemas, deployment settings or generated UI components. No deployment,
remote migration, PR merge or security-alert dismissal was performed.

## Changes

| Dependency | Before | After | Purpose |
| --- | --- | --- | --- |
| `fast-uri` | 3.1.8 | 3.1.9 | Patched URI parsing; same lockfile patch as PR #25 |
| `body-parser` | 2.3.0 | 2.4.0 | Patched compressed-body handling; same lockfile patch as PR #27 |
| `@cloudflare/vite-plugin` | 1.64.0 | 1.67.0 | Coordinated Cloudflare tooling refresh |
| `@cloudflare/vitest-plugin` | 1.4.3 | 1.4.12 | Compatible patched test tooling and nested Zod |
| `wrangler` | 4.151.0 | 4.156.1 | Matches the plugin pair |
| `miniflare` | 5.20261012.0-beta | 5.20261101.0-beta | Version selected by the Cloudflare packages |
| `undici` | 7.29.1 | 7.30.1 | Patched Cloudflare development dependency |
| `vitest` / `@vitest/mocker` | 4.1.11 | 4.1.12 | Security patch without migrating to Vitest 5 |
| Root `vite` | 8.3.4 | 8.3.5 | Patch update |
| Nested `vite` under `vite-node` | 7.3.5 | 7.3.7 | Fixes the older nested development-server copy |
| `shadcn` | 4.21.5 | 4.23.0 | Moves CLI/registry to a patched Zod 4 resolution |
| `@shadcn/registry` | 0.1.4 | 0.2.1 | Vendor-selected dependency of shadcn |
| `valibot` | 1.4.1 | 1.5.0 | Patch within the existing dependency range |
| `systeminformation` | 5.33.15 | 5.33.19 | Patch within the existing dependency range |
| Root `esbuild` | 0.27.7 | 0.28.2 | Patched version allowed by existing peer ranges |

Only six root dev-dependency declarations change. Direct application
dependency declarations remain unchanged, while `fast-uri` and `body-parser`
are deliberately updated in their transitive dependency chains.

The Cloudflare packages agree on Wrangler and Miniflare versions; the test
plugin accepts Vitest 4.1.12. CI's Node 24 satisfies their engine requirements.
The Miniflare prerelease naming is inherited from the Cloudflare toolchain
and was already present in the baseline.

No `npm audit fix --force`, package downgrade or dependency override is used.
The larger lockfile diff includes normal npm resolution and deduplication
after the CLI refresh.

## Audit results

| Check | Before | After |
| --- | --- | --- |
| Full audit: affected package entries | 33 | 21 |
| Full audit: critical / high / moderate / low | 0 / 18 / 14 / 1 | 0 / 11 / 8 / 2 |
| Full audit: distinct advisory URLs | 27 | 4 |
| `--omit=dev`: affected package entries | 8 | 4 |
| `--omit=dev`: critical / high / moderate / low | 0 / 1 / 7 / 0 | 0 / 0 / 4 / 0 |

These counts describe this branch's installed lockfile on the stated date.
They do not update the default branch's GitHub alerts until changes are
merged and GitHub refreshes its dependency graph.

An affected child dependency can flag several parent packages. The remaining
11 high entries are therefore not 11 independent high-severity flaws: they
are the Zod advisory and the Remotion packages depending on those copies.
Likewise, the increase in low entries reflects parent packages dropping from
a higher severity after their Zod chain was patched, not a newly introduced
advisory.

`--omit=dev` still lists the Drizzle Kit/esbuild chain because Better Auth
declares Drizzle Kit as an optional peer, despite the root project using it
as a development tool. It is not an exact inventory of deployed Worker code.

The application build's source maps were checked against the installation
paths named by the remaining audit findings. No module from those affected
paths was found in that build. This is static build evidence, not a claim
that the application has no vulnerabilities or that developer-tool risks
can be ignored.

## Remaining upstream constraints

| Advisory | Remaining chain | Why not force a resolution |
| --- | --- | --- |
| [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | Remotion Studio and related packages pin Zod 4.5.4 | Fixed in Zod 4.6.6; even Remotion 4.0.539 still pins the affected version. A nested override needs separate Studio/render compatibility testing. This update leaves Remotion unchanged. |
| [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) | shadcn -> ts-morph 26 -> @ts-morph/common -> minimatch 10 | The patch is in minimatch 11.0.1, outside the parent's declared range. Do not force a major override without upstream compatibility evidence. |
| [GHSA-gcqx-w48m-w2h4](https://github.com/advisories/GHSA-gcqx-w48m-w2h4) | shadcn / registry -> deepmerge 4.3.1 | No patched release is listed, and 4.3.1 is still latest. A downgrade to escape the advisory range is not a validated fix. |
| [GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99) | drizzle-kit -> @esbuild-kit/esm-loader -> core-utils -> esbuild 0.18.20 | Latest Drizzle Kit 0.31.11 still pulls this chain. The advisory concerns esbuild's development server; overriding the nested package across its declared range requires compatibility testing. |

Until compatible vendor fixes are available, do not expose development
servers or Remotion Studio to untrusted networks or feed untrusted project
configuration into code-generation/migration tools. Revisit these pins
separately rather than pursuing a misleading zero-alert result.

The previously reported `proxy-addr` critical issue was already fixed on
main at 2.0.8; this update does not claim credit for that fix. The withdrawn
braces advisory discussed in the previous audit is also not silently
dismissed by this work.

## Validation

The runtime-parser patch set and coordinated tooling set were each checked
with type checking, the complete main-branch Worker tests and application
builds before proceeding to the next batch.

Final checks:

- `npm ci` with the generated lockfile.
- `npm run typecheck`.
- `npm test -- --maxWorkers=2`: 321 tests across 19 files passed.
- `npm run build` and `npm run site:build`: application and all five site locales.
- `npm run db:generate`: no schema drift.
- Installed `shadcn info`: reads the current component configuration correctly;
  no UI components were regenerated.
- Independent review of dependency ranges, engine requirements and remaining
  advisories.

The event-inbox PR #28 is also tested with this dependency branch in an
isolated local integration worktree: **356 tests across 26 files passed**,
along with type checking, application/site builds, schema-drift checking and
local migrations through `0016_event_metadata.sql`. Neither source PR is
merged merely to perform this compatibility check.

Reproduce the audit with:

```bash
npm ci
npm audit --json
npm audit --omit=dev --json
npm ls --all
```

The full audit intentionally remains nonzero for the documented upstream
constraints. Do not suppress them globally or reinterpret that exit status
as a failed application test.
