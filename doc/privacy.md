# Privacy and data flow

Each self-hosted instance runs in its operator’s Cloudflare account. The operator controls the Worker, its D1 database, logging and backups. Ask the operator of the instance you use about access or deletion.

## Optional web installer

The [installer](web-installer.md) uses Cloudflare OAuth. The tab keeps the account ID, instance name, build, action, selected sign-in mode for new installations, language, expiry, state and PKCE verifier in session storage across the redirect. It consumes these on return and rejects stale state after ten minutes. The site Worker receives the code and verifier on confirmation and uses the access token in memory for this request. No offline scope is requested. The new master key is generated in your browser and passes through the site Worker once to become a secret on your Worker. Copying it places it on your clipboard. Updates inherit the existing secret.

The installer does not log credentials or store them in a site database. Cloudflare processes the requests and may retain request metadata. The installer does not load site analytics. You can [revoke access](https://dash.cloudflare.com/?to=/profile/access-management/authorization) independently of deleting your Worker and D1 database.

## Who can read a notification?

The Worker receives messages from scripts, webhooks and agents. By default it can read the content and archives it in D1. It encrypts each Web Push payload for the recipient’s browser and sends it through that browser’s push service. The service sees the subscription endpoint and delivery timing.

For sensitive content, [encrypt the message before sending](api.md#end-to-end-encryption). Send only ciphertext and the IV for the private fields. The receiving browser stores the shared key in IndexedDB and decrypts locally. The Worker still sees routing information, group, priority, timing and anything sent outside the ciphertext.

**Question answers are visible to the server.** D1 records the answer, time and answering device name. The asker can retrieve the answer, and other eligible recipient devices can receive an answer preview and device name. Passkeys confirm answers without hiding them.

Prefer [POST with a bearer token](api.md#authentication). Device keys and text embedded in URLs can appear in browser history, shell history or request logs.

## What is stored?

- **Browser:** Device credentials, preferences and registration data live in browser storage. The latest push diagnostic stores only a status code and timestamp locally, overwritten by the next event. A random `bb.install` cookie helps reconnect a reinstalled app to its device record. D1 stores a hash of this cookie.
- **Instance:** D1 stores device keys, subscription endpoints and keys, device names, groups, activity timestamps, API token hashes and any queued payloads. Unless supplied as a Worker secret, the automatically generated VAPID signing key also lives in D1. Keep database exports private. Delivery logs can include device names, message titles, timestamps, read status and push service errors.
- **Optional accounts:** D1 also stores names, email addresses, password hashes, invitations and sessions. Session records can include IP addresses and user agents. If email delivery is enabled, Cloudflare Email Service handles invites and password resets. Passkey enrollment stores public keys and credential metadata in D1.

## Retention and deletion

| Data | Default behavior |
|---|---|
| Archived messages | No automatic expiry unless the sender sets a positive `ttl` in seconds. Hourly cleanup deletes expired messages. A question deadline closes the question but keeps its history. |
| Delivery logs and finished scheduled sends | Hourly cleanup prunes records older than 30 days. Logs that support an unexpired archived inbox item remain while the archive needs them. |
| Inactive devices | Hourly cleanup removes devices after 30 days of inactivity. |

[Configure](deployment.md) the last two windows with `RETENTION_DAYS` and `DEVICE_INACTIVE_DAYS` respectively. Setting either to `0` disables that cleanup.

For ordinary sends, `isArchive: false` skips the message archive but still allows delivery logs. Questions, re-alerts and silenced events are always archived. Removing an item from a device inbox only hides it there. Admins can delete the archived message with `DELETE /api/messages/:id`. A title may remain in delivery logs after deletion. Backups and infrastructure logs have separate retention settings.

## Other connections

Opening **Admin → Settings** asks GitHub’s public API for the latest release directly from the browser. Remote notification images and links can contact their hosts when loaded or opened.

The separate [project website](https://biubiubiu.app) can load Google Analytics or Tag Manager when configured at build time. Those scripts are not included in the self-hosted app.
