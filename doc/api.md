# API reference

[← Back to README](../README.md)

All examples use `https://push.example.com`; replace it with your own domain.

- [Authentication](#authentication)
- [Rate limits](#rate-limits)
- [CORS](#cors)
- [Bark-compatible endpoints](#bark-compatible-endpoints)
- [Webhook templates](#webhook-templates)
- [ntfy-style publishing](#ntfy-style-publishing)
- [JSON API](#json-api)
- [User accounts](#user-accounts)
- [MCP](#mcp)
- [End-to-end encryption](#end-to-end-encryption)

## Authentication

| Credential | Where it comes from | Used for |
| --- | --- | --- |
| **API token** | Created in the admin dashboard (**API tokens**) or with `POST /api/admin/tokens` | Scripts, CI and MCP clients, limited to the token's scopes |
| **Master key** | `MASTER_KEY` Worker secret | Bootstrap: signing in to the admin dashboard and creating the first tokens. Accepted everywhere a token is, with full `admin` rights |
| **Admin session** | `bb_admin` cookie set by `POST /api/admin/session` | The admin dashboard (browser only) |
| **Device key** | Issued per device at subscribe time (shown in the app's Settings and in the admin dashboard) | Sending to that one device (URL path, `/push` with a single `device_key`) |
| **Device secret** | Issued once to the subscribing browser, stored only as a hash | Re-binding that device to a new push endpoint (`POST /api/subscribe`); the device's own inbox (`/api/me/*`, `Authorization: Device <secret>`) |
| **Account session** | Accounts mode only: `bb.session_token` cookie from signing in | The app (90 days) or the dashboard (12 hours). See [User accounts](#user-accounts) |
| **Personal token** | Accounts mode only: created by a member under Settings → Send tokens | `send` only, and only to that member's own devices |

The device key is send-only: it cannot be used to re-register or take over a device.

Pass an API token (or the master key) as `Authorization: Bearer <token>` or
`X-API-Key: <token>`. Give scripts and integrations a token with only the scopes
they need, and keep `MASTER_KEY` for bootstrap: anyone holding it controls everything.

### API tokens and scopes

A token looks like `bb_` followed by 43 base64url characters. The server stores
only its SHA-256 hash, so the plain token is shown once, when it is created.
`last_used_at` is updated at most once a minute per token.

| Scope | Allows |
| --- | --- |
| `send` | `POST /api/send`, `POST /api/schedule`, Bark `POST /push` with `device_keys`, MCP `send_notification` / `schedule_notification` |
| `read` | `GET` on messages, devices, logs, scheduled pushes and stats; MCP `list_devices`, `list_messages`, `list_scheduled`, `search_messages`, `get_message`, `get_message_group` |
| `admin` | Everything: the two scopes above, device changes and deletes, message changes, canceling scheduled pushes, approving devices at subscribe time, and token management |

A credential without the needed scope gets `403`; a missing or invalid one gets `401`.

```bash
# Create a send-only token (the response is the only time you see it)
curl -X POST https://push.example.com/api/admin/tokens \
  -H "Authorization: Bearer <MASTER_KEY>" -H "Content-Type: application/json" \
  -d '{"name":"ci","scopes":["send"]}'
# → {"success":true,"token":"bb_…","apiToken":{"id":"…","name":"ci","scopes":["send"],…}}
```

| Endpoint (scope `admin`) | Description |
| --- | --- |
| `GET /api/admin/tokens` | List tokens: `id`, `name`, `scopes`, `createdAt`, `lastUsedAt`, `revokedAt` (never the token or its hash) |
| `POST /api/admin/tokens` | `{"name": "…", "scopes": ["send", "read", "admin"]}`; returns the plain `token` once |
| `DELETE /api/admin/tokens/:id` | Revoke a token; it stops working immediately |

### Admin session

The admin dashboard does not keep the master key in the browser. It exchanges
the key for an `HttpOnly; Secure; SameSite=Strict` cookie that lasts 12 hours.

| Endpoint | Description |
| --- | --- |
| `POST /api/admin/session` | `{"masterKey": "…"}`; sets the `bb_admin` cookie |
| `GET /api/admin/session` | `{"authenticated": true \| false}` |
| `DELETE /api/admin/session` | Sign out (clears the cookie) |

- The cookie is stateless: an expiry time plus an HMAC keyed by a value derived
  from `MASTER_KEY`. Rotating `MASTER_KEY` signs out every browser.
- It grants `admin` on `/api/*`, but never on the device API (`/api/me/*`),
  Bark routes or MCP.
- For cookie-authenticated `POST`/`PATCH`/`DELETE` requests, the `Origin`
  header must match the server's origin (or, without `Origin`,
  `Sec-Fetch-Site` must be `same-origin`); otherwise the request gets `403`.
  Bearer requests are not affected.

## Rate limits

Both limits use the Workers Rate Limiting binding (see [Deployment](deployment.md#rate-limiting)).

- **Sending:** 60 requests per minute (`RATE_LIMIT_PER_MINUTE`) per credential
  (token, master key or admin session) on `/api/send`, `/api/schedule`, Bark
  `/push` with `device_keys` and the MCP send tools, and per device key on the
  Bark device routes. Over the limit: `429`. [Re-alerts](#re-alerts) count
  against the limit of the credential or device key that sent the message.
- **Failed authentication:** 10 per minute per client IP. A bad master key,
  token, session cookie or device secret, a Bark request for an unknown device
  key, and a subscribe that carries an invalid credential all count; successful
  and credential-less requests do not. Over the limit: `429`.

Cloudflare applies these limits per location and they are eventually
consistent, so treat them as abuse protection, not exact quotas.

## CORS

Only the endpoints meant for third-party callers send CORS headers:
`POST /api/send`, `POST /api/schedule`, `GET /api/vapid-key` and `GET /api/version` (with preflight).
They allow any origin (`*`, no credentials) unless `CORS_ORIGINS` is set to a
comma-separated allow-list. Admin, device, session and token endpoints send no
CORS headers, so other origins cannot call them from a browser. Bark routes
send none either.

## Bark-compatible endpoints

These endpoints follow the API style of [Bark](https://github.com/Finb/Bark), so
existing Bark clients only need your server's address and a device key.

```bash
# GET: /:deviceKey/:body, /:deviceKey/:title/:body, /:deviceKey/:title/:subtitle/:body
curl "https://push.example.com/<deviceKey>/Title/Body?group=vip&url=https://example.com"

# POST with form or JSON params
curl -X POST "https://push.example.com/<deviceKey>" \
  -H "Content-Type: application/json" \
  -d '{"title":"Title","body":"Body"}'

# JSON endpoint (device_keys requires a token with the send scope)
curl -X POST "https://push.example.com/push" \
  -H "Content-Type: application/json" \
  -d '{"device_key":"<deviceKey>","title":"Title","body":"Body"}'
```

Supported parameters: `title`, `subtitle`, `body`, `markdown`, `url`, `group`,
`icon`, `image`, `badge`, `level` (active / timeSensitive / passive / critical),
`copy`, `action`, `sound`\*, `call`\*, `volume`\*, `ciphertext`, `iv`,
`isArchive`, `ttl`, `id`, `delete`, `retry`, `expire` ([re-alerts](#re-alerts)),
`device_key`, `device_keys`.

Responses use the envelope `{"code":200,"message":"success","timestamp":…,"data":{…}}`.
`isArchive` accepts `1`/`true` and `0`/`false`, like the JSON API; it defaults to archiving.
As in Bark, a push with no `title`, `subtitle` or `body` is not rejected: it is
sent with the body `Empty Message`.

\* `sound`/`call`/`volume` are accepted for compatibility but ignored — Web Push
cannot control sounds or critical alerts. See [Platform notes](platforms.md) for
other Web Push limitations.

## Webhook templates

Point a service's webhook straight at biubiubiu and a template turns its JSON into a
readable notification, with no script in between. Add `?template=<name>` to either
send route:

```bash
# Device key in the URL, for services that can't set headers (GitHub)
https://push.example.com/<deviceKey>?template=github

# API token with the send scope; pick the target in the query (toGroup, userId, or deviceKeys=a,b)
curl -X POST "https://push.example.com/api/send?template=alertmanager&toGroup=oncall" \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" -d @alert.json
```

| Template | Maps | Notes |
| --- | --- | --- |
| `github` | `push`, `create`, `delete`, `pull_request`, `issues`, `issue_comment`, `release`, `workflow_run`, `workflow_job`, `star`, `ping`; other events become a one-line summary | Reads `X-GitHub-Event`. Either content type works (`application/json`, or GitHub's default form body). Each PR, issue, release, run or job updates one notification in place. Opened, closed, merged, reopened, review requested, new comments, published releases and finished runs alert normally. Failed runs and jobs are `timeSensitive`. Everything else, such as labels, assignments, edits, pushes to a PR, runs in progress and passing jobs, arrives `passive`: kept in the inbox without a buzz. Group `github` |
| `alertmanager` | Prometheus Alertmanager's webhook | `[FIRING:2] HighLatency` with one line per alert (its `summary`). Firing is `timeSensitive`, and the resolved notification replaces the firing one. Group `alerts` |
| `grafana` | Grafana alerting's webhook contact point | Same as `alertmanager`, but uses Grafana's title and links to the panel or dashboard |
| `slack` | Slack incoming-webhook bodies: `text`, `attachments` (title, text, fields, color) and Block Kit `blocks` (header, section, context, rich text, image) | For any tool that can post to Slack: paste your URL where it asks for a Slack webhook URL. The first header or attachment title becomes the title. Slack mrkdwn becomes Markdown. With blocks, `text` is only used as the fallback. A red or `danger` color is `timeSensitive`. Group `slack` |
| `discord` | Discord webhook bodies: `content` and `embeds` (title, description, fields, image), as JSON or as a multipart body's `payload_json` | For any tool that can post to Discord. The first embed title becomes the title. A red embed color is `timeSensitive`. Group `discord` |
| `custom` | Any JSON object | Build the message yourself with placeholders (below). With no `title` or `body` set, the body is the JSON itself. Group `webhook` |

Message parameters in the query string (the ones listed for the Bark endpoints, such as
`title`, `body`, `group`, `level`, `url`, `id`) override what the template produces. In their
values, `{{dot.path}}` is filled in from the webhook body, with arrays indexed by number:

```text
/<deviceKey>?template=custom&title={{job.name}}&body=Exit%20code%20{{job.result.code}}
/api/send?template=alertmanager&level=critical&body={{commonAnnotations.description}}
```

For example, a Cloudflare Notifications webhook destination needs only this URL:
`https://push.example.com/<deviceKey>?template=custom&title={{name}}&body={{text}}`.

The webhook body's own fields never become message parameters. For example, GitHub's
`action` is not read as the notification's `action`. Template sends need `POST`, count
against the same rate limit, and return the same responses as the route they use.
Services that already speak Bark, such as Uptime Kuma, need no template: use the
[Bark-compatible endpoints](#bark-compatible-endpoints). A few tools only accept a Slack or
Discord URL on that service's own domain (`hooks.slack.com`, `discord.com`); for those,
use `custom` or the tool's generic webhook option instead.

## ntfy-style publishing

Tools with built-in [ntfy](https://ntfy.sh) support can publish here too. Examples include
Sonarr, Radarr and the other *arr apps, Watchtower, Uptime Kuma, changedetection.io,
Apprise and Home Assistant. Set the server to your biubiubiu URL and the **topic to a
device key**. Only publishing is supported.

```bash
# The message as a plain-text body, with ntfy's headers (or the same names as query params)
curl -H "Title: Backup" -H "Priority: high" -H "Tags: warning" \
  -d "nightly backup failed on nas-1" https://push.example.com/<deviceKey>

# ntfy's JSON form, posted to the server root
curl -X POST https://push.example.com/ -H "Content-Type: application/json" \
  -d '{"topic":"<deviceKey>","title":"Backup","message":"failed","priority":4,"tags":["warning"]}'
```

| ntfy | biubiubiu |
| --- | --- |
| body, `Message` / `message` | `body`. An empty publish is sent as "triggered", as in ntfy |
| `Title` / `X-Title` / `title` | `title`. RFC 2047 encoded headers (`=?UTF-8?B?…?=`) are decoded |
| `Priority` 1–5 or `min`…`urgent` | 1–2 → `passive`, 3 → `active`, 4 → `timeSensitive`, 5 → `critical` |
| `Tags` | Tags that name an emoji (`warning`, `rotating_light`, `tada`…) prefix the title. Others are dropped |
| `Click`, or the first `view` action | `url` |
| `Icon`, `Attach` | `icon`, `image` (an attachment URL is shown as the notification image) |
| `Markdown: yes`, or `Content-Type: text/markdown` | Markdown body |

A `POST /<deviceKey>` counts as an ntfy publish when it has ntfy's headers or query params
(`message`, `priority`, `tags`, `click`, `attach`) or a plain-text body. A urlencoded body
(`curl -d`) also counts, unless it carries Bark's `title`, `body` or similar fields, so Bark
form and JSON sends work as before. Bark query params such as `group`, `level`, `id`,
`ttl`, `retry` and `expire` still apply, so `Priority: 5` plus `?retry=120` re-alerts until
acknowledged (see [Re-alerts](#re-alerts)). Other ntfy features (`Delay`, `Email`, `Actions` buttons, file uploads,
subscribing) are not supported.

## JSON API

Every endpoint below needs an API token (or the admin session) with the listed scope.

```bash
# Send to every device
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'

# Device group / device targeting, badge, id-replace, TTL, schedule, encryption
-d '{"body":"job done","toGroup":"vip","badge":1,"id":"deploy-status","ttl":3600}'
-d '{"body":"later","scheduledAt":"2026-10-11T09:00:00Z"}'
-d '{"ciphertext":"…","iv":"1234567890123456"}'

# Critical: push again every 2 minutes until someone opens it (at most 1 hour)
-d '{"title":"Prod down","body":"api p99 > 5s","level":"critical","retry":120,"expire":3600}'

# Ask a question with answer buttons, then long-poll for the answer
-d '{"title":"Deploy?","body":"v2.3.1 passed staging","choices":["Ship it","Hold"],"answerWithin":1800}'
curl "https://push.example.com/api/questions/<messageId>?wait=60" -H "Authorization: Bearer <TOKEN>"
```

| Endpoint | Scope | Description |
| --- | --- | --- |
| `POST /api/send` | `send` | Send (or schedule with `scheduledAt`); returns `{sent, failed, skipped, total}` |
| `POST /api/schedule` | `send` | Same payload, `scheduledAt` required |
| `GET /api/questions/:id` (`?wait=`) | `send` | A question's `choices`, its first `answer`, `answeredAt` and `answeredBy` (device name), `deadlineAt` and `expired`; `wait` (up to 60 s) holds the request until it is answered or expires. Only the token (or account) that asked, or an `admin` token, can read it; anyone else gets 404 |
| `GET /api/scheduled` (`?status=&limit=&cursor=`) · `DELETE /api/scheduled/:id` | `read` · `admin` | List scheduled pushes, latest `scheduledAt` first, with `nextCursor` for the next page / cancel one |
| `GET /api/devices` | `read` | List devices, each with `groups` (and `group`, the first of them) and `approval: active \| pending \| disabled`; the legacy `pending` and `disabled` fields remain |
| `PATCH /api/devices/:id` · `DELETE /api/devices/:id` · `POST /api/devices/:id/rotate-key` | `admin` | Device management (`name`, `groups`, `mutedGroups`, `disabled`) |
| `POST /api/devices/bulk` | `admin` | One change to up to 500 devices: `{ids, action}` with `action` one of `approve`, `disable`, `delete`, `addToGroup` (plus `group`) or `setOwner` (plus `ownerId`, accounts mode); returns `{changed, missing}` |
| `GET /api/groups` · `POST /api/groups` · `PATCH /api/groups/:id` · `DELETE /api/groups/:id` | `admin` | Device groups: list with `deviceCount`, create, rename, delete |
| `GET /api/messages` (`?group=&q=&since=&until=&limit=&cursor=`) · `GET /api/messages/:id` | `read` | Message center list + unread count and message detail; also supports event filters and repeat grouping (see [Events](events.md)) |
| `POST /api/messages/:id/read` · `POST /api/messages/read-all` · `DELETE /api/messages/:id` | `admin` | Message actions |
| `GET /api/silences` · `POST /api/silences` · `DELETE /api/silences/:id` | `admin` | Instance-wide event silence rules (see [Events](events.md#silence-noisy-events)) |
| `GET /api/logs` (`?status=&device=&since=&until=&limit=&cursor=`) | `read` | Delivery logs (message × device), newest first, with `nextCursor` for the next page |
| `GET /api/admin/stats` | `read` | Device totals, delivery counts for the last 24 hours, and retained `questionClosures` state/reason aggregates (no payloads or recipient identifiers) |
| `GET /api/vapid-key` · `POST /api/subscribe` | public | VAPID key and device registration |
| `GET /api/version` | public | The release this server runs: `{"version":"0.1.0","commit":"b7f3df1"}` |

A send needs a `title`, `subtitle`, `body` (or Markdown `markdown`) or
`ciphertext`; without one, `/api/send` and `/api/schedule` return `400`
(`title or body is required`). A delete (`{"delete":true,"id":"…"}`) needs only
the `id`.

`POST /api/send` and `POST /api/schedule` also accept optional `source`,
`severity`, `fingerprint` and structured `data`. Business `severity` is separate
from notification `level`. See [Developer events](events.md) for limits,
redaction, repeat grouping, silence rules and encrypted-message behavior.

### Device API

A subscribed device reads its own inbox with `Authorization: Device <deviceSecret>`.
Tokens, the master key and the admin session cookie are not accepted here, and the
device secret is not an admin credential. The account claim endpoint also uses
it, together with an account session and the confirmed identity preconditions.

A device's `lastSeenAt` is the last time the device itself contacted the server:
subscribing, or any request with its device secret (written at most once an hour). An
accepted push does not count, because push services accept pushes for apps that were
removed long ago. The hourly cleanup deletes devices not seen for `DEVICE_INACTIVE_DAYS`
(default 30, `0` turns it off).

| Endpoint | Description |
| --- | --- |
| `GET /api/me` · `PATCH /api/me` | This device (`id`, `name`, `deviceKey`, `groups`, `group`, `mutedGroups`, `approval`, `pending`, `claimVersion`, …); a device may change only `name` and `mutedGroups` |
| `POST /api/me/seen` | Heartbeat (`204`). The service worker calls it at most hourly when a push arrives, so a device that only receives pushes still counts as seen |
| `GET /api/me/messages` (`?group=&limit=&cursor=&open=&facets=`) | Sent or explicitly event-silenced messages for this device (not hidden, unexpired), with per-device `unread` and `nextCursor`. Event filters/grouping are described in [Events](events.md); `open=1` still lists only questions waiting for an answer; `facets=0` skips the `groups`/`unread` queries and returns `groups: []`, `unread: 0` |
| `GET /api/me/summary` | `{ success, unread, groups }` for this device's visible inbox without fetching a page (`0` / `[]` while the device is not active) |
| `GET /api/me/messages/:id` · `POST /api/me/messages/:id/read` · `POST /api/me/messages/:id/unread` · `POST /api/me/messages/read-all` | Detail and per-device read state |
| `DELETE /api/me/messages/:id` | Hide the message on this device only; the archive keeps it |
| `POST /api/me/messages/:id/answer` | Answer a question with `{"choice": "…"}`; the first answer from any device wins, a later one gets `409`, one after the deadline `410` |

Pending (not yet approved) and administratively disabled devices get empty inboxes.
Use `approval` to distinguish them. The legacy self/owner API `pending` boolean
is true for both; on the admin device API, `pending` means awaiting approval and
`disabled` is true for either non-active state.

### Questions

Add `choices` (2 to 4 short labels, as a JSON array or a comma-separated string) to
any send and the message becomes a question. It is always archived; the response's
`messageId` is the question id. Android and desktop browsers show the choices as
notification buttons (Chrome shows the first two); everywhere else, including iOS,
tapping the notification opens the message with all the buttons. The first answer
from any device is recorded; read it with `GET /api/questions/:id`, or let an agent
use the `ask_human` MCP tool.

Add `"allowText": true` to also take a typed reply (up to 1000 characters); `choices`
then become optional, so a question can be text-only. The notification gets a
**Reply…** button that opens the message with a text box (on iOS, tap the
notification). A device answers with `{"text": "…"}` instead of `{"choice": "…"}`,
and `answer` holds the text.

#### High-risk answers (passkeys)

Add `requirePasskey` to make some answers count only after the person confirms them
with a passkey (Face ID, Touch ID, Windows Hello or a security key):

```json
{"title":"Drop 3 tables?","body":"prod-db","choices":["Cancel","Drop them"],"requirePasskey":["Drop them"]}
```

- A list names the choices that need a passkey; the others stay one tap. `true`
  means every answer needs one. A typed reply always needs one on such a question.
- Protected choices are not notification buttons: a **Review…** button opens the
  message, where the app asks for the passkey.
- Answering is two requests: `POST /api/me/messages/:id/answer/challenge` with the
  same `{choice}` or `{text}` returns WebAuthn options for exactly that answer
  (valid 5 minutes, single use), then `POST /api/me/messages/:id/answer` with the
  answer plus `assertion`. Without a valid assertion the answer gets 403
  `passkey_required`.
- The passkey must belong to the answering device's owner: the operator in master
  mode, the device's user in accounts mode. Passkeys are added in the dashboard under
  **Settings → Passkeys** (master mode) or in the app under **Settings → Passkeys**
  (accounts mode). Adding one needs a sign-in from the last 10 minutes.
- A send that reaches nobody with a passkey is refused with 409 `passkey_not_enrolled`.
- `GET /api/questions/:id` reports `verified: true` for an answer confirmed this way.

A question stays answerable for `answerWithin` seconds after delivery (default 24 hours,
1 minute to 7 days); at the exact deadline it is `expired` and answers are rejected.
An answer or expiration closes the question in D1 and atomically records durable
closure-update tasks. Logical closure (`closed_at`) is **not** a receipt from other
devices. The answer response and long-poll wake-up do not wait for Web Push delivery.

The answering device is excluded. Other eligible recipients get a passive
`question-closed` replacement (no answer buttons), using the stable browser tag
`q-<messageId>` and a 120-character typed-answer preview. On a device where the
notification was already dismissed, this can show a silent outcome notification.
No closure attempt adds a delivery-log `sent` row, inbox entry or unread count.
Recipients that hid the message, changed ownership/secret/approval, or whose
message was deleted, replaced or TTL-expired are skipped. Subscription-only
rotation requires a successful `sent` **or `realert`** receipt on the current
subscription, plus an original, still-visible `sent` inbox receipt under the same
identity. A re-alert is transport evidence, never a new inbox entry or permission
to restore a hidden/deleted/old-identity inbox. Device snapshots
are checked both after claiming work and immediately before the network request;
an already in-flight push cannot be recalled.

The immediate post-answer attempt and every-minute cron share the same durable
lease. Temporary network/5xx/429 failures retry with bounded backoff; permanent
HTTP failures, invalidated recipients and exhausted budgets have separate terminal
states. Each recipient has its own result, so another recipient's failure does not
resend to those already marked delivered. `delivered` means **the push service
accepted the request**, not that a browser displayed or read it. A crash after
acceptance but before recording it may replay the update: bounded at-least-once
attempts, not external exactly-once. The stable tag/topic replaces duplicates; it
does not prove that only one request was sent.

### Closure diagnostics

`GET /api/admin/stats` retains its `read`/`admin` authorization. Its additional
`questionClosures` object contains:

- `states`: counts for `pending`, `leased`, `retry`, `delivered`,
  `permanent_failed`, `canceled`.
- `reasons`: counts for `accepted`, `transport`, `provider_5xx`, `rate_limited`,
  `provider_4xx`, `subscription_gone`, `configuration`, `ineligible`,
  `no_recipients`, `attempts_exhausted`, `age_exhausted`, `retry_after_expiry`.
- `due`, `oldestDueAgeSeconds`: ready work (including expired leases) and its age
  since logical closure. Future retries and live leases are not yet due.
- `maxAttempts: 8`, `maxAgeSeconds: 86400`, `leaseSeconds: 120`,
  `retentionSeconds: 604800`.

Counts describe **retained rows**, not lifetime totals or the last 24 hours.
Reasons are the last recorded outcome, not an attempt history. A closure with no
eligible recipients has one canceled `no_recipients` sentinel; this can remain as
historical evidence if a late original delivery subsequently creates a real task.
There is no public task/payload enumeration or automatic terminal-task replay API.
See [deployment and recovery](deployment.md#question-closure-recovery) for budgets,
schema prerequisites, safe recovery and the no-historical-backfill policy.

### Re-alerts

Web Push can't play an alarm or break through Focus / Do Not Disturb, so a critical
notification can still go unnoticed. Add `retry` to a `level: "critical"` send and it is
pushed again until someone acknowledges it:

```json
{"title":"Prod down","body":"api p99 > 5s","level":"critical","retry":120,"expire":3600}
```

- `retry`: seconds between re-alerts, at least 60 (the cron runs every minute).
- `expire`: seconds after delivery when re-alerting stops; default 3600, at most 10800
  (3 hours), never less than `retry`, and never past the message's `ttl`.
- **Acknowledged** means the message was opened or tapped on any device it reached
  (tapping counts even when it opens the `url`), answered if it is a question, or marked
  read in the message center (`POST /api/me/messages/:id/read`, `/api/messages/:id/read`,
  or either `read-all`). Removing it from a recipient's inbox also acknowledges it;
  the archive remains, but re-alerts stop for every device. Deleting or replacing the
  message (same `id`) stops them too, and so does a question passing its `answerWithin`
  deadline unanswered.
- Each re-alert is the same message with the same `id`, so it replaces the notification
  (re-notifying) instead of adding another; without an `id`, the message id is used. It
  goes to the original target's devices and is logged as `realert` (or `sent` for a device
  that didn't have the message yet, which then gets it in its inbox). Muted groups stay
  muted.
- A re-alert counts against the sender's [send limit](#rate-limits); one that would go
  over it is skipped and the next one tries again.
- A scheduled send starts its re-alert clock when it is delivered. Encrypted messages are
  re-sent as they are.
- `retry` and `expire` are ignored on other levels. A re-alerting message is always
  archived, since acknowledging it needs a message.

### Delivery behaviour

- **Long messages.** A Web Push payload is limited to about 4 KB, so the
  notification is capped at 3000 bytes of JSON: `copy` is dropped first, then
  `body` (then `subtitle`, then `title`) is shortened with `…`. The message
  center always keeps the full text.
- **Tapping a notification** opens its `url` when one was given; otherwise it
  opens the message in the message center (`/messages/<id>`), or the app's
  home page when the message was not archived (`isArchive=0`).
- **Oversize encrypted messages** cannot be shortened by the server, so they
  are rejected with HTTP 413 before anything is archived or sent (a 413 Bark
  envelope on Bark endpoints). This also applies when scheduling.
- **Scheduled pushes** have the status `pending`, `sending`, `sent`, `failed`
  or `canceled`; only `pending` ones can be canceled. A scheduled push that
  matched no devices is `failed` with `no matching devices`. A push that stays
  `sending` for more than 10 minutes (an interrupted run) is marked `failed`
  rather than retried, to avoid sending it twice.
- **Delivery logs** (`GET /api/logs`) record one row per device. Filter with
  `status` (`sent`, `failed`, `skipped` or `realert`), `device` (a device id) and
  `since`/`until` (ms timestamps; `since` inclusive, `until` exclusive). Results
  come `limit` at a time (default 100, at most 500); while `nextCursor` is not
  null, pass it back as `cursor` with the same filters for the next, older page. A 403 from the
  push service is logged as `VAPID rejected (check VAPID keys): …`. 5xx and
  network errors are retried once; a 429 is retried once only when its
  `Retry-After` is 2 seconds or less. Devices whose subscription is gone
  (404/410) are removed.
- **Retention.** Every hour, delivery logs and finished scheduled pushes (sent,
  failed or canceled) older than `RETENTION_DAYS` (default 30) are deleted. A
  sent log is also a device's inbox entry, so it is kept for as long as its
  message exists; only failed and skipped logs, and logs of deleted or expired
  messages, are pruned. `RETENTION_DAYS=0` keeps everything.

### Device groups

`toGroup` sends to the devices in a device group. Only an admin decides who is
in which group; a device can be in several. A group is not the same as a
message's `group` param, which is the message's category: receivers filter and
mute by category, and it does not choose who receives the message.

- **New devices** join `default`. A device that registers again keeps its
  groups. `group` and `tags` sent to `POST /api/subscribe` are ignored, so a
  device cannot put itself into a group like `vip`.
- **`GET /api/groups`** lists every group, `default` first, with
  `{id, name, isDefault, deviceCount, createdAt}`. Empty groups are included.
- **`POST /api/groups`** `{"name": "vip"}` creates one. Names are trimmed,
  1–64 characters, unique (case-sensitive); a taken name is `409`.
- **`PATCH /api/groups/:id`** `{"name": "gold"}` renames it; its devices move
  with it, so `toGroup` must use the new name from then on.
- **`DELETE /api/groups/:id`** removes the group and its memberships; the
  devices stay. `default` can be renamed but not deleted (`400`), and new
  devices keep joining it under its new name.
- **`PATCH /api/devices/:id`** `{"groups": ["default", "vip"]}` replaces a
  device's groups. Every name must be an existing group (`400` lists unknown
  ones); `[]` takes the device out of every group. The older
  `{"group": "vip"}` still works and sets exactly that one group. `tags` is
  rejected: tags were merged into device groups.
- Device responses carry `groups` (sorted by name) and, for older clients,
  `group`: the first of `groups`, or `""` when the device is in none.

### Device registration

`POST /api/subscribe` is public; the web app calls it when you enable
notifications.

```json
{
  "endpoint": "https://…",
  "keys": { "p256dh": "…", "auth": "…" },
  "userId": "…", "name": "iPhone", "platform": "…",
  "deviceSecret": "…"
}
```

The server finds an existing device by the exact `endpoint`, or, when the
browser's endpoint has changed, by `deviceSecret`. `deviceKey` and `userId`
are never used to match a device (`userId` is stored as metadata only), so
knowing them is not enough to redirect another device's pushes.

A `group` or `tags` field is accepted but ignored: see [Device groups](#device-groups).

Response:

```json
{ "success": true, "id": "…", "deviceKey": "…", "group": "default", "userId": "…",
  "approval": "active", "pending": false, "deviceSecret": "…" }
```

- `deviceSecret` is present only when the server issues a new one (new devices,
  and existing devices that don't have one yet). Store it; it is not shown again.
- `approval` is `active`, `pending` (awaiting approval), or `disabled`
  (administratively stopped). The legacy `pending` field is true for either
  non-active state. An administrator restores access with
  `PATCH /api/devices/:id` and `{"disabled": false}`, or the admin dashboard.
  A new device is approved immediately when the request carries an `admin`
  credential (the master key, an `admin` token, or the admin session cookie of a
  browser signed in to the dashboard), when it is the first device on the
  server, or when `OPEN_REGISTRATION=true`. An invalid credential is not an
  error; the device is simply pending, but the attempt counts as a failed
  authentication (see [Rate limits](#rate-limits)). Re-subscribing keeps the
  current state.

## User accounts

Only with `AUTH_MODE=accounts` (see [Deployment](deployment.md#user-accounts-workers-paid));
otherwise these routes answer `404`, except `GET /api/account/mode`. Cookie
requests that change something must be same-origin, as for the admin session.
Credential checks count against `ACCOUNT_LIMITER`, and failures also count
against `AUTH_LIMITER`.

**Signing in.** Better Auth serves these under `/api/auth`; no other Better
Auth routes are exposed (there is no public sign-up):

| Endpoint | Description |
| --- | --- |
| `POST /api/auth/sign-in/email` | `{"email", "password"}`: an app session (90 days, refreshed as it is used) |
| `GET /api/auth/get-session` | The signed-in user and session, or `null` |
| `POST /api/auth/sign-out` | Ends this session |
| `POST /api/auth/change-password` | `{"currentPassword", "newPassword", "revokeOtherSessions"}` |
| `GET /api/auth/list-sessions`, `POST /api/auth/revoke-session(s)`, `POST /api/auth/revoke-other-sessions` | Manage the account's sessions |

**Accounts:**

| Endpoint | Description |
| --- | --- |
| `GET /api/account/mode` | `{"mode": "master"}`, or `{"mode": "accounts", "hasUsers", "emailEnabled"}` |
| `POST /api/account/bootstrap` | `{"masterKey", "email", "name", "password"}`: creates the first admin while there are no accounts, assigns every existing device to it, and signs in to the dashboard |
| `POST /api/account/admin-session` | `{"email", "password"}`: a 12-hour dashboard session (admin role only). `DELETE /api/admin/session` signs out |
| `POST /api/account/invite/lookup` | `{"token"}` or `{"code"}`: the invited `email` and `role` |
| `POST /api/account/invite/redeem` | `{"token" \| "code", "name", "password"}`: creates the account (the email comes from the invite) and signs in |
| `POST /api/account/password-reset/request` | `{"email"}`: sends a 30-minute reset link and code to the account's devices (and email, when set up). Always answers `{"success": true}`; also limited by `RECOVERY_LIMITER` |
| `POST /api/account/password-reset/lookup` | `{"token"}` or `{"code"}`: the account's `email` |
| `POST /api/account/password-reset` | `{"token" \| "code", "password"}`: atomically updates the password, consumes the reset and ends old sessions; then separately attempts to sign this browser in |

Passwords are 10 to 256 characters. Invite and reset links carry their token
in the URL fragment (`/join#…`, `/reset#…`), so it never reaches server logs.
Codes look like `XXXX-XXXX`; case, spaces and dashes don't matter.

After a committed reset, the response is
`{"success":true,"passwordReset":true,"signedIn":true,"user":{…}}` when
automatic sign-in succeeds, or
`{"success":true,"passwordReset":true,"signedIn":false}` when it does not.
In the latter case the password has already changed and the old sessions have
ended: ask the user to sign in with the new password, not to reuse the reset
token. SQL failures in the atomic batch roll back the password, token consumption and
session revocation together. A lost HTTP response can still leave the browser
uncertain about the result; it does not make a consumed token reusable.

**The signed-in user's devices and tokens** (any session):

| Endpoint | Description |
| --- | --- |
| `GET /api/account/devices` | The account's devices |
| `POST /api/account/devices/claim` | With `Authorization: Device <secret>` and the expected account/device/version below: links this device to the signed-in account. Another owner's device also requires `"transfer": true`; otherwise `409 owned_by_other`. Only ownerless pending devices are automatically approved, never administratively disabled ones |
| `PATCH /api/account/devices/:id` | `{"name"?, "mutedGroups"?}` |
| `DELETE /api/account/devices/:id` | Removes an owned device unless administratively disabled (`403 device_disabled`); concurrent ownership/approval changes can return `409 snapshot_changed` |
| `GET /api/account/tokens` | The account's personal tokens |
| `POST /api/account/tokens` | `{"name"}`: a personal token, returned once |
| `DELETE /api/account/tokens/:id` | Revoke |

**Confirmed claims and transfers.** First read `GET /api/me` with the device
secret and the signed-in account cookie. Keep `device.account.userId`,
`device.id` and `device.claimVersion` from that snapshot. After the user confirms
the account and any transfer, send:

```json
{
  "expectedAccountId": "<device.account.userId>",
  "expectedDeviceId": "<device.id>",
  "expectedClaimVersion": 7,
  "transfer": true
}
```

Use the actual numeric `claimVersion` from the snapshot; `7` is only an example.
The server checks the authenticated account and conditionally updates the device
only while its ownership, approval and device-secret version still match.
Successful changes return `claimed: true, changes: 1`. An already-owned device
can return `claimed: false, changes: 0` without another write.

`409 account_changed`, `snapshot_changed` or `confirmation_required` means the
client must reload the snapshot and obtain a fresh confirmation; never silently
retry a transfer to a different account. Every ownership-changing request needs
the three expected fields, including an ownerless claim. Legacy requests can
only retain the no-write, already-owned behavior; old clients must refresh or
update before making ownership changes. Explicitly incorrect expected account
or device IDs are rejected even on that no-write path. `claimVersion` increases
on owner, approval or secret changes, but not on ordinary metadata or activity
updates.

**Admin** (scope `admin`: an admin's dashboard session, the master key or an admin token):

| Endpoint | Description |
| --- | --- |
| `GET /api/admin/users` | Accounts (with device counts) and open invites |
| `PATCH /api/admin/users/:id` | `{"role"?: "admin" \| "user", "banned"?: boolean}`. Disabling ends every session. The last active admin can't be demoted or disabled (`409`) |
| `DELETE /api/admin/users/:id` | Deletes the account and its personal tokens; its devices lose their owner and become pending, except an administrative disable remains disabled |
| `POST /api/admin/invites` | `{"email", "role"?}`: a 48-hour invite `url` and `code`, returned once (`"emailed": true` when it was also emailed) |
| `DELETE /api/admin/invites/:id` | Revoke an open invite |
| `POST /api/admin/users/:id/reset` | A 24-hour reset `url` and `code` to hand over (also emailed when set up) |

`GET /api/devices` adds each device's `owner`, and `PATCH /api/devices/:id`
accepts `{"ownerId": "…" | null}`. `GET /api/admin/tokens` labels personal
tokens with their `owner`.

**Subscribing and the inbox.** `POST /api/subscribe` from a signed-in browser
links a new or ownerless device to that account, approving pending devices but
preserving an administrative disable. It never
moves a device that another account owns; the response then has
`"ownedByOther": true`. `GET /api/me` adds
`"account": {"signedIn", "owner": "you" | "other" | "none", "userId"?, "email"?, "name"?}`;
`userId` is the signed-in account's stable ID, not the other owner's identity.
`/api/me/messages*` and `/api/me/summary` need the device's owner signed in: otherwise `401` with
`"reason": "sign_in_required"`, or `403` with `"reason": "claim_required"`.

**Personal tokens** can only send. Whatever the target (`deviceKeys`,
`toGroup`, `userId` or none), a send reaches only the owner's approved
devices. This holds for `/api/send`, `/api/schedule`, Bark `/push` with
`device_keys` and MCP. Using an `id` to delete or replace history only
affects messages that went solely to the owner's devices. The token stops
working while the account is disabled, and scheduled pushes from an inactive
account fail.

## MCP

AI agents can use biubiubiu as an MCP server over Streamable HTTP.

Authenticate with an API token (or the master key). Each tool checks the
token's scope and returns an MCP error result (`isError: true`, `missing scope: …`)
when it is missing.

```bash
curl -X POST https://push.example.com/mcp \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Tools: `send_notification`, `schedule_notification`, `ask_human`, `get_answer`
(scope `send`) and `list_scheduled`, `list_devices`, `list_messages`,
`search_messages`, `get_message`, `get_message_group` (scope `read`).
`send_notification`, `schedule_notification` and `ask_human` count toward the same
60/minute send limit as the HTTP API.
Both reject an empty (or whitespace-only) `body` with no `title` as an error
result (`title or body is required`).

`send_notification` and `schedule_notification` accept optional event metadata.
`list_messages` gains event filters and pagination. Search and group tools return
limited summaries without structured data or ciphertext; use `get_message` for
full detail. Personal send-only tokens cannot use read tools. See [Events](events.md).

`ask_human` sends a [question](#questions) (default choices `Approve` / `Deny`,
group `questions`, level `timeSensitive`, `deadline_seconds` 3600) and waits up to
`wait_seconds` (default 120, max 300) for the answer. It returns
`{question_id, answered, answer, answered_by}`; when nobody has answered yet,
`get_answer` with the `question_id` keeps waiting; it only finds questions the
same token asked. With `allow_text`, the user can type a reply instead (with no
`choices`, only a typed reply); the result's `typed` says the answer is free text
rather than one of the choices. With `require_passkey` (a list of choices, or `true`),
those answers count only after a passkey confirmation, and the result says
`verified: true`. Past its deadline it returns
`expired: true`, and the agent should take the safe path.

`send_notification` also takes `retry` and `expire` for a `critical` message, to
[re-alert](#re-alerts) until the user opens it.

## End-to-end encryption

Encrypt a JSON payload (`{"title":…,"body":…}`) with AES-128-CBC using a
16-character key and IV, send the base64 ciphertext + IV, and set the same key
in the app under **Settings → End-to-end encryption key**. The server stores
only the ciphertext; the device decrypts locally. Keep the ciphertext under
about 2.8 KB (base64); larger encrypted messages are rejected with 413.

```bash
key='1234567890123456'; iv='1234567890123456'
json='{"body":"secret"}'
ciphertext=$(echo -n "$json" | openssl enc -aes-128-cbc -K $(printf $key | xxd -ps -c 200) -iv $(printf $iv | xxd -ps -c 200) | base64)
curl --data-urlencode "ciphertext=$ciphertext" --data-urlencode "iv=$iv" https://push.example.com/<deviceKey>
```
