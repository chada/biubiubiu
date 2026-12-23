# Changelog

## [0.3.4](https://github.com/chada/biubiubiu/compare/v0.3.3...v0.3.4) (2026-12-23)


### Bug Fixes

* **docs:** update SVGO selector dependencies to resolve security alerts ([#81](https://github.com/chada/biubiubiu/issues/81)) ([8596167](https://github.com/chada/biubiubiu/commit/8596167320d6c6a67b8c8d6820126693798819d2))

## [0.3.3](https://github.com/chada/biubiubiu/compare/v0.3.2...v0.3.3) (2026-12-17)


### Bug Fixes

* bind approvals and deferred deliveries to recipient identities ([#77](https://github.com/chada/biubiubiu/issues/77)) ([8ffa5e0](https://github.com/chada/biubiubiu/commit/8ffa5e07d28eeebf13826bfc06a1cb42b68ef213))
* prevent stray zeros in message details and inbox rows ([#75](https://github.com/chada/biubiubiu/issues/75)) ([ae0dfbf](https://github.com/chada/biubiubiu/commit/ae0dfbfd78b2e172a7ec167ae59aee71eae8bc99))

## [0.3.2](https://github.com/chada/biubiubiu/compare/v0.3.1...v0.3.2) (2026-12-14)


### Features

* **deploy:** support multi-user installations and preserve auth mode on updates ([#72](https://github.com/chada/biubiubiu/issues/72)) ([fa82cf7](https://github.com/chada/biubiubiu/commit/fa82cf7bd466fa9213b04869ec42b024740ed67d))

## [0.3.1](https://github.com/chada/biubiubiu/compare/v0.3.0...v0.3.1) (2026-12-14)


### Features

* **deploy:** The web installer now shows copy and deployment progress, offers a direct link to the published instance, and helps you retry a partial deployment in update mode ([#70](https://github.com/chada/biubiubiu/pull/70)). Existing instances do not need an update for these changes.

## [0.3.0](https://github.com/chada/biubiubiu/compare/v0.2.3...v0.3.0) (2026-12-14)


### ⚠ BREAKING CHANGES

* **deploy:** Use the cf CLI and cloudflare.local.json for self-hosting. Replace Wrangler JSONC settings with the Worker name and D1 databaseId, run npm ci and npx cf login, and review doc/deployment.md before deploying. Use Node.js 24.22 or later in the 24.x line. The web installer requires no local CLI.

### Features

* **deploy:** switch self-hosting to Cloudflare Vite 2 and cf ([#68](https://github.com/chada/biubiubiu/issues/68)) ([8420339](https://github.com/chada/biubiubiu/commit/8420339229a7b0e8ecb0c6ec3687b1df4bda5210)), closes [#67](https://github.com/chada/biubiubiu/issues/67)

## [0.2.3](https://github.com/chada/biubiubiu/compare/v0.2.2...v0.2.3) (2026-12-14)


### Bug Fixes

* recover missing push subscriptions for verified devices ([#62](https://github.com/chada/biubiubiu/issues/62)) ([e225cf9](https://github.com/chada/biubiubiu/commit/e225cf90ba545e4aab971327ac14a657946a3993))

## [0.2.2](https://github.com/chada/biubiubiu/compare/v0.2.1...v0.2.2) (2026-12-12)


### Features

* **site:** add a Cloudflare-only web installer and guarded upgrades ([#61](https://github.com/chada/biubiubiu/issues/61)) ([0a3b04d](https://github.com/chada/biubiubiu/commit/0a3b04db86dc6bb76871ddc115294d19f925546c))


### Bug Fixes

* address dependency alerts and prepare for public contributions ([#57](https://github.com/chada/biubiubiu/issues/57)) ([875352a](https://github.com/chada/biubiubiu/commit/875352a576a06db8948739f35f3adf8dae2942ea))
* reconcile rotated Web Push subscriptions on app resume ([#60](https://github.com/chada/biubiubiu/issues/60)) ([aaa9f04](https://github.com/chada/biubiubiu/commit/aaa9f04b2fbd8218780356a2cd5af910654a8931))

## [0.2.1](https://github.com/chada/biubiubiu/compare/v0.2.0...v0.2.1) (2026-12-04)


### Bug Fixes

* repo-wide cleanup of defects, dead code and stale config ([#45](https://github.com/chada/biubiubiu/issues/45)) ([b1ade86](https://github.com/chada/biubiubiu/commit/b1ade86130ef0898d0b66a4b7df80f1b36e03590))


### Performance

* slim codebase and optimize D1 queries, FTS5 search, and hot-path caches ([#52](https://github.com/chada/biubiubiu/issues/52)) ([ea39f69](https://github.com/chada/biubiubiu/commit/ea39f6952a51faed3ec3ed5a911d5e15e163dba6))

## [0.2.0](https://github.com/chada/biubiubiu/compare/v0.1.1...v0.2.0) (2026-11-13)


### ⚠ BREAKING CHANGES

* ownership-changing device claims require expected account, device and claim-version preconditions. Apply migrations 0017 and 0018 with the corresponding Worker/client release. Administratively disabled devices cannot be removed through the owner API; password reset success and automatic sign-in results are separate. Historical unversioned notification receipts are not backfilled into closure delivery tasks.

### Bug Fixes

* state consistency hardening across three batches ([#39](https://github.com/chada/biubiubiu/issues/39)) ([b84a5a7](https://github.com/chada/biubiubiu/commit/b84a5a7bf8f0e08fe6a73fd846258923ebbc66e1))

## [0.1.1](https://github.com/chada/biubiubiu/compare/v0.1.0...v0.1.1) (2026-11-03)


### Features

* add event metadata, repeat grouping and silence rules ([#28](https://github.com/chada/biubiubiu/issues/28)) ([549c676](https://github.com/chada/biubiubiu/commit/549c676829b0e39b7da19e4963d92ee0ac2efb6f))


### Bug Fixes

* **deps:** patch parser dependencies and security tooling ([#30](https://github.com/chada/biubiubiu/issues/30)) ([473f890](https://github.com/chada/biubiubiu/commit/473f8901c37cd61ebf172cac39c02a3a7a95d1ac))
* **release:** keep ordinary 0.x releases on patch increments ([#33](https://github.com/chada/biubiubiu/issues/33)) ([9c11a33](https://github.com/chada/biubiubiu/commit/9c11a33f4cd6e67f0f16925f28662694dfbf1594))

## 0.1.0 (2026-10-20)

The first numbered release. biubiubiu was already running before this; from here on each
release lists what changed, and the dashboard's Settings page tells you when a newer one is out
(see [Versions and updating](https://github.com/chada/biubiubiu/blob/main/doc/deployment.md#versions-and-updating)).

What 0.1.0 includes: Bark-compatible one-line sending, Web Push to iOS 16.4+, Android and
desktop browsers, a server-side message center, groups and per-device keys, scoped API tokens,
scheduled delivery, end-to-end encryption, webhook templates and ntfy-style publishing, MCP and
Claude Code hooks with `ask_human` questions answered from your phone, passkeys, and optional
user accounts (Workers Paid).

### Features

* re-alert critical notifications until acknowledged ([#15](https://github.com/chada/biubiubiu/issues/15)) ([d6a53c3](https://github.com/chada/biubiubiu/commit/d6a53c3fbb88108b64f6096a98cc0632e8e40e83))
* versioned releases with release-please and an update check ([#16](https://github.com/chada/biubiubiu/issues/16)) ([6b70f26](https://github.com/chada/biubiubiu/commit/6b70f264144cca4f9758e1e5e083021c0ea39018))
