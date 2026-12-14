---
title: Troubleshooting
description: Diagnose missing notifications, API errors, and scheduled pushes that do not arrive.
---

## A device misses a notification

1. Open your instance on the affected device. On iPhone and iPad, launch it from its Home Screen icon. Check the browser and system notification settings and grant permission if needed.
2. Open **Settings** in the app. If **Last push diagnostic** appears, check its timestamp and status. When the subscription is missing, reopen the app and enable notifications again if prompted.
3. Under **Devices** in `/admin`, confirm that the device is active. Approve pending devices. Check the sender’s device key or group target, and look for muted message groups in the device’s settings.
4. Send another test and open **Delivery logs** in the admin dashboard. A successful delivery log means the push service accepted the request. If the message is in the inbox but you saw no alert, check system notification settings such as Focus or Do Not Disturb.

The [device guide](/docs/devices/) covers registration. If a push service reports an expired subscription (`404` or `410`), the instance removes the dead registration. Reopen the app on that device to restore it. For a `VAPID rejected` delivery error, check the deployment’s [VAPID configuration](/docs/deployment/#vapid-keys).

## The send request fails

| Status | What to check |
| --- | --- |
| `400` | Read the response body and check the JSON fields. An ordinary send needs content such as a title or body. |
| `401` | Check the bearer token and instance URL. If the token was revoked, create a new one. |
| `403` | Check the token’s scope. `POST /api/send` requires `send`. |
| `413` | Reduce the encrypted payload so it fits the Web Push size limit. |
| `429` | Slow down the sender and retry after the rate-limit window. |

See the [API reference](/docs/api/) for credentials, limits, and delivery behavior.

## A scheduled push stays pending

Send an immediate test to the same target first. If immediate delivery works, confirm that `scheduledAt` points to the intended time. If the scheduled push is overdue, check the Worker’s Cron triggers in Cloudflare and review **Scheduled** in the admin dashboard. See [Deployment](/docs/deployment/) for schedules and [Web installer](/docs/web-installer/) for recovery after an incomplete install or update.
