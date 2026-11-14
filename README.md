# biubiubiu

**English** · [简体中文](doc/readme/README.zh.md) · [日本語](doc/readme/README.ja.md) · [한국어](doc/readme/README.ko.md) · [Español](doc/readme/README.es.md)

> *biu~ biu~ biu~* — a lightweight, self-hosted Web Push service running on Cloudflare.

**Website:** [biubiubiu.app](https://biubiubiu.app)

Send notifications from any script, cron job, CI pipeline, or AI agent with
a single HTTP request — and watch them zip straight to your phone, tablet, or desktop.
biubiubiu runs entirely on Cloudflare Workers and D1: zero servers to maintain,
zero native apps to install. Just add the PWA to your home screen and allow
notifications.

## Features

- **One-line sending** — `curl https://push.example.com/<deviceKey>/Hello` is all it takes.
- **Every platform** — iOS 16.4+ (home-screen web app), Android, and modern desktop browsers.
- **Per-device keys** — each device gets its own revocable key, with a master key to manage them all.
- **Flexible targeting** — broadcast to all devices, filter by group, or target specific devices.
- **Message center** — every push is archived server-side with Markdown rendering,
  group filters, unread badges, and TTL expiry.
- **In-place updates** — reuse an `id` to update existing notifications
  (ideal for build progress and status tracking).
- **Developer events** — attach source, severity and structured context, group repeated
  events without losing occurrences, and silence noisy events while keeping them in
  the inbox (see [Developer events](doc/events.md)).
- **Webhook templates** — point GitHub, Grafana or Alertmanager webhooks straight at your
  server with `?template=github`, accept anything that can post to Slack or Discord, or map
  any JSON with `{{placeholders}}`. Tools with built-in ntfy support can publish here too.
- **Scheduled delivery** — queue messages with `scheduledAt` and let the per-minute cron deliver them.
- **Re-alerts** — add `retry` to a critical notification and it is pushed again every few
  minutes until someone opens it (see [Re-alerts](doc/api.md#re-alerts)).
- **End-to-end encryption** — AES-CBC payloads decrypted locally on-device;
  the server only ever sees ciphertext.
- **Built for AI agents** — native Model Context Protocol support via `POST /mcp`, an
  [agent skill](skills/biubiubiu-notify/SKILL.md) and Claude Code hooks, so agents ping you when
  they finish or need you, and you can allow, deny or answer Claude Code's prompts from your
  phone (see [AI agents](doc/agents.md)).
- **Ask the human** — an agent's `ask_human` call pushes a question with answer buttons (or a
  box for a typed reply) and gets your answer immediately, without returning to the terminal.
  Reply from notification buttons where supported, or open the message in the app (including
  on iOS). Risky answers can require a passkey, so they count only
  after Face ID or Touch ID (see [Questions](doc/api.md#questions)).
- **Optional user accounts** — share one server with family or a team: invites, email + password
  sign-in, each person's own devices and inbox, and personal send tokens (Workers Paid; see
  [Deployment](doc/deployment.md#user-accounts-workers-paid)).
- **Reliable delivery** — automatic retries, dead-subscription cleanup,
  subscription self-healing, and per-device delivery logs.

## Deploy in one click

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chada/biubiubiu)

The button copies this repository to your GitHub or GitLab account, creates the D1
database, runs migrations and deploys the Worker. You only fill in `MASTER_KEY`, the
admin password (e.g. `openssl rand -base64 32`); VAPID keys are generated on first use.
Then open your Worker's URL, enable notifications and sign in to `/admin`.
See [Deployment](doc/deployment.md) for custom domains and manual setup.

## Quick start

You need Node.js 22.22 or newer.

```bash
npm install
npm run setup                    # writes .dev.vars with a master key and VAPID keys
npm run db:migrate:local
npm run dev                      # http://localhost:5173
```

Open the app, enable notifications, and copy this device's key from Settings (or the empty inbox). The
admin dashboard lives at `/admin`.
Ready to go live? See [Deployment](doc/deployment.md).

## Sending notifications

```bash
# Quick GET: /:deviceKey/:body or /:deviceKey/:title/:body
curl "https://push.example.com/<deviceKey>/Build%20finished/All%20tests%20passed"

# JSON, to every device (an API token with the send scope)
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'
```

Replace `push.example.com` with your own domain. Every endpoint and parameter is
covered in the [API reference](doc/api.md).

## AI agents

Give a coding agent the notify skill, so it pings you when it finishes, fails or
needs you:

```bash
npx skills add chada/biubiubiu --skill biubiubiu-notify
```

Pair it with the MCP server at `/mcp` for the `send_notification` and `ask_human`
tools, plus tools to schedule notifications and to list and search messages and
devices. [AI agents](doc/agents.md) covers credentials, MCP setup and Claude Code hooks.

## Bark API compatibility

biubiubiu follows the URL and JSON API style of [Bark](https://github.com/Finb/Bark),
so existing Bark clients, shortcuts and scripts work after swapping in your
server's address and a biubiubiu device key. See
[Bark-compatible endpoints](doc/api.md#bark-compatible-endpoints) for the
supported parameters and Web Push limitations.

## Documentation

- [API reference](doc/api.md) — authentication, endpoints, MCP, encryption
- [Deployment](doc/deployment.md) — local development, secrets, D1, custom domain, updating
- [Changelog](CHANGELOG.md) — what each release changed ([releases](https://github.com/chada/biubiubiu/releases))
- [AI agents](doc/agents.md) — MCP setup, the notify skill, Claude Code hooks
- [Developer events](doc/events.md) — metadata, repeat grouping, silences and MCP search
- [Platform notes](doc/platforms.md) — iOS setup and Web Push limitations

## Tech stack

React 19 · React Router 8 · shadcn/ui · Tailwind CSS 4 · Hono · Cloudflare
Workers · Cloudflare D1 · Web Push with VAPID (`@pushforge/builder`)

## Acknowledgements

biubiubiu is inspired by [Finb/Bark](https://github.com/Finb/Bark), and is a
tribute to it. Thank you to [@Finb](https://github.com/Finb) and the Bark
contributors for such a simple, delightful idea.

## License

[MIT](LICENSE)
