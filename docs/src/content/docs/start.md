---
title: Quick start
description: Deploy biubiubiu to your Cloudflare account and send your first push notification.
---

Prefer using the dashboard? [Send a notification](/docs/console/) and check your [inbox](/docs/inbox/).

## Deploy your instance

Open the [web installer](/deploy/) and choose **New installation**. You’ll need a Cloudflare account, its account ID, and a configured `workers.dev` subdomain. Keep **Personal** for your own devices. Choose **Multi-user** for separate accounts and inboxes (Workers Paid required).

Authorize the destination account and save the generated `MASTER_KEY` in your password manager before confirming. In multi-user mode, select **Open admin page** after publication and use the master key to [create the first administrator](/docs/accounts/). Use the instance root URL to connect devices.

If you already have an instance URL, skip to device setup. To deploy from a fork or configure your own domain, see [Deployment](/docs/deployment/). For help installing or updating, see [Web installer](/docs/web-installer/).

## Connect a device

Open the instance URL on the device that should receive notifications. On iPhone or iPad running 16.4 or later, add the instance to your Home Screen from Safari and launch it from the icon. Tap **Enable notifications**, grant permission, and select **Settings → Developer → Send a test notification**.

In multi-user mode, sign in to the receiving app separately from the dashboard. If prompted to link a device, [check its ownership](/docs/accounts/) first.

The first device is approved automatically. If a later device is pending, ask the administrator to approve it under **Devices** at `/admin`. See [Set up devices](/docs/devices/) for browser and platform details.

## Send from a script

On the receiving device, open **Settings → Developer** and tap **Device key** to copy it. Keep it private. Set it as the environment variable `DEVICE_KEY` and replace the example host with your instance. This example sends only to that device.

```bash
curl --fail-with-body https://push.example.com/push \
  --data-urlencode "device_key=${DEVICE_KEY:?}" \
  --data-urlencode 'title=Hello from biubiubiu' \
  --data-urlencode 'body=Your first notification arrived.'
```

Check for `data.sent` equal to `1`, then confirm the notification appears on the device and in its inbox. If it does not, see [Troubleshooting](/docs/troubleshooting/).

For multiple recipients, see the [JSON API](/docs/api/#json-api). In multi-user mode, a [personal send token](/docs/accounts/) limits delivery to your own devices.
