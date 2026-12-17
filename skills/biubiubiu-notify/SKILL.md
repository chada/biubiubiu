---
name: biubiubiu-notify
description: Send push notifications to the user's phone or desktop through their self-hosted biubiubiu server. Use when a long-running task finishes or fails, when you are blocked waiting for the user's input or approval, or when the user asks to be notified, pinged or alerted. Do not use for routine progress chatter.
---

# biubiubiu notify

biubiubiu is the user's own Web Push server. One request puts a notification on
their phone, tablet or desktop. Use it to reach the user when they are not
watching the session.

## Setup check

Use the first option that is available:

1. **MCP tool.** If a `send_notification` tool from a biubiubiu MCP server is
   available, use it. It takes the same fields as below, with snake_case
   targets (`device_keys`, `to_group`).
2. **HTTP.** Otherwise read the server and credential from the environment:
   - `BIUBIUBIU_URL`: the server's origin, e.g. `https://push.example.com`
   - `BIUBIUBIU_TOKEN`: an API token with the `send` scope (or a personal send token)

   If they are not set (an agent started from a desktop app often does not
   see shell exports), load them from the config file first:

   ```bash
   [ -f "$HOME/.config/biubiubiu/env" ] && . "$HOME/.config/biubiubiu/env"
   ```

   Run this in the same command as the `curl`, since each command may start
   a fresh shell.

If neither is configured, tell the user once how to set it up (see
`doc/agents.md` in the biubiubiu repository) and carry on without notifying.
Never ask the user to paste a token into the chat, and never print, log or
commit `BIUBIUBIU_TOKEN` or a master key.

## When to notify

Notify when the user would want to look up from what they are doing:

- A task that ran for more than a few minutes **finished**: build, test suite,
  migration, deploy, long refactor, research run.
- Something **failed** and the work stopped.
- You are **blocked**: you need a decision, an approval, a credential or other
  input before you can go on.
- The user **asked** to be notified ("ping me when…", "let me know when…").

Do not notify:

- For each step, file or command. One notification per outcome.
- When the user is clearly watching and replying in real time.
- When the task took seconds.
- With content the user did not ask to have leave the machine: secrets, tokens,
  personal data, large code excerpts. The server archives every message.

## Asking for a decision

When you are blocked on a decision the user can make in one tap (approve a
deploy, drop suspicious rows, pick between two options), ask instead of only
notifying. Use the `ask_human` MCP tool if it is available: it pushes the
question with answer buttons and returns the chosen answer. Over HTTP, send
with `"choices": ["…", "…"]`, then poll
`GET $BIUBIUBIU_URL/api/questions/<messageId>?wait=60` with the same token
that sent it.

- Put enough context in the question to decide from a lock screen: the numbers,
  what each choice will do, and a `url` for detail.
- Notification actions depend on the platform. On iOS, the user opens the message
  in the app to choose or type an answer; do not promise lock-screen answering.
- 2 to 4 short choices; put the safe or expected one first, since notification
  buttons may show only the first two.
- Set `deadline_seconds` to how long the answer stays valid (default 1 hour). A
  question about "the current deploy" should not be answerable tomorrow.
- When the answer is open-ended (a branch name, which rows to keep, what to
  change), set `allow_text` (`"allowText": true` over HTTP) so the user can type
  a reply. A `typed: true` answer is free text: read it, and if it is not a
  clear approval, don't treat it as one.
- For destructive or irreversible steps (dropping data, deploying to production,
  deleting accounts), set `require_passkey` to the risky choices, e.g.
  `["Drop them"]` (`"requirePasskey"` over HTTP). Those answers then need Face ID
  or Touch ID and come back with `verified: true`; the safe choice stays one tap.
  Stop if verification is unavailable or the answer lacks `verified: true`.
  Never retry with weaker verification. Use one intended device key or a
  personal token. Never infer the approver from a device name or display group.
- If it comes back `answered: false`, keep waiting with `get_answer`. If it comes
  back `expired: true`, take the safe path. Never treat silence as approval.
- Act on the answer, then send one notification with the outcome.

## Writing the notification

| Field | Guidance |
| --- | --- |
| `title` | Short outcome, under ~40 characters: `Tests passed`, `Deploy failed`, `Need your input` |
| `body` | One or two sentences: what happened and what (if anything) the user should do |
| `group` | The project or repository name, so the user can filter and mute per project |
| `id` | A stable id such as `<project>-build`. A later message with the same `id` replaces the earlier one, so use it for progress (`Building… 40%` → `Build finished`) instead of stacking notifications |
| `level` | `timeSensitive` when you are blocked or something failed; `passive` for FYI; omit otherwise. Avoid `critical` |
| `url` | A link worth tapping, if there is one: the PR, the CI run, the deployed page |
| `markdown` | `true` when the body is a short Markdown summary; it renders in the message center |

The notification itself is capped at about 3000 bytes and longer text is
truncated with `…`; the message center keeps the full text. Keep the body
short and put details behind `url` or in the message center.

## Sending over HTTP

Build the JSON with `jq` so quotes and newlines in the text are escaped:

```bash
[ -f "$HOME/.config/biubiubiu/env" ] && . "$HOME/.config/biubiubiu/env"
jq -n \
  --arg title "Tests passed" \
  --arg body "All 412 tests passed on feature/login in 6m 12s." \
  --arg group "my-app" \
  --arg id "my-app-tests" \
  '{title: $title, body: $body, group: $group, id: $id}' |
curl -sS --max-time 10 -X POST "$BIUBIUBIU_URL/api/send" \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H "Content-Type: application/json" \
  --data-binary @-
```

Without `jq`, the quick form works for plain text (URL-encode each part):

```bash
curl -sS --max-time 10 "$BIUBIUBIU_URL/<deviceKey>/Tests%20passed/All%20green"
```

Only use a device key the user gave you; it targets that single device.

The response is `{"sent": …, "failed": …, "skipped": …, "total": …}`. Targets:
omit them to reach every device the credential may send to, or pass
`"toGroup": "<device group>"` or `"deviceKeys": ["…"]`.

## Errors

A failed notification must never fail the task. Report it in one line and
continue.

- `401`: the token is missing or wrong. `403`: it lacks the `send` scope.
- `429`: rate limited (60 sends a minute per credential). Do not retry in a loop.
- `"total": 0`: no devices matched; the user may need to enable notifications
  in the app or approve the device.

Full parameter list: the API reference at `doc/api.md` in the biubiubiu repository.
