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
`list_devices`, `list_messages`.

## End-to-end encryption

Encrypt a JSON payload (`{"title":…,"body":…}`) with AES-128-CBC using a
16-character key and IV, send the base64 ciphertext + IV, and set the same key
in the app under **Settings → End-to-end encryption key**. The server stores
only the ciphertext; the device decrypts locally.

```bash
key='1234567890123456'; iv='1234567890123456'
json='{"body":"secret"}'
ciphertext=$(echo -n "$json" | openssl enc -aes-128-cbc -K $(printf $key | xxd -ps -c 200) -iv $(printf $iv | xxd -ps -c 200) | base64)
curl --data-urlencode "ciphertext=$ciphertext" --data-urlencode "iv=$iv" https://push.example.com/<deviceKey>
```
