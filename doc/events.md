# Developer events

[← Back to README](../README.md)

Events are ordinary biubiubiu messages with optional structured context (`0016_event_metadata.sql`).

## Send an event

```bash
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <SEND_TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Build failed","body":"Checkout test failed","source":"github-actions","severity":"error","fingerprint":"checkout-test","group":"my-app","data":{"run":42,"branch":"main"}}'
```

| Field | Meaning | Limit |
| --- | --- | --- |
| `source` | Sender/app label (not a trust boundary) | ≤100 code points, trimmed |
| `severity` | `info`, `success`, `warning`, `error`, `critical` | Exact lowercase (separate from notification `level`) |
| `fingerprint` | Repeat-grouping key | ≤200 code points, trimmed |
| `data` | Structured JSON object (archived only; returned as JSON string) | ≤16 KiB UTF-8, ≤64 nesting levels |

## Repeats versus replacement

- Same `fingerprint` (+ owner namespace + `source`) keeps every occurrence and can collapse into one summary row (`aggregation: {count, first_seen, last_seen}`). Questions and encrypted messages are never aggregated.
- Same `id` replaces the previous notification and archive row in place.

## Query events

`GET /api/messages` (`read`) and `GET /api/me/messages` (device secret plus the owner’s app session in multi-user mode) accept:
- `source`, `severity`, `fingerprint` (exact), `silenced=true|false`, `grouped=true|false`, `occurrencesOf=<messageId>`
- `group`, `q` (case-insensitive substring over title/subtitle/body/source/fingerprint/data; `%` and `_` are literal; FTS5 trigram accelerated for ≥3 chars), `since` (inclusive ms), `until` (exclusive ms), `limit`, `cursor`, `before`
- `open=1` on `/api/me/messages` (unanswered, unexpired questions including text-only)

MCP (`read` scope): `search_messages`, `get_message`, `get_message_group`, `list_messages`.

## Silence noisy events

Admins manage instance-wide rules in **Dashboard → Settings** or `/api/silences` (`GET`, `POST` → `201`, `DELETE /:id`; max 100 rules):

```json
{"field":"fingerprint","value":"checkout-test","source":"github-actions"}
```

`field` is `source`, `fingerprint`, or `severity` (exact case-sensitive match after trim; optional `source` filter). Matches suppress push delivery (including scheduled & future re-alerts), force archiving, and log `skipped` with `silence:<ruleId>` while staying visible in recipients' inboxes. Questions and encrypted messages bypass silences (device group mutes still apply).

## Privacy and limits

`data` keys matching `password`, `password_confirmation`, `secret`, `token`, `access_token`, `refresh_token`, `api_key`, `authorization`, `cookie`, `set-cookie`, `private_key` (case-insensitive, `-` = `_`) are recursively replaced with `[REDACTED]`. Free-text fields are not scrubbed. When `ciphertext` is set, plaintext event metadata is discarded.
