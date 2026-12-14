---
title: Grafana
description: Receive alert summaries and open the Grafana panel from a notification.
---

Use the URL below for a Grafana webhook contact point with the default alert JSON. Route the relevant notifications to that contact point.

```text
https://push.example.com/<deviceKey>?template=grafana
```

Replace the host with your instance and `<deviceKey>` with the [receiving device’s key](/docs/devices/). Keep the full URL private because it can send to that device.

## Test the notification

Set the device key in the `DEVICE_KEY` environment variable and replace the host before running.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=grafana" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Disk full","status":"firing","groupKey":"disk-demo","alerts":[{"annotations":{"summary":"Disk usage 95%"},"panelURL":"https://example.com/panel"}]}'
```

Expect **Disk full** with **Disk usage 95%** in the `alerts` category. The sample panel URL is a placeholder.

The first alert supplies the link in order of preference from `panelURL`, `dashboardURL` and `generatorURL`, falling back to the top-level `externalURL`. Keep the same `groupKey` on resolution to update the notification in place.
