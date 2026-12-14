---
title: Slack payloads
description: Accept Slack-formatted text, attachments and supported Block Kit content from other tools.
---

Use the URL below in a tool that generates Slack payloads and allows a custom destination. The tool posts directly to biubiubiu. This endpoint does not read workspaces or sync channels.

```text
https://push.example.com/<deviceKey>?template=slack
```

Replace the host with your instance and `<deviceKey>` with the [receiving device’s key](/docs/devices/). Keep the full URL private because it can send to that device.

## Test the notification

Set the device key in the `DEVICE_KEY` environment variable and replace the host before running.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=slack" \
  -H 'Content-Type: application/json' \
  -d '{"attachments":[{"title":"Build failed","text":"Check the test log","color":"danger"}]}'
```

Expect **Build failed** with **Check the test log** in the `slack` category. The `danger` color sets the level to `timeSensitive`.

The template extracts headers, sections and context from blocks and converts common mrkdwn formatting. Interactive buttons do not become actions. For tools limited to a fixed Slack destination, check for a generic webhook option.
