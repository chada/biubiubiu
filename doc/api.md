# API reference

[← Back to README](../README.md)

All examples use `https://push.example.com`; replace it with your own domain.

- [Authentication](#authentication)
- [Rate limits](#rate-limits)
- [CORS](#cors)
- [Bark-compatible endpoints](#bark-compatible-endpoints)
- [JSON API](#json-api)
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
| `read` | `GET` on messages, devices, logs, scheduled pushes and stats; MCP `list_devices`, `list_messages`, `list_scheduled` |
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
  Bark device routes. Over the limit: `429`.
- **Failed authentication:** 10 per minute per client IP. A bad master key,
  token, session cookie or device secret, a Bark request for an unknown device
  key, and a subscribe that carries an invalid credential all count; successful
  and credential-less requests do not. Over the limit: `429`.

Cloudflare applies these limits per location and they are eventually
consistent, so treat them as abuse protection, not exact quotas.

## CORS

Only the endpoints meant for third-party callers send CORS headers:
`POST /api/send`, `POST /api/schedule` and `GET /api/vapid-key` (with preflight).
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
`isArchive`, `ttl`, `id`, `delete`, `device_key`, `device_keys`.

Responses use the envelope `{"code":200,"message":"success","timestamp":…,"data":{…}}`.
`isArchive` accepts `1`/`true` and `0`/`false`, like the JSON API; it defaults to archiving.

\* `sound`/`call`/`volume` are accepted for compatibility but ignored — Web Push
cannot control sounds or critical alerts. See [Platform notes](platforms.md) for
other Web Push limitations.

## JSON API

Every endpoint below needs an API token (or the admin session) with the listed scope.

```bash
# Send to every device
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"/activity"}'

# Group / device targeting, badge, id-replace, TTL, schedule, encryption
-d '{"body":"job done","toGroup":"vip","badge":1,"id":"deploy-status","ttl":3600}'
-d '{"body":"later","scheduledAt":"2026-10-11T09:00:00Z"}'
-d '{"ciphertext":"…","iv":"1234567890123456"}'
```

| Endpoint | Scope | Description |
| --- | --- | --- |
| `POST /api/send` | `send` | Send (or schedule with `scheduledAt`); returns `{sent, failed, skipped, total}` |
| `POST /api/schedule` | `send` | Same payload, `scheduledAt` required |
| `GET /api/scheduled` · `DELETE /api/scheduled/:id` | `read` · `admin` | List / cancel scheduled pushes |
| `GET /api/devices` | `read` | List devices |
| `PATCH /api/devices/:id` · `DELETE /api/devices/:id` · `POST /api/devices/:id/rotate-key` | `admin` | Device management (`name`, `group`, `mutedGroups`, `tags`, `disabled`) |
| `GET /api/messages` (`?group=&limit=&before=`) · `GET /api/messages/:id` | `read` | Message center list + unread count, message detail |
| `POST /api/messages/:id/read` · `POST /api/messages/read-all` · `DELETE /api/messages/:id` | `admin` | Message actions |
| `GET /api/logs` | `read` | Recent delivery logs (message × device) |
| `GET /api/admin/stats` | `read` | Device totals and delivery counts for the last 24 hours |
| `GET /api/vapid-key` · `POST /api/subscribe` | public | VAPID key and device registration |

### Device API

A subscribed device reads its own inbox with `Authorization: Device <deviceSecret>`.
Tokens, the master key and the admin session cookie are not accepted here, and the
device secret is not accepted anywhere else.

| Endpoint | Description |
| --- | --- |
| `GET /api/me` · `PATCH /api/me` | This device (`id`, `name`, `deviceKey`, `group`, `mutedGroups`, `pending`, …); a device may change only `name` and `mutedGroups` |
| `GET /api/me/messages` (`?group=&limit=&before=`) | Messages delivered to this device (sent, not hidden, unexpired), with this device's `unread` count |
| `GET /api/me/messages/:id` · `POST /api/me/messages/:id/read` · `POST /api/me/messages/read-all` | Detail and per-device read state |
| `DELETE /api/me/messages/:id` | Hide the message on this device only; the archive keeps it |

A pending (not yet approved) device gets an empty inbox.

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
- **Delivery logs** (`GET /api/logs`) record one row per device. A 403 from the
  push service is logged as `VAPID rejected (check VAPID keys): …`. 5xx and
  network errors are retried once; a 429 is retried once only when its
  `Retry-After` is 2 seconds or less. Devices whose subscription is gone
  (404/410) are removed.

### Device registration

`POST /api/subscribe` is public; the web app calls it when you enable
notifications.

```json
{
  "endpoint": "https://…",
  "keys": { "p256dh": "…", "auth": "…" },
  "userId": "…", "group": "default", "tags": ["default"], "name": "iPhone", "platform": "…",
  "deviceSecret": "…"
}
```

The server finds an existing device by the exact `endpoint`, or, when the
browser's endpoint has changed, by `deviceSecret`. `deviceKey` and `userId`
are never used to match a device (`userId` is stored as metadata only), so
knowing them is not enough to redirect another device's pushes.

Response:

```json
{ "success": true, "id": "…", "deviceKey": "…", "group": "default", "userId": "…",
  "pending": false, "deviceSecret": "…" }
```

- `deviceSecret` is present only when the server issues a new one (new devices,
  and existing devices that don't have one yet). Store it; it is not shown again.
- `pending: true` means the device is disabled until it is approved
  (`PATCH /api/devices/:id` with `{"disabled": false}`, or the admin dashboard).
  A new device is approved immediately when the request carries an `admin`
  credential (the master key, an `admin` token, or the admin session cookie of a
  browser signed in to the dashboard), when it is the first device on the
  server, or when `OPEN_REGISTRATION=true`. An invalid credential is not an
  error; the device is simply pending, but the attempt counts as a failed
  authentication (see [Rate limits](#rate-limits)). Re-subscribing keeps the
  current state.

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

Tools: `send_notification`, `schedule_notification` (scope `send`) and
`list_scheduled`, `list_devices`, `list_messages` (scope `read`).
`send_notification` and `schedule_notification` count toward the same
60/minute send limit as the HTTP API.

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
