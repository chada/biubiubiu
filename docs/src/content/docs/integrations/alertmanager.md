---
title: Prometheus Alertmanager
description: Receive grouped alerts and update the original notification on resolution.
---

Use the URL below as an Alertmanager receiver’s webhook URL and route the desired alerts to it. Enable resolved notifications on the receiver if you want recovery updates.

```text
https://push.example.com/<deviceKey>?template=alertmanager
```

Replace the host with your instance and `<deviceKey>` with the [receiving device’s key](/docs/devices/). Keep the full URL private because it can send to that device.

## Test the notification

Set the device key in the `DEVICE_KEY` environment variable and replace the host before running.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=alertmanager" \
  -H 'Content-Type: application/json' \
  -d '{"status":"firing","groupKey":"api-demo","groupLabels":{"alertname":"HighLatency"},"alerts":[{"status":"firing","annotations":{"summary":"API p99 above 2s"}}]}'
```

Expect **[FIRING:1] HighLatency** with **API p99 above 2s**. Change both `firing` values to `resolved` and send again for **[RESOLVED:1] HighLatency**.

A stable `groupKey` produces a stable notification ID. Without it, the recovery message cannot replace the original this way. The `alerts` category shows up to five summaries per notification and a count of additional alerts.
