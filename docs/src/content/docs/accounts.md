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

### Link a device or switch accounts

Check the account before linking. If another account owns this device, **Use with my account** asks you to confirm permanent removal of the old registration and creates a fresh subscription. Keys, messages and custom groups do not carry over. Pending or disabled devices need admin attention.

Signing out, session expiry or an account ban stops new pushes to that registration. The owner can resume delivery by signing in and opening the app. Approval notifications prompt you to open the app, which verifies both account and device before displaying the question or accepting an answer.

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

Choose **Forgot password?** at sign-in. Open the notification on a signed-in device or use the reset link sent by email if configured. It expires after 30 minutes. If you cannot reach a delivery channel, ask an admin to use **Users → Reset password**. An admin-issued reset is valid for 24 hours. For a code, open the instance's `/reset` in the app. Redeeming a reset revokes all existing sessions. The current password keeps working until a reset is redeemed.
