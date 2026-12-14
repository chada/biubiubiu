---
title: Set up devices
description: Enable Web Push on iPhone, iPad, Android, or desktop and manage which devices receive notifications.
---

Open your instance URL on each device and browser profile where you want notifications. Allow notifications when the browser prompts you.

| Platform | Setup |
| --- | --- |
| iPhone and iPad, 16.4 or later | Open the instance in Safari. Choose **Share → Add to Home Screen**, launch from the Home Screen, and tap **Enable notifications**. |
| Android and desktop | Open the instance in a supported browser and select **Enable notifications**. Installing the app is optional. |

See [Platform notes](/docs/platforms/) for supported browsers and differences in sounds, images, and notification actions.

## Approve and test a device

The first device is approved automatically. If another device is pending, have the instance operator sign in at `/admin`, find the device under **Devices**, and approve it. Send a test and check both the system notification and the app inbox.

Open **Settings** on the device to rename it or find its device key under **Developer**. The device key allows anyone who has it to send to that device, so keep it private. If it’s exposed, rotate it under **Devices** in the admin dashboard and update any senders that use it. See [Privacy](/docs/privacy/) for what your instance stores.

## Choose who receives a notification

Admins can assign devices to groups in the dashboard. Set `toGroup` in an API request to reach a device group, or use a device key to send to one device. A message’s `group` field labels the message in the inbox. Each device can mute message groups in **Settings**. See the [API reference](/docs/api/) for targeting.
