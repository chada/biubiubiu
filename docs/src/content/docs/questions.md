---
title: Ask a question from a script
description: Send a choice to your phone and read the first answer, deadline and passkey verification status over HTTP.
---

A preview script can ask which layout to review before continuing. For an MCP client, use [ask_human](/docs/agents/) instead.

## Send a choice

Create a `reviewers` device group in the [dashboard](/docs/console/) and add only your test device to start. Any eligible recipient can reply. **The first valid answer wins.**

Use Bash with `curl` and `jq`. Set `BIUBIUBIU_URL` to your instance URL (for example, `https://push.example.com`) and `BIUBIUBIU_TOKEN` to a `send` API token. Save both snippets in order in one Bash script and run it.

```bash
set -euo pipefail
: "${BIUBIUBIU_URL:?}" "${BIUBIUBIU_TOKEN:?}"
response=$(curl -fsS "${BIUBIUBIU_URL%/}/api/send" \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Preview ready","body":"Which layout should we review?",
       "choices":["Compact","Wide"],"answerWithin":600,"toGroup":"reviewers","allowMultiple":true}')
message_id=$(jq -er 'select(.sent > 0) | .messageId' <<<"$response")
echo "$message_id"
```

The script prints the returned `messageId` only if a push service accepted at least one delivery. If it prints nothing, check group membership, device status and delivery logs. Use this `messageId` for lookups, even if you supplied your own notification `id`.

## Answer on your phone and read the result

Tap the notification and choose **Compact** or **Wide**. You can also start this request first and answer while it waits.

```bash
curl -fsS "${BIUBIUBIU_URL%/}/api/questions/$message_id?wait=30" \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" |
  jq '.question | {answered, answer, expired, verified, deadlineAt}'
```

| Response | Next step |
| --- | --- |
| `answered: true` | Read `answer`, for example `"Wide"`. |
| `answered: false` and `expired: false` | Poll the same ID again without sending another question. |
| `expired: true` with no answer | Stop waiting and handle the missing reply. |
| HTTP `404` | Check the ID and reuse the asking token. A different ordinary send token cannot read the answer. |

`wait=30` limits this HTTP request to 30 seconds of waiting (maximum 60). `answerWithin=600` gives recipients ten minutes to reply. A poll can end while the question is still open.

## Accept text or require a passkey

- Set `"allowText": true` with or without `choices` to accept up to 1,000 characters.
- Enroll a passkey in personal settings in accounts mode, or in **Settings → Passkeys** in the dashboard in master-key mode. Add `"requirePasskey": true` to protect every answer or `"requirePasskey": ["Wide"]` to protect one choice.
- For a protected answer, check the response value and `verified: true`. Never treat an error, timeout or missing answer as approval.

See [Questions in the API reference](/docs/api/#questions) for details.
