# Changelog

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
