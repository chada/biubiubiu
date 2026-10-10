# PWA Push

Self-hosted push notification service for scripts and alerts — a Bark-compatible
web push server with a built-in message center, device management and scheduled
delivery. Works on iOS (home screen PWA), Android and desktop browsers.

- **Frontend**: React 19 + React Router 7 + shadcn/ui + Tailwind CSS 4
- **Backend**: Hono on Cloudflare Workers
- **Storage**: Cloudflare D1 (devices, messages, push logs, scheduled pushes)
- **Push**: Web Push Protocol with VAPID keys (via `@pushforge/builder`)

## Features

- **Bark-compatible API** — existing Bark tools (bark-cli, action-bark, Siri
  shortcuts, …) work by pointing them at this server.
- **Device keys** — every device gets its own key; a leaked key only affects one
  device. A master key manages everything.
- **Multi-device delivery** — one message can go to all devices, a group, or a
  specific set of devices (something Bark itself does not support).
- **Message center** — every push is archived server-side; browse, filter by
  group, render Markdown, copy, delete, TTL expiry, unread badge.
- **Notification id** — sending the same `id` replaces the previous notification
  and its history entry (great for progress/status updates).
- **Scheduled pushes** — `scheduledAt` queues a message; a cron delivers it.
- **End-to-end encryption** — Bark-compatible AES-CBC `ciphertext`/`iv`; the
  server never sees plaintext and only stores the ciphertext.
- **MCP endpoint** — AI agents can send and query notifications via
  `POST /mcp`.
- **Reliability** — automatic retry, dead-subscription cleanup (410/404),
  `pushsubscriptionchange` self-healing, per-device delivery logs.

## Development

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # vitest (Workers runtime + local D1)
npm run deploy       # build + wrangler deploy
```

Local secrets live in `.dev.vars` (already set up with a dev master key and
test VAPID keys). Production secrets: `MASTER_KEY`, `VAPID_PUBLIC_KEY`,
`VAPID_PRIVATE_KEY` (set with `npx wrangler secret put <NAME>`).

D1 migrations:

```bash
npx wrangler d1 migrations apply pwa-push-db --local    # dev
npx wrangler d1 migrations apply pwa-push-db --remote   # production
```

## Authentication

| Credential | Where it comes from | Used for |
| --- | --- | --- |
| **Master key** | `MASTER_KEY` Worker secret | Sending to all/group/devices, device management, message center, MCP |
| **Device key** | Issued per device at subscribe time (shown on Home / Devices) | Sending to that one device (Bark-style URL path, `/push` single `device_key`) |

Pass the master key as `Authorization: Bearer <MASTER_KEY>` or `X-API-Key`.
Requests are rate limited to 60/minute per credential.

## API

### Bark-compatible endpoints

Swap the domain in any Bark client for `https://push.example.com`:

```bash
# GET: /:deviceKey/:body, /:deviceKey/:title/:body, /:deviceKey/:title/:subtitle/:body
curl "https://push.example.com/<deviceKey>/Title/Body?group=vip&url=https://example.com"

# POST with form or JSON params
curl -X POST "https://push.example.com/<deviceKey>" \
  -H "Content-Type: application/json" \
  -d '{"title":"Title","body":"Body","sound":"minuet"}'

# Bark v2 JSON endpoint (device_keys requires the master key)
curl -X POST "https://push.example.com/push" \
  -H "Content-Type: application/json" \
  -d '{"device_key":"<deviceKey>","title":"Title","body":"Body"}'
```

Supported parameters: `title`, `subtitle`, `body`, `markdown`, `url`, `group`,
`icon`, `image`, `badge`, `level` (active / timeSensitive / passive / critical),
`copy`, `action`, `sound`\*, `call`\*, `volume`\*, `ciphertext`, `iv`,
`isArchive`, `ttl`, `id`, `delete`, `device_key`, `device_keys`.

Responses use the Bark envelope: `{"code":200,"message":"success","timestamp":…,"data":{…}}`.

\* `sound`/`call`/`volume` are accepted for compatibility but ignored — Web Push
cannot control sounds or critical alerts.

### JSON API (master key required)

```bash
# Send to everyone
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <MASTER_KEY>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"/activity"}'

# Group / device targeting, badge, id-replace, TTL, schedule, encryption
-d '{"body":"job done","toGroup":"vip","badge":1,"id":"deploy-status","ttl":3600}'
-d '{"body":"later","scheduledAt":"2026-10-11T09:00:00Z"}'
-d '{"ciphertext":"…","iv":"1234567890123456"}'
```

| Endpoint | Description |
| --- | --- |
| `POST /api/send` | Send (or schedule with `scheduledAt`); returns `{sent, failed, skipped, total}` |
| `POST /api/schedule` | Same payload, `scheduledAt` required |
| `GET /api/scheduled` · `DELETE /api/scheduled/:id` | List / cancel scheduled pushes |
| `GET /api/devices` · `PATCH /api/devices/:id` · `DELETE /api/devices/:id` · `POST /api/devices/:id/rotate-key` | Device management (`name`, `group`, `mutedGroups`, `tags`, `disabled`) |
| `GET /api/messages` (`?group=&limit=&before=`) | Message center list + unread count |
| `GET /api/messages/:id` · `POST /api/messages/:id/read` · `POST /api/messages/read-all` · `DELETE /api/messages/:id` | Message actions |
| `GET /api/logs` | Recent delivery logs (message × device) |
| `GET /api/vapid-key` · `POST /api/subscribe` | Public: VAPID key and device registration |
| `POST /api/admin/import-legacy` | One-time import of pre-D1 KV subscriptions |

### MCP

```bash
curl -X POST https://push.example.com/mcp \
  -H "Authorization: Bearer <MASTER_KEY>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Tools: `send_notification`, `schedule_notification`, `list_scheduled`,
`list_devices`, `list_messages`.

### Encryption

Encrypt a JSON payload (`{"title":…,"body":…}`) with AES-128-CBC using a
16-character key and IV, send the base64 ciphertext + IV, and set the same key
in the app under **Settings → 端到端加密密钥**. The server stores only the
ciphertext; the device decrypts locally.

```bash
key='1234567890123456'; iv='1234567890123456'
json='{"body":"secret"}'
ciphertext=$(echo -n "$json" | openssl enc -aes-128-cbc -K $(printf $key | xxd -ps -c 200) -iv $(printf $iv | xxd -ps -c 200) | base64)
curl --data-urlencode "ciphertext=$ciphertext" --data-urlencode "iv=$iv" https://push.example.com/<deviceKey>
```

## Web Push limits on iOS

iOS Safari web push cannot change notification sounds, cannot show custom
icons/images or action buttons, and cannot set time-sensitive/critical levels.
`level` is mapped to the Web Push `Urgency` header (delivery priority only) and
`icon`/`image` are best-effort (visible on Android). Badge numbers work on
iOS 16.4+ home screen apps.

## iOS requirements

- iOS 16.4+, added to the Home Screen (Share → Add to Home Screen)
- Notification permission granted on the Home page
