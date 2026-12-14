# Deployment

[← Back to README](../README.md)

## Deploying to Cloudflare

Both options run biubiubiu in your own Cloudflare account on Workers and D1.

- **Standard setup** — [Open the web installer](https://biubiubiu.app/deploy/). No Git account or local Node.js required.
- **Custom code or contributions** — [Deploy from a GitHub fork](#manually) with Git and Node.js 24.22+ (24.x). This also works if the installer is private or unavailable.

### Web installer

Enable workers.dev under **Workers & Pages**. In the [installer](https://biubiubiu.app/deploy/), enter your Account ID, authorize that account and save the generated `MASTER_KEY` before confirming. Open the published URL and sign in at `/admin`.

To update an installer-created instance, back up D1 and choose **Update an installation**. See [setup and recovery](web-installer.md).

### Manually

[Fork biubiubiu](https://github.com/chada/biubiubiu/fork) on GitHub to keep a link to upstream. Forking alone does not deploy the app. Clone your fork, replacing `YOUR-USERNAME` below. If you already have a checkout, start at `npm ci`.

```bash
git clone https://github.com/YOUR-USERNAME/biubiubiu.git
cd biubiubiu
npm ci
npx wrangler login
npx cf login
npx wrangler d1 create biubiubiu-db
```

Copy `wrangler.jsonc` to `wrangler.local.jsonc` if you don't have a local config yet.
Choose your Worker's `name` and add the returned `database_id` to the `DB` binding.
Use the project wrapper below so the secret, migrations and build target the same configuration.
Generate a separate `MASTER_KEY` (for example with `openssl rand -base64 32`), save it in a password manager and paste it when prompted.

```bash
node scripts/wrangler.mjs secret put MASTER_KEY
npm run deploy
```

Open the Worker URL printed by cf and sign in at `/admin` with your key. For updates, [back up D1](#versions-and-updating), sync your fork with upstream, pull the changes locally and redeploy. See [Contributing](../CONTRIBUTING.md) to send changes upstream.

### Keeping your settings out of git

`wrangler.local.jsonc` is gitignored and used automatically by `dev`, `build`, `db:migrate` and `deploy`. For extra environments, copy to e.g. `wrangler.demo.local.jsonc` and pass `BIUBIUBIU_CONFIG=wrangler.demo.local.jsonc`.

### Cloudflare Vite plugin 2

Use Node.js 24.22 or later in the 24.x line. The other supported ranges are in `package.json`.
For existing checkouts, run `npm ci` and `npx cf login` before the first upgrade.
Check that both CLIs target the same Cloudflare account. In CI, set
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` for both commands.

Keep your Wrangler JSONC file. `cloudflare.config.ts` translates its Worker settings for Vite.
An explicit `BIUBIUBIU_CONFIG` takes priority over `wrangler.local.jsonc`, then `wrangler.jsonc`.
The adapter accepts the project template, routes, domains, variables, email restrictions and
the QuestionWaiter v1 migration. It rejects unknown fields so you can review custom settings
before deploying. Restart the dev server after editing JSONC.

To check a build without applying migrations or uploading code, run
`npm run build` followed by `npx cf deploy --prebuilt --dry-run`.
`npm run deploy` builds into `.cloudflare/output`, applies D1 migrations with Wrangler and
publishes the prebuilt Worker with cf. Keep using `node scripts/wrangler.mjs` for D1 and secrets.
The separate marketing site still uses Wrangler. Its installer only packages a production
build made from the checked-in `wrangler.jsonc` via `npm run site:prepare`.

### Versions and updating

Check your running version in **Settings** or with `curl https://push.example.com/api/version`.
Review the [changelog](../CHANGELOG.md) and choose a [release](https://github.com/chada/biubiubiu/releases).
Before migrating, export the database using the same Wrangler configuration as your deployment.

```bash
node scripts/wrangler.mjs d1 export DB --remote --output backup.sql
```

Verify the export and move it to secure storage outside the checkout. It can contain messages,
push subscriptions and signing keys. See [Privacy](privacy.md). Then check out the release tag,
run `npm ci` and deploy with `npm run deploy`.

### Upgrade notes

- **`0019_perf_indexes_fts.sql`**: adds `messages_fts` (FTS5 trigram + triggers + historical backfill) and partial index `idx_push_logs_inbox`.
- **`0018_question_closure_outbox.sql`**: adds `question_closures`, `devices.notification_version` / `notification_identity`, `push_logs` snapshot columns, and closure triggers (preserve these and `0017` triggers when running `drizzle-kit generate`). No historical closed questions are backfilled. Back up, apply migrations, and deploy matching Worker together.
- **`0017`**: adds `devices.claim_version` + trigger and requires confirmed `expectedAccountId`, `expectedDeviceId`, `expectedClaimVersion` on claims/transfers (`409` otherwise).
- **`0007`**: turns `groups` into admin-managed many-to-many memberships (`default` always id 1; irreversible without backup).
- **`0006`**: adds Better Auth + `invites` tables (generated via Drizzle Kit from `workers/db/schema.ts`).
- **`0002`–`0005`**: device secret, inbox, `api_tokens`, `settings`.

## Local development

Requires Node.js 24.22+ (24.x).

```bash
npm install
npm run setup        # writes .dev.vars (MASTER_KEY + VAPID keys) if missing
npm run db:migrate:local
npm run dev          # http://localhost:5173
npm test             # Vitest (Workers runtime + D1 + client)
```

## Secrets

| Name | Required | Description |
| --- | --- | --- |
| `MASTER_KEY` | yes | Bootstrap admin key (dashboard login + token creation); rotating invalidates all sessions |
| `VAPID_PUBLIC_KEY` | no | Base64url uncompressed P-256 public key ([VAPID keys](#vapid-keys)) |
| `VAPID_PRIVATE_KEY` | no | Base64url raw 32-byte scalar or JWK JSON string |
| `ADMIN_CONTACT` | recommended | `mailto:you@example.com` sent in VAPID requests (default `mailto:admin@example.com`) |
| `OPEN_REGISTRATION` | no | `true` auto-approves all new devices |
| `RETENTION_DAYS` | no | Retention for non-inbox logs & finished scheduled rows (default `30`; `0` keeps all) |
| `DEVICE_INACTIVE_DAYS` | no | Prune devices silent for N days (default `30`; `0` disables) |
| `CORS_ORIGINS` | no | Comma-separated allowed origins for public send/vapid/version/questions endpoints (default `*`) |
| `AUTH_MODE` | no | `accounts` enables [user accounts](#user-accounts-workers-paid) (Workers Paid); unset = master mode |
| `PASSWORD_ITERATIONS` | no | Accounts mode: PBKDF2 iterations for new hashes (default/max `100000`) |
| `EMAIL_FROM` | no | Accounts mode: sender address on an Email Sending domain (requires `EMAIL` binding) |

Run `npm run setup` to create `.dev.vars` locally. Running it again leaves the file unchanged. Generate a separate production key (for example with `openssl rand -base64 32`) and store it in a password manager.

### VAPID keys

Keep development and production keys separate. The keys in `test/fixtures.ts` are public
test data. Never use them for real subscriptions.

If `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` are unset, the Worker generates a P-256 pair on first use and persists it in D1 `settings`. Setting both secrets (e.g., from `npx web-push generate-vapid-keys`) overrides D1. Never rotate VAPID keys in place without expecting all devices to re-subscribe.

## API tokens

Use `MASTER_KEY` only to sign in to `/admin` and create scoped tokens (`send`, `read`, `admin`) under **API tokens** ([API reference](api.md#api-tokens-and-scopes)).

## Rate limiting

`wrangler.jsonc` configures four [Workers Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) bindings (`namespace_id` `4101`–`4104`; adjust if colliding in your account):

| Binding | Limit | Key | Applies to |
| --- | --- | --- | --- |
| `AUTH_LIMITER` | 10 / 60 s | `CF-Connecting-IP` | Failed credential checks |
| `SEND_LIMITER` | 60 / 60 s (`RATE_LIMIT_PER_MINUTE`) | Credential SHA-256 or Bark device key | Sends (`workers/auth.ts` constant must match) |
| `ACCOUNT_LIMITER` | 10 / 60 s | Client IP + email SHA-256 | Accounts mode: sign-in, password change, bootstrap, invites, resets |
| `RECOVERY_LIMITER` | 3 / 60 s | Email SHA-256 | Accounts mode: password-reset requests |

## Answer wake-ups

`wrangler.jsonc` binds the SQLite-backed `QuestionWaiter` Durable Object (`QUESTION_WAITER`, included on the free plan) so `ask_human` / `get_answer` / `GET /api/questions/:id?wait=` wake immediately upon answer, with a 30s safety re-read. Without the binding (e.g. omitted from `wrangler.local.jsonc`), it falls back to 1.5s D1 polling.

## Device approval

New devices start **pending** until approved in **Devices**, unless:
- subscribed from an admin-signed-in browser,
- it is the first device on the server, or
- `OPEN_REGISTRATION=true`.

## User accounts (Workers Paid)

Set `AUTH_MODE=accounts` to share one server across users (invites, email+password sign-in, per-user devices/inboxes, personal `send` tokens; sending never requires login).

1. Ensure `ACCOUNT_LIMITER` and `RECOVERY_LIMITER` exist in your wrangler config.
2. Add `"vars": { "AUTH_MODE": "accounts" }` to `wrangler.local.jsonc` (or Worker dashboard variables, not both) and run `npm run deploy`.
3. Open `/admin`, enter `MASTER_KEY` once, and create the first admin (all existing devices are assigned to them).
4. Invite members from **Users** (48h link + `XXXX-XXXX` code; on iOS, open `/join` inside the Home Screen PWA and type the code).

### Password hashing and the paid plan

PBKDF2-SHA256 at 100,000 iterations uses ~20 ms CPU per sign-in (~25 ms total), exceeding the Workers Free 10 ms CPU limit, so **accounts mode requires Workers Paid**. Master mode stays free-plan compatible. `PASSWORD_ITERATIONS` adjusts new hashes only (existing hashes record their own iteration count).

### Sessions and the master key

App sessions last 90 days (sliding); dashboard sessions last 12 hours and are separate from app sessions. `MASTER_KEY` remains valid for Bearer auth and recovery sign-in (**Use the master key instead**); rotating `MASTER_KEY` signs out every account.

### Password resets

**Forgot password?** pushes a 30-minute reset link/code to the user's own devices (and emails if configured). Admins can issue a 24-hour reset under **Users → Reset password**. Resets revoke all sessions.

### Email (optional)

Without email, invites and resets work via links/codes. To enable [Cloudflare Email Service](https://developers.cloudflare.com/email-service/) (Workers Paid):
1. `npx wrangler email sending enable example.com` and verify DNS (`npx wrangler email sending dns get example.com`).
2. Add `"send_email": [{ "name": "EMAIL" }]` and `"EMAIL_FROM": "push@example.com"` to your wrangler config.
3. Run `npm run deploy` and verify `"emailEnabled": true` on `GET /api/account/mode`.

Set `AUTH_MODE=master` (or unset) to disable accounts mode without deleting data.

## Cron triggers

| Schedule | Job |
| --- | --- |
| `* * * * *` | Deliver due scheduled pushes and re-alerts; expire unanswered questions and process/retry `question_closures` |
| `17 * * * *` | Hourly cleanup (expired messages/logs/scheduled pushes/challenges, inactive devices, expired accounts/invites) |

### When an installed app stops receiving pushes

Before reopening the app, note the OS, browser, last successful notification time, device approval, last seen time and delivery status codes. Opening the app can refresh activity and repair a rotated subscription. Keep payloads, subscription URLs, keys and credentials out of reports.

- **Device missing.** A provider 404 or 410 removes the matching subscription version. A delayed failure for an older version cannot remove the replacement. Hourly cleanup also removes devices after 30 days of inactivity by default (`DEVICE_INACTIVE_DAYS`). Check the configured interval and timestamps before attributing a disappearance to cleanup. A removed device needs registration and may need approval again.
- **Last seen.** Registration and authenticated device requests count as activity. The service worker tries to post a heartbeat when a push arrives, throttled to once per hour. It needs the device credential in IndexedDB and connectivity. There is no periodic wake-up. Cleanup uses last seen, falling back to updated then created time for older rows.
- **Device still present.** Check pending/disabled state, targeting and muted groups. A provider 2xx indicates acceptance only. Check OS notification settings and Focus. A 403 warrants checking VAPID configuration, while 429 and 5xx suggest throttling or service trouble.
- **Recovery.** Open the installed app online. On startup and return to the foreground it compares the current browser subscription with the server and repairs changed addresses or keys. This covers a missed [subscription change event](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/pushsubscriptionchange_event) or a failed background sync. If the browser lost the subscription but notification permission is still granted, the app attempts to restore it for the same active device using its stored credentials. The server must confirm the device and supply a subscription hash. A concurrent update counts as recovery only after the current device, approval and subscription match. Temporary failures get up to three retries after 5, 30 and 120 seconds while visible and online. Returning to the foreground or coming online resumes overdue retries. This cannot recover while the app remains closed. If automatic recovery fails, use Enable notifications. Restore blocked permission in settings first. On [iOS and iPadOS 16.4+](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/), use the Home Screen app and tap the button to request permission.

After an incident, check **Me → Last push diagnostic** for the latest local result and time. A missing subscription indicates a browser-side gap. Rejected credentials mean the device API returned 401. A subscription failure can require a user gesture, while a sync failure means the app could not reconcile with the server. Successful automatic recovery does not prove why the previous subscription disappeared.

### Question closure recovery

Closure tasks use D1 leases (`question-outbox.ts` constants):
- **Budgets:** 50 tasks/run, 6 concurrent fetches (20s abort), 8 max claims, 24h max age (`maxAgeSeconds: 86400`), 120s lease, backoff `30s * 2^(attempt-1)` capped at 1h (honors `Retry-After`), 7-day terminal retention (200 pruned/run).
- **Monitoring:** Check `GET /api/admin/stats` (`questionClosures`). `transport`, `provider_5xx`, `rate_limited` retry automatically; `configuration` indicates VAPID setup issues; `provider_4xx`/`subscription_gone`/`ineligible`/`no_recipients`/`attempts_exhausted`/`age_exhausted`/`retry_after_expiry` are terminal (never blindly replay; send a new question if needed).
- Structured logs emit `question_closures` counts (when non-zero) or `question_closure_processor` without secrets, endpoints, or payloads.
