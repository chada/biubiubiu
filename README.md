# biubiubiu

**English** · [简体中文](doc/readme/README.zh.md) · [日本語](doc/readme/README.ja.md) · [한국어](doc/readme/README.ko.md) · [Español](doc/readme/README.es.md)

[![CI](https://github.com/chada/biubiubiu/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/chada/biubiubiu/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/chada/biubiubiu)](https://github.com/chada/biubiubiu/releases/latest)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

> *biu~ biu~ biu~* — a lightweight, self-hosted Web Push service on Cloudflare Workers and D1.

**Website:** [biubiubiu.app](https://biubiubiu.app)

Send notifications from any script, cron, CI pipeline, or AI agent with one HTTP request — zero servers or native apps to maintain. Add the PWA to your home screen and allow notifications.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/src/video/hero-en-dark.jpg">
  <img src="site/src/video/hero-en-light.jpg" alt="An AI agent asks for deployment approval and the question appears on a phone.">
</picture>

## Features

- **One-line sending** — `curl https://push.example.com/<deviceKey>/Hello`.
- **Cross-platform** — iOS 16.4+ (Home Screen PWA), Android, and desktop browsers.
- **Per-device keys & targeting** — revocable device keys, master key, broadcast, device groups, or targeted device lists.
- **Message center** — archived messages with Markdown rendering, group filters, unread badges, TTL expiry, and in-place updates via `id`.
- **Developer events** — source/severity/context metadata, repeat grouping, and silence rules ([Developer events](doc/events.md)).
- **Webhooks & ntfy** — `?template=github|alertmanager|grafana|slack|discord|custom` with `{{placeholders}}`, plus ntfy publishing.
- **Scheduled & re-alerts** — `scheduledAt` cron delivery, plus `retry` on critical notifications until acknowledged ([Re-alerts](doc/api.md#re-alerts)).
- **End-to-end encryption** — AES-CBC payloads decrypted locally on-device.
- **AI agents & `ask_human`** — native `POST /mcp`, [agent skill](skills/biubiubiu-notify/SKILL.md), Claude Code hooks, and interactive questions with optional passkey confirmation ([AI agents](doc/agents.md), [Questions](doc/api.md#questions)).
- **Optional user accounts** — invites, email + password sign-in, isolated inboxes, and personal send tokens (Workers Paid; [Deployment](doc/deployment.md#user-accounts-workers-paid)).
- **Reliable delivery** — retries, dead-subscription cleanup, self-healing endpoints, and delivery logs.

## Deploy to Cloudflare

- [Use the web installer](https://biubiubiu.app/deploy/?lang=en) and select **Personal** (default, free plan supported) or **Multi-user** (Workers Paid). Save the generated `MASTER_KEY` before confirming.
- [Fork the repository](https://github.com/chada/biubiubiu/fork) to customize the code or contribute changes. Clone your fork and [deploy to Cloudflare](doc/deployment.md#manually) using Node.js 24.22+.

[Setup and recovery](doc/web-installer.md) · [Contributing](CONTRIBUTING.md)

## Local development (Node.js >= 24.22)

```bash
npm install && npm run setup && npm run db:migrate:local && npm run dev
```

Open `http://localhost:5173`, enable notifications, copy your device key from Settings, and open `/admin`.

## Sending notifications

```bash
curl "https://push.example.com/<deviceKey>/Build%20finished/All%20tests%20passed"
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'
```

## AI agents & Bark compatibility

- Agent skill: `npx skills add chada/biubiubiu --skill biubiubiu-notify` · MCP endpoint: `/mcp` ([AI agents](doc/agents.md)).
- [Bark](https://github.com/Finb/Bark)-compatible URL & `/push` endpoints ([API reference](doc/api.md#bark-compatible-endpoints)).

## Documentation

[Browse the docs](https://biubiubiu.app/docs/) · [Quick start](https://biubiubiu.app/docs/start/) · [Troubleshooting](https://biubiubiu.app/docs/troubleshooting/)

- [API reference](doc/api.md) · [Deployment](doc/deployment.md) · [AI agents](doc/agents.md) · [Developer events](doc/events.md) · [Platform notes](doc/platforms.md) · [Privacy](doc/privacy.md) · [Changelog](CHANGELOG.md)

## Tech stack & License

React 19 · React Router 8 · shadcn/ui · Tailwind CSS 4 · Hono · Cloudflare Workers & D1 · Web Push (`@pushforge/builder`) · [MIT](LICENSE)
