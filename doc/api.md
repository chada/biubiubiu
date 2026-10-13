# API reference

[← Back to README](../README.md)

All examples use `https://push.example.com`; replace it with your own domain.

- [Authentication](#authentication)
- [Bark-compatible endpoints](#bark-compatible-endpoints)
- [JSON API](#json-api)
- [MCP](#mcp)
- [End-to-end encryption](#end-to-end-encryption)

## Authentication

| Credential | Where it comes from | Used for |
| --- | --- | --- |
| **Master key** | `MASTER_KEY` Worker secret | Sending to all/group/devices, device management, message center, MCP |
| **Device key** | Issued per device at subscribe time (shown on Home / Devices) | Sending to that one device (URL path, `/push` with a single `device_key`) |
| **Device secret** | Issued once to the subscribing browser, stored only as a hash | Re-binding that device to a new push endpoint (`POST /api/subscribe`) |

The device key is send-only: it cannot be used to re-register or take over a device.

Pass the master key as `Authorization: Bearer <MASTER_KEY>` or `X-API-Key`.
Requests are rate limited to 60/minute per credential.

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

# JSON endpoint (device_keys requires the master key)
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

Master key required.

```bash
# Send to every device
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
  (`PATCH /api/devices/:id` with `{"disabled": false}`, or the Devices page).
  A new device is approved immediately when the request carries a valid master
  key (`Authorization: Bearer <MASTER_KEY>`), when it is the first device on the
  server, or when `OPEN_REGISTRATION=true`. An invalid master key is not an
  error; the device is simply pending. Re-subscribing keeps the current state.

## MCP

AI agents can use biubiubiu as an MCP server over Streamable HTTP.

```bash
curl -X POST https://push.example.com/mcp \
  -H "Authorization: Bearer <MASTER_KEY>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Tools: `send_notification`, `schedule_notification`, `list_scheduled`,
`list_devices`, `list_messages`. `send_notification` and
`schedule_notification` count toward the same 60/minute rate limit as the
HTTP API.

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
