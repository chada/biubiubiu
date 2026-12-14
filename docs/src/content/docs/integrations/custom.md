---
title: Custom webhook
description: Map fields in a JSON object to a notification title and body.
---

Use `template=custom` when a tool can POST a JSON object to a custom URL. The example maps `{{job.name}}` to the title and `{{job.status}}` to the body with URL-encoded braces.

```text
https://push.example.com/<deviceKey>?template=custom&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D
```

Replace the host with your instance and `<deviceKey>` with the [receiving device’s key](/docs/devices/). Keep the full URL private because it can send to that device.

## Test the notification

Set the device key in the `DEVICE_KEY` environment variable and replace the host before running.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=custom&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D" \
  -H 'Content-Type: application/json' \
  -d '{"job":{"name":"backup","status":"failed"}}'
```

Expect **backup** with the body **failed** in the default `webhook` category.

Dot paths can select nested fields and array entries such as `{{alerts.0.labels.job}}`. Missing values become empty strings. Omitting `body` displays the full JSON object by default, so check for sensitive data before sending.
