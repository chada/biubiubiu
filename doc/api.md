# API reference

[← Back to README](../README.md)

Examples use `https://push.example.com`; replace with your domain.

- [Authentication](#authentication) · [Rate limits](#rate-limits) · [CORS](#cors) · [Bark-compatible endpoints](#bark-compatible-endpoints) · [Webhook templates](#webhook-templates) · [ntfy-style publishing](#ntfy-style-publishing) · [JSON API](#json-api) · [User accounts](#user-accounts) · [MCP](#mcp) · [End-to-end encryption](#end-to-end-encryption)

## Authentication

| Credential | Source | Purpose |
| --- | --- | --- |
| **API token** | Admin dashboard (**API tokens**) or `POST /api/admin/tokens` | Scripts, CI, MCP clients (scoped) |
| **Master key** | `MASTER_KEY` Worker secret | Bootstrap admin sign-in & creating tokens (full `admin` rights) |
| **Admin session** | `bb_admin` cookie (`POST /api/admin/session`) | Browser admin dashboard only |
| **Device key** | Issued at subscribe time | Send-only to that single device (URL path, `/push` `device_key`) |
| **Device secret** | Issued once at subscribe, stored hashed | Re-bind endpoint (`POST /api/subscribe`) & device inbox (`/api/me/*`, `Authorization: Device <secret>`) |
| **Account session** | Accounts mode: `bb.session_token` cookie | App (90d) or dashboard (12h); see [User accounts](#user-accounts) |
| **Personal token** | Accounts mode: Settings → Account → Send tokens | `send` only, scoped to that member's devices |

Pass API tokens / `MASTER_KEY` as `Authorization: Bearer <token>` or `X-API-Key: <token>`. Device keys cannot re-register or take over devices.

### API tokens and scopes

Format: `bb_` + 43 base64url chars. Only SHA-256 is stored, so plain tokens are shown once at creation. `last_used_at` updates at most once/minute.

| Scope | Allows |
| --- | --- |
| `notify` | Ordinary notifications only via JSON send/schedule or MCP send_notification/schedule_notification. No questions, deletes or Bark bulk sends. |
| `send` | `POST /api/send`, `POST /api/schedule`, `GET /api/questions/:id`, Bark `POST /push` (`device_keys`), MCP `send_notification` / `schedule_notification` / `ask_human` / `get_answer` |
| `read` | `GET` on messages, devices, logs, scheduled, stats; MCP `list_devices`, `list_messages`, `list_scheduled`, `search_messages`, `get_message`, `get_message_group` |
| `admin` | Everything above + device/group/message/silence/schedule mutations, immediate device approval, token management |

Missing/invalid credentials → `401`; missing scope → `403`.

```bash
curl -X POST https://push.example.com/api/admin/tokens \
  -H "Authorization: Bearer <MASTER_KEY>" -H "Content-Type: application/json" \
  -d '{"name":"ci","scopes":["send"]}'
```

| Endpoint (`admin`) | Description |
| --- | --- |
| `GET /api/admin/tokens` | List tokens (`id`, `name`, `scopes`, `createdAt`, `lastUsedAt`, `revokedAt`) |
| `POST /api/admin/tokens` | `{"name", "scopes": ["send"\|"read"\|"admin"]}`; returns plain `token` once |
| `DELETE /api/admin/tokens/:id` | Revoke token immediately |

### Admin session

Exchanges `MASTER_KEY` for a stateless 12h `HttpOnly; Secure; SameSite=Strict` HMAC cookie (`bb_admin`); rotating `MASTER_KEY` invalidates all sessions. Grants `admin` on `/api/*`, never on `/api/me/*`, Bark, or MCP. Unsafe cookie requests require matching `Origin` or `Sec-Fetch-Site: same-origin` (`403` otherwise; Bearer unaffected).

| Endpoint | Description |
| --- | --- |
| `POST /api/admin/session` | `{"masterKey"}`; sets `bb_admin` |
| `GET /api/admin/session` | `{"authenticated": true \| false}` |
| `DELETE /api/admin/session` | Sign out |

## Rate limits

Backed by Workers Rate Limiting ([Deployment](deployment.md#rate-limiting); eventually consistent per edge location):
- Token creation accepts an optional future `expiresAt` in Unix milliseconds. Each account can have 10 active personal tokens, 100 pending schedules and 20 open personal questions. The `read` scope excludes sending keys, scheduled payloads and other senders’ answers.
- Each minute, delivery reservations are capped at 30 per device, 120 per personal account and 600 per instance sender. Reservations count targeted devices including muted ones. A batch over budget is rejected in full. Schedule execution over budget fails and a reminder skips that attempt.
- **Sending (`429`):** 60 req/min (`RATE_LIMIT_PER_MINUTE`) per credential hash (`/api/send`, `/api/schedule`, `/push` `device_keys`, MCP send tools, [re-alerts](#re-alerts)) or per device key (Bark device routes).
- **Failed auth (`429`):** 10 req/min per client IP (`CF-Connecting-IP`) across bad master keys, tokens, cookies, device secrets, unknown Bark device keys, and invalid credentials on `/api/subscribe`.

## CORS

Only `POST /api/send`, `POST /api/schedule`, `GET /api/vapid-key`, `GET /api/version`, and `GET /api/questions/*` send CORS headers (`*`, no credentials, or `CORS_ORIGINS` allow-list). Admin, device, session, token, and Bark routes send none.

## Bark-compatible endpoints

Compatible with [Bark](https://github.com/Finb/Bark) clients using your domain and device key:

```bash
curl "https://push.example.com/<deviceKey>/Title/Body?group=vip&url=https://example.com"
curl -X POST "https://push.example.com/<deviceKey>" -H "Content-Type: application/json" -d '{"title":"Title","body":"Body"}'
curl -X POST "https://push.example.com/push" -H "Content-Type: application/json" -d '{"device_key":"<deviceKey>","title":"Title","body":"Body"}'
```

- Paths: `/:key/:body`, `/:key/:title/:body`, `/:key/:title/:subtitle/:body`, `POST /push` (`device_key` or Bearer-scoped `device_keys`).
- Params: `title`, `subtitle`, `body`, `markdown`, `url`, `group`, `icon`, `image`, `badge`, `level` (`active`/`timeSensitive`/`passive`/`critical`), `copy`, `action`, `sound`\*, `call`\*, `volume`\*, `ciphertext`, `iv`, `isArchive` (`1`/`true`/`0`/`false`, default archived), `ttl`, `id`, `delete`, `retry`, `expire` ([re-alerts](#re-alerts)), `device_key`, `device_keys`.
- Response: `{"code":200,"message":"success","timestamp":…,"data":{…}}`. Empty title/subtitle/body defaults to `Empty Message`.
- \*`sound`/`call`/`volume` are accepted and ignored (Web Push limitation; see [Platform notes](platforms.md)).

## Webhook templates

Add `?template=<name>` to `POST /:deviceKey` (device key in URL) or `POST /api/send` (`send` token + query `toGroup`, `userId`, or `deviceKeys=a,b`):

| Template | Maps | Notes |
| --- | --- | --- |
| `github` | `X-GitHub-Event` (`push`, `create`, `delete`, `pull_request`, `issues`, `issue_comment`, `release`, `workflow_run`, `workflow_job`, `star`, `ping`, fallback summary) | JSON or form `payload`. In-place `id` per PR/issue/release/run/job. Failures → `timeSensitive`; noise (labels/edits/in-progress/passing jobs) → `passive`. Group `github` |
| `alertmanager` | Alertmanager webhook | `[FIRING:N] alertname` + alert summaries; firing is `timeSensitive`, resolved replaces firing via `id`. Group `alerts` |
| `grafana` | Grafana webhook | Same as `alertmanager` with Grafana title & panel/dashboard link |
| `slack` | Slack `text`, `attachments`, Block Kit `blocks` | First header/attachment title → title; mrkdwn → Markdown; red/`danger` → `timeSensitive`. Group `slack` |
| `discord` | Discord `content` & `embeds` (JSON or multipart `payload_json`) | First embed title → title; red color → `timeSensitive`. Group `discord` |
| `custom` | Any JSON object | Uses query placeholders; falls back to pretty JSON body. Group `webhook` |

Query message params (`title`, `body`, `group`, `level`, `url`, `id`, …) override template output and expand `{{dot.path}}` placeholders (e.g. `?template=custom&title={{name}}&body={{text}}`). Webhook body fields never set message params directly.

## ntfy-style publishing

Point [ntfy](https://ntfy.sh) integrations (`*arr`, Watchtower, Uptime Kuma, Home Assistant, Apprise) to your URL with topic = device key (publishing only):

```bash
curl -H "Title: Backup" -H "Priority: high" -H "Tags: warning" -d "nightly backup failed" "https://push.example.com/<deviceKey>"
curl -X POST https://push.example.com/ -H "Content-Type: application/json" -d '{"topic":"<deviceKey>","title":"Backup","message":"failed","priority":4,"tags":["warning"]}'
```

Maps: body/`Message` → `body` (empty → `"triggered"`); `Title`/`X-Title` (RFC 2047 decoded) → `title`; `Priority` 1–2/`min`-`low` → `passive`, 3 → `active`, 4 → `timeSensitive`, 5/`urgent` → `critical`; emoji `Tags` prefix title; `Click`/`view` action → `url`; `Icon`/`Attach` → `icon`/`image`; `Markdown: yes` / `text/markdown` → Markdown. Bark query params (`group`, `level`, `id`, `ttl`, `retry`, `expire`) also apply.

## JSON API

See the table for required scopes. The example omits a target and broadcasts to all enabled devices with an instance token. To test one device, add `"deviceKeys":["<deviceKey>"]` to the JSON.

```bash
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'
```

| Endpoint | Scope | Description |
| --- | --- | --- |
| `POST /api/send` · `POST /api/schedule` | `send` | Deliver now or queue for later. See [Targets and timing](#targets-and-timing). Needs `title`, `subtitle`, `body`, `markdown`, or `ciphertext` (or `delete:true, id`); also accepts [event metadata](events.md) |
| `GET /api/questions/:id` (`?wait=0..60`) | `send` | Read/long-poll question state (`choices`, `answer`, `answeredAt`, `answeredBy`, `deadlineAt`, `expired`, `verified`). Only asker or `admin` token may read (`404` otherwise) |
| `GET /api/scheduled` (`?status=&limit=&cursor=`) · `DELETE /api/scheduled/:id` | `read` · `admin` | List scheduled pushes (latest first) / cancel `pending` |
| `GET /api/devices` | `read` | List devices (`groups`, `group`, `approval: active\|pending\|disabled`, legacy `pending`/`disabled`) |
| `PATCH /api/devices/:id` · `DELETE /api/devices/:id` · `POST /api/devices/:id/rotate-key` | `admin` | Update (`name`, `groups`, `mutedGroups`, `disabled`), delete, or rotate `deviceKey` |
| `POST /api/devices/bulk` | `admin` | Bulk action (`approve`, `disable`, `delete`, `addToGroup` + `group`) on ≤500 `ids` → `{changed, missing}` |
| `GET/POST /api/groups` · `PATCH/DELETE /api/groups/:id` | `admin` | Manage device groups (`{id, name, isDefault, deviceCount, createdAt}`) |
| `GET /api/messages` · `GET /api/messages/:id` | `read` | List/read archived messages (`?group=&q=&since=&until=&limit=&cursor=` + [event filters](events.md)) |
| `POST /api/messages/:id/read` · `POST /api/messages/read-all` · `DELETE /api/messages/:id` | `admin` | Mark read / delete |
| `GET/POST /api/silences` · `DELETE /api/silences/:id` | `admin` | Instance-wide event silence rules |
| `GET /api/logs` (`?status=&device=&since=&until=&limit=&cursor=`) | `read` | Delivery logs (max `limit` 500, default 100) |
| `GET /api/admin/stats` | `read` | Device counts, 24h delivery stats, `questionClosures` aggregates |
| `GET /api/vapid-key` · `POST /api/subscribe` · `GET /api/version` | public | VAPID key, device registration, `{version, commit}` |

### Targets and timing

- The first applicable target wins in this order: nonempty `deviceKeys` array, `toGroup` device group name, then `userId` (a device registration label distinct from account `ownerId`). Targets do not intersect. `group` only categorizes the message.
- Ordinary notifications without targets reach every enabled device in scope. Empty selectors are rejected. In accounts mode, only a personal token can filter by the self-reported `userId` label.
- Questions require one device key or a personal token. To invite a group or multiple keys, explicitly set `allowMultiple: true` (`allow_multiple: true` in MCP). The first valid answer wins. Never use `userId` or the display `group` to select an approver.
- The sender and recipient identities scope replacement and deletion. Ordinary notifications cannot replace questions. The original credential may withdraw a pending question via `POST /api/questions/:id/cancel`. Withdrawal expires it immediately.
- Scheduled sends and reminders retain the initial recipient identities. A new member cannot receive queued content. Revocation or expiry of the originating token stops deferred sends on the next check.
- Use an ISO 8601 timestamp with a time zone, Unix seconds or milliseconds for `scheduledAt`. The `/api/send` endpoint queues only times more than one second ahead. Invalid times can send immediately. Use `/api/schedule` to require a schedule. Past times run at the next Cron check.
- Immediate responses count matched devices in `total`, push service acceptances in `sent`, failures in `failed` and skips in `skipped`. Queued requests return `scheduled: true` and a task `id` for canceling a pending task.

### Device API

Uses `Authorization: Device <deviceSecret>` (never tokens/master/admin session). Any authenticated device request updates `lastSeenAt` at most once/hour; inactive devices are pruned after `DEVICE_INACTIVE_DAYS` (default 30, `0` disables).

| Endpoint | Description |
| --- | --- |
| `GET /api/me` · `PATCH /api/me` | Own device metadata; `PATCH` allows only `name` and `mutedGroups` |
| `PUT /api/me/subscription` | Repair this device with `{ previousHash, endpoint, keys: { p256dh, auth } }`. Use the top-level `subscriptionHash` from `GET /api/me` (SHA-256 hex of UTF-8 `JSON.stringify([endpoint, p256dh, auth])`). For automatic recovery add `recovery: true` to require active approval. Returns 204 on success or 409 on a stale snapshot, conflicting endpoint or inactive recovery target. Recheck before retrying. |
| `POST /api/me/seen` | Heartbeat (`204`, called by service worker at most hourly) |
| `GET /api/me/messages` (`?group=&limit=&cursor=&open=&facets=`) · `GET /api/me/summary` | Device's visible inbox (`open=1` for unanswered questions; `facets=0` skips `groups`/`unread`) or summary only |
| `GET /api/me/messages/:id` · `POST .../read` · `POST .../unread` · `POST /api/me/messages/read-all` · `DELETE /api/me/messages/:id` | Read detail, per-device read state, or hide locally |
| `POST /api/me/messages/:id/answer` · `POST .../answer/challenge` | Answer question (`{choice}` or `{text}` + optional WebAuthn `assertion`); first wins (`409` duplicate, `410` expired) |

Pending/disabled devices get empty inboxes; use `approval` (`active`/`pending`/`disabled`) to distinguish states.

In multi-user mode, `/api/me/summary`, `/api/me/messages` and its subpaths also require the device owner’s app session. Sign in on `401 sign_in_required` and check device ownership on `403 claim_required`. The device secret alone is sufficient for `GET /api/me`.

### Questions

For example, send `{"deviceKeys":["<deviceKey>"],"body":"Release v2?","choices":["Hold","Release"],"requirePasskey":["Release"]}`. Check the exact answer and `verified: true` before releasing. Never retry with weaker protection.

Include `choices` (2–4 labels, array or CSV) and/or `"allowText": true` (max 1000 chars) on any send (`answerWithin`: 60–604800 s, default 24h). Answering or expiring sets `closed_at` in D1 and enqueues durable `question_closures` tasks for other eligible recipients (passive `question-closed` tag `q-<messageId>`, 120-char preview, excluding answering device, without adding inbox/unread/sent logs). Eligibility requires both a visible `sent` inbox row and a current-subscription `sent`/`realert` receipt under the same identity.

#### High-risk answers (passkeys)

Set `requirePasskey` (`true` or list of protected choices): protected answers require `POST /api/me/messages/:id/answer/challenge` → WebAuthn assertion → `POST /api/me/messages/:id/answer` (`403 passkey_required` otherwise). Fails with `409 passkey_not_enrolled` if no target owner has a passkey. `GET /api/questions/:id` reports `verified: true`.

The dashboard lists passkeys with `GET /api/admin/passkeys` and removes one with `DELETE /api/admin/passkeys/:id`. Enroll with `POST /api/admin/passkeys/register/options` followed by `POST /api/admin/passkeys/register`. API tokens cannot enroll passkeys. In multi-user mode, sign in with an administrator account.

### Closure diagnostics

`GET /api/admin/stats` includes `questionClosures`: retained row counts by `states` (`pending`, `leased`, `retry`, `delivered`, `permanent_failed`, `canceled`) and `reasons` (`accepted`, `transport`, `provider_5xx`, `rate_limited`, `provider_4xx`, `subscription_gone`, `configuration`, `ineligible`, `no_recipients`, `attempts_exhausted`, `age_exhausted`, `retry_after_expiry`), plus `due`, `oldestDueAgeSeconds`, `maxAttempts: 8`, `maxAgeSeconds: 86400`, `leaseSeconds: 120`, `retentionSeconds: 604800`. See [Deployment](deployment.md#question-closure-recovery).

### Re-alerts

On `level: "critical"`, `retry` (≥60 s) + `expire` (default 3600 s, max 10800 s, capped by `ttl`) re-pushes via the per-minute cron using the same notification `id` (logged as `realert`, or `sent` for devices missing the initial push) until acknowledged (opened/tapped, answered, marked read, hidden, deleted, replaced, or question deadline). Counts against sender's [send limit](#rate-limits); muted groups stay muted. Always archived.

### Delivery behaviour

- **Payload cap:** Web Push limit ~4 KB → JSON capped at 3000 bytes (drops `copy`, truncates `body` → `subtitle` → `title` on code points). Full text stays in archive. Oversize encrypted payloads fail with `413` before archiving/scheduling.
- **Retries & cleanup:** 5xx/network retries once; 429 retries once if `Retry-After ≤ 2s`; 404/410 deletes device; 403 logs `VAPID rejected`. Scheduled statuses: `pending`, `sending` (>10 min stale → `failed`), `sent`, `failed`, `canceled`.
- **Retention:** Hourly cron prunes finished scheduled pushes and non-inbox/orphaned logs older than `RETENTION_DAYS` (default 30; `0` keeps all).

### Device groups

New devices join `default` (id 1); client-sent `group`/`tags` on `/api/subscribe` are ignored. `toGroup` targets a group by name. `GET/POST /api/groups` and `PATCH/DELETE /api/groups/:id` manage groups (`default` can be renamed, not deleted); `PATCH /api/devices/:id` sets `groups: [...]` (or legacy `group`). Responses expose sorted `groups` + `group: groups[0] ?? ""`.

### Device registration

Existing subscriptions require the matching device secret or install cookie. Only an admin can recover a legacy row that has no secret without installation proof. In accounts mode, updating an owned device also requires the owner's session. When `GET /api/me` reports `needsActivation`, call the claim endpoint as the owner to enable delivery. Switching accounts requires confirmation to revoke an active registration. Unsubscribe, obtain a fresh subscription, and register with `expectedAccountId`. Revocation invalidates the old credentials. Approval notifications direct users to the app. Reading and answering require the recipient account and matching device identity.

`POST /api/subscribe` (`{endpoint, keys:{p256dh,auth}, userId?, name?, platform?, deviceSecret?, expectedAccountId?}`) matches by `endpoint`, `deviceSecret`, or `bb.install` cookie—never by `deviceKey` or `userId`. A new device is approved immediately if the app user is signed in, it is the first device, `OPEN_REGISTRATION=true`, or valid `admin` credentials are supplied; otherwise `pending` (invalid credentials count against `AUTH_LIMITER`). Returns `{success, id, deviceKey, group, userId, approval, pending, deviceSecret?}`.

## User accounts

Active only when `AUTH_MODE=accounts` ([Deployment](deployment.md#user-accounts-workers-paid)); otherwise `404` (except `GET /api/account/mode`). Protected by `ACCOUNT_LIMITER`, `AUTH_LIMITER`, and same-origin CSRF checks.

- **Better Auth (`/api/auth/*`):** `sign-in/email`, `get-session`, `sign-out`, `change-password`, `list-sessions`, `revoke-session(s)`, `revoke-other-sessions`.
- **Accounts:** `GET /api/account/mode`, `POST /api/account/bootstrap` (`masterKey`, `email`, `name`, `password`), `POST /api/account/admin-session`, `POST /api/account/invite/{lookup,redeem}`, `POST /api/account/password-reset{/request,/lookup,}` (10–256 char passwords; fragment tokens; atomic password reset).
- **Self-service devices & tokens:** `GET /api/account/devices`, `POST /api/account/devices/claim` (requires `Authorization: Device <secret>` + `expectedAccountId`, `expectedDeviceId`, `expectedClaimVersion`, `releaseForReplacement: true` only for retirement; `409` on mismatch), `PATCH/DELETE /api/account/devices/:id`, `GET/POST/DELETE /api/account/tokens` (personal `send` tokens scoped to owner's devices), `GET/POST/DELETE /api/account/passkeys*`.
- **Admin:** `GET/PATCH/DELETE /api/admin/users*`, `POST/DELETE /api/admin/invites*`, `POST /api/admin/users/:id/reset`. `GET /api/devices` adds `owner`. Ownership cannot be edited.

## MCP

Streamable HTTP at `POST /mcp` with Bearer token (`Authorization: Bearer <token>`):
- `send` scope: `send_notification`, `schedule_notification`, `ask_human` (default `Deny`/`Approve`, `wait_seconds` 120/max 300, `deadline_seconds` 3600, `allow_text`, `require_passkey`), `get_answer`.
- `read` scope: `list_scheduled`, `list_devices`, `list_messages`, `search_messages`, `get_message`, `get_message_group`.

## End-to-end encryption

Save the shared key under **Settings → Encryption key** on the receiving device. This AES-128-CBC example needs a 16-byte UTF-8 key. Set `BIUBIUBIU_KEY` to that same text and `DEVICE_KEY` to the receiving device key. Replace the example host. The script uses OpenSSL and xxd. It generates a fresh 16-byte IV per message and sends it as 32 hexadecimal characters. Only the ciphertext is Base64-encoded.

```bash
iv=$(openssl rand -hex 16)
ciphertext=$(printf '%s' '{"body":"secret"}' |
  openssl enc -aes-128-cbc -K "$(printf '%s' "${BIUBIUBIU_KEY:?}" | xxd -p -c 32)" -iv "$iv" -a -A)
curl --fail-with-body https://push.example.com/push \
  --data-urlencode "device_key=${DEVICE_KEY:?}" \
  --data-urlencode "ciphertext=$ciphertext" --data-urlencode "iv=$iv"
```
