# Developer events

[Back to README](../README.md)

Events are ordinary biubiubiu messages with optional context. Existing sends,
Bark `id` replacement, message groups and device targets keep their meanings.

## Upgrade

This feature requires migration `0016_event_metadata.sql`. Use the existing
deployment procedure, which applies D1 migrations before deploying the Worker.
The migration adds columns, indexes and a silence-rule table; it does not
replace existing message, question, passkey or re-alert tables. Old messages
have no event metadata and remain individually visible. Grouping is opt-in.

## Send an event

```bash
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <SEND_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Build failed",
    "body": "The checkout test failed on main.",
    "source": "github-actions",
    "severity": "error",
    "fingerprint": "checkout-test",
    "group": "my-app",
    "data": {"run": 42, "branch": "main", "exception": {"type": "AssertionError"}}
  }'
```

| Field | Meaning | Limit |
| --- | --- | --- |
| `source` | Sender/application label, not a credential or permission boundary | 100 Unicode code points, trimmed |
| `severity` | Business outcome: `info`, `success`, `warning`, `error`, `critical` | Exact lowercase value |
| `fingerprint` | Stable key for repeated occurrences of the same problem | 200 Unicode code points, trimmed |
| `data` | Structured JSON object kept with the archived message | 16 KiB of serialized UTF-8 JSON, before and after redaction |

`severity` does not change notification urgency. Continue using `level`
(`active`, `passive`, `timeSensitive`, `critical`) for delivery priority, subject
to platform limits. No severity threshold is implied by storing a severity.

Metadata is available through the JSON send/schedule API and MCP
`send_notification` / `schedule_notification`. It is archived on the server,
not included in the size-limited Web Push payload. Raw message API responses
return `data` as a JSON string (or null), like the existing `choices` field.
Excessively nested data (more than 64 levels) is rejected as well.

## Repeats versus replacement

Use the same `fingerprint` to keep every occurrence and optionally show one
summary row with its count, first-seen and last-seen times. Grouping uses the
sender's account namespace, source and fingerprint together. A source name is
only a label, so it cannot give an untrusted sender access to another account.

Use the existing `id` when only the latest state matters, such as build
progress. That replaces the previous notification and archive entry. Adding
a fingerprint does not disable this existing replacement behavior.

Grouping never suppresses pushes by itself. Questions and encrypted messages
are not aggregated. Group counts cover only visible, unexpired occurrences
matching the active filters, not the full history regardless of filters.

The admin message list supports source and severity filters, a silence filter
and repeat grouping. The device inbox can group repeats too. Open a repeat
group to inspect its individual occurrences.

## Query events

Existing `GET /api/messages` (read scope) and `GET /api/me/messages` (device
secret, plus the signed-in owner in accounts mode) accept:

- `source`, `severity`, `fingerprint`: exact metadata matches.
- `grouped=true`: collapse repeats; omit or use `false` for individual messages.
- `silenced=true` or `false`: filter by event-silence status.
- `occurrencesOf=<messageId>`: individual occurrences sharing the visible
  anchor's namespace, source and fingerprint.
- `group`, `q`, `since`, `until`, `limit`, `cursor`, `before`: message filters
  and pagination. `since` is inclusive and `until` is exclusive.
- `open=1` on the device inbox: only unanswered, unexpired questions, including
  text-only questions. The existing "Needs you" section keeps working.

`q` is a case-insensitive substring search over title, subtitle, body, source,
fingerprint and serialized data. Percent signs and underscores are literal,
not query wildcards. Time filters are Unix milliseconds.

The response retains `messages`, `nextCursor`, `groups` and `unread`. Grouped
rows additionally carry `aggregation: {count, first_seen, last_seen}`; times
are Unix milliseconds. Pass `nextCursor` back with the same filters. Grouping
does not mark every occurrence read when only its representative is opened.

```bash
curl 'https://push.example.com/api/messages?source=github-actions&severity=error&grouped=true' \
  -H 'Authorization: Bearer <READ_TOKEN>'
```

MCP adds `search_messages`, `get_message` and `get_message_group`. Search and
group tools return bounded summaries without structured data or ciphertext;
fetch the full record with `get_message` when needed. `list_messages` keeps its
existing full-message behavior and gains filters and cursor pagination.
All these tools require read scope. Personal send tokens do not gain global
read access.

## Silence noisy events

An administrator can manage rules in **Settings**, or through these endpoints:

| Endpoint | Scope | Result |
| --- | --- | --- |
| `GET /api/silences` | admin | `{success, rules}` |
| `POST /api/silences` | admin | `{success, rule}` with HTTP 201 |
| `DELETE /api/silences/:id` | admin | `{success}`; HTTP 404 if not found |

Example rule:

```json
{"field":"fingerprint","value":"checkout-test","source":"github-actions"}
```

Fields are `source`, `fingerprint` or `severity`. Values match exactly and
case-sensitively after trimming. Optional `source` narrows a rule to one
source; without it the rule applies across sources. Rules are instance-wide,
including sends from personal tokens, not private preferences for one user.
At most 100 rules can exist; duplicates are rejected.

A match stops push delivery, forces archiving even if `isArchive=false`, and
records a skipped delivery with a `silence:<ruleId>` reason for each intended
device. The event remains in those devices' inboxes and can be read or hidden
normally. Unrelated devices cannot see it. Ordinary failed deliveries and
existing group-muted messages do not become visible as a side effect.

Deleting a rule affects future sends only. It does not replay notifications or
change old events' `silenced` flags. There is no time-window throttling or
unsilence-and-repush action in this increment. Scheduled messages are checked
against the rules at delivery time, not when scheduled.

Questions, including text-only and passkey-protected ones, bypass event silences,
but existing per-device group mutes still
apply. Encrypted messages bypass these rules because their event metadata is
discarded, not available for server-side matching.

A critical event silenced at initial delivery does not start a re-alert job.
If a new rule matches an already repeating event, its next re-alert is skipped
and future repeats stop. The original event's silence flag is not rewritten.
Reading or acknowledging existing repeating events still cancels their repeats.

## Privacy and limits

The following keys in `data` are recursively replaced with `[REDACTED]`:
`password`, `password_confirmation`, `secret`, `token`, `access_token`,
`refresh_token`, `api_key`, `authorization`, `cookie`, `set-cookie`,
`private_key`. Matching is case-insensitive and treats hyphens and underscores
equally. Keys inside nested objects and arrays are covered.

This is key-based redaction, not secret detection. It does not scrub secrets
inside free text, titles, bodies, URLs, source labels or fingerprints. Do not
send sensitive information just because a redactor is present.

When `ciphertext` is supplied, all four new plaintext metadata fields are
discarded before storage or scheduling. Put sensitive context inside the
encrypted content instead. Server-side event search, grouping and silence
rules cannot inspect that encrypted context.
