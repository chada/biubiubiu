---
title: User accounts
description: Invite members, join a shared instance, link devices, create personal send tokens and recover access.
---

Accounts mode lets people share one biubiubiu instance with separate sign-ins, devices and inboxes. Members manage their own devices. Admins can also use the dashboard to manage users, devices, approvals and groups.

## Set up the first admin

Accounts mode requires Workers Paid. For a new [web installation](/docs/web-installer/), choose **Multi-user** and select **Open admin page** after publication. For manual installs, follow [Deployment](/docs/deployment/#user-accounts-workers-paid) to enable `AUTH_MODE=accounts`. Updates preserve the current mode.

Open `/admin`, enter the instance's `MASTER_KEY` and create the first admin with a name, email and password. All existing devices are assigned to this admin. If you already shared the instance with other people, have them join and review their device ownership before sending private notifications.

Keep the master key in a password manager. It still supports recovery sign-in through **Use the master key instead**. Rotating it signs out every account. The app and dashboard have separate sessions. App sessions use a sliding 90-day lifetime and dashboard sessions last 12 hours.

## Invite a member

1. In `/admin`, open **Users → Invite someone**. Enter the person's email, choose **Member** or **Admin**, then select **Create invite**.
2. Share the link or code privately with the intended recipient. The invite is single-use, tied to the specified email and valid for 48 hours. The link and code are only shown when created. If email is configured, the dashboard indicates whether the email was sent.
3. If an invitation went to the wrong person or is no longer needed, revoke it under **Pending invites**. Create a fresh invite if the old one expired.

## Accept an invitation

Open the invitation link on the instance you were invited to. To join inside the iPhone Home Screen app, open your instance's `/join` there and enter the `XXXX-XXXX` code. Creating an account signs you in to the browser or app where you redeemed the invitation.

Choose a name and a password of 10–256 characters. Open the app, enable notifications if needed and check **Settings → Account → My devices**. On additional devices, sign in to the same instance from the inbox and enable notifications there too. Send a test push to verify delivery.

### Link or transfer an existing device

If the inbox prompts you to **Link this device**, check the displayed account and confirm. If the device belongs to another account, **Use with my account** explicitly transfers it. This can happen on an instance that assigned existing devices to the first admin. If the displayed account is wrong, sign out and sign in with the intended account.

Device history follows the device. After a transfer, the new owner can see its existing inbox and the previous owner loses access to that inbox. An ownership transfer preserves the device's approval state. If ownership or the signed-in account changes while the prompt is open, review the current details and confirm again. Admins can also change device ownership in the dashboard.

## Send to your own devices

Open **Settings → Account → Send tokens**, enter a name for the script or service, and select **Create**. Copy the token when it appears and store it as a secret. Use it as a Bearer credential. For example, replace the hostname and token below to test delivery.

```bash
curl -X POST https://push.example.com/api/send \
  -H 'Authorization: Bearer YOUR_SEND_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"title":"Test notification","body":"Sent with a personal token"}'
```

A personal token can send only to its owner's devices, even when targeting a shared group. It grants no inbox or dashboard access. Scripts can send without a browser session. Revoke a token from **Send tokens** when it is exposed or no longer needed. See the [API reference](/docs/api/) for targeting and request fields.

## Recover access

Choose **Forgot password?** at sign-in. A single-use reset link or code is sent to your devices and by email if configured. It expires after 30 minutes. If you cannot reach a delivery channel, ask an admin to use **Users → Reset password**. An admin-issued reset is valid for 24 hours. For a code, open the instance's `/reset` in the app. Redeeming a reset revokes all existing sessions. The current password keeps working until a reset is redeemed.
