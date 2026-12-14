---
title: Discord payloads
description: Turn Discord-formatted messages and embeds from other tools into notifications.
---

Choose Discord format in a sending tool that accepts custom webhook URLs. Messages go directly to your instance. This endpoint does not connect to Discord servers or subscribe to channels.

```text
https://push.example.com/<deviceKey>?template=discord
```

Replace the host with your instance and `<deviceKey>` with the [receiving device’s key](/docs/devices/). Keep the full URL private because it can send to that device.

## Test the notification

Set the device key in the `DEVICE_KEY` environment variable and replace the host before running.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=discord" \
  -H 'Content-Type: application/json' \
  -d '{"content":"All tests passed","embeds":[{"title":"Build 42","fields":[{"name":"Branch","value":"main"}]}]}'
```

Expect **Build 42** with **All tests passed** and the branch **main** in the `discord` category.

Send JSON or the `payload_json` field in a multipart form. The template extracts titles, links, images and fields from embeds. For plain content, supply `username` as the fallback title.
