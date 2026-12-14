---
title: Send from the admin console
description: Send to selected devices or groups, schedule and cancel pushes, and check delivery in the admin console.
---

Open `/admin` on your instance and choose **Send**. You’ll need at least one enabled device. If a device is missing from the recipient list, check that it’s registered and approved under **Devices**. See [Set up a device](/docs/devices/).

## Send to one device

1. Under **To**, select **Choose devices** and check the device you want to reach. The list shows enabled devices, their groups, and when they were last seen, if known.
2. Enter a **Title** or **Body**. Use **Open on click** to choose where the notification opens. It defaults to the inbox.
3. Leave **When** set to **Now**. Check that the button says **Send to 1 device**, then click it.
4. Check the result below the button. Open **Delivery logs** for the per-device result.

Choose **All devices** to reach every enabled device on the instance.

## Send to a device group

1. Open **Devices**. In **Device groups**, enter a name such as `On-call` and click **Create**. Group names can be up to 64 characters.
2. Open each device you want to include, select the group under **Device groups**, and click **Save**. To add several devices at once, select them in the device list and use **Add to group**.
3. Return to **Send**. Under **To**, choose **Device group**, select your group, and check the recipient count before sending.

**Device group** determines who receives the push. **More options → Category** labels the message for inbox filtering. A device can mute a category while remaining in its device groups. The recipient count includes enabled devices matching the target, even if they’ve muted the message’s category.

## Schedule or cancel a push

1. Fill out the message and choose its recipients in **Send**.
2. Under **When**, choose **Later** and pick a future date and time in your browser’s local time zone. Click **Schedule for …** and check the scheduling confirmation.
3. Open **Scheduled** to verify the time and target. The Worker checks for due pushes every minute. It resolves the target at send time, so changes to a device group can change who receives a scheduled push. Individually selected devices still have to be enabled when the push runs.
4. To cancel, find the **Pending** row under **Scheduled**, click **Cancel**, and confirm. Only pending pushes can be canceled. Switch the status filter to **Canceled** or **All statuses** to see the result.

A scheduled push can show **Sent** even if some devices failed or were skipped. Check **Delivery logs** for individual outcomes. If the entry says **Failed** with `no matching devices`, check that the selected group or devices still exist and have enabled recipients.

## Read the delivery logs

Open **Delivery logs**. Filter by **Status**, **Device**, or **Time**. The **Result** column shows the push service’s HTTP status and any recorded error or skip reason.

| Status | What it means |
| --- | --- |
| **Sent** | The browser’s push service accepted the notification. Check the target device to confirm it appeared there. |
| **Failed** | The Worker could not send the push successfully. Check **Result**. HTTP 404 or 410 can mean the subscription is gone. Re-enable notifications on the device if its subscription was removed. |
| **Skipped** | The Worker skipped the push for this device. `muted group "…"` refers to the message category. `silence:<ruleId>` identifies a matching event silence rule. See [Developer events](/docs/events/). |
| **Re-alert** | The push service accepted a repeat reminder for a message already in that device’s inbox. |

Click the message title to open its archived record, if it’s still available. If the push was accepted but the device shows nothing, see [Troubleshooting](/docs/troubleshooting/).
