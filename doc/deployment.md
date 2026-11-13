# Deployment

[← Back to README](../README.md)

biubiubiu is a single Cloudflare Worker (API + web app) backed by a D1
database. You need Node.js 22.22 or newer and a Cloudflare account.

## Local development

```bash
npm install
npm run setup        # writes .dev.vars (master key + VAPID keys) if it doesn't exist
npm run db:migrate:local
npm run dev          # http://localhost:5173
npm test             # vitest (Workers runtime + local D1)
```

## Secrets

| Name | Required | Description |
| --- | --- | --- |
| `MASTER_KEY` | yes | Bootstrap admin credential: signs in to the admin dashboard and creates API tokens. Rotating it signs out every admin browser |
| `VAPID_PUBLIC_KEY` | no | VAPID public key (base64url uncompressed P-256 point). See [VAPID keys](#vapid-keys) |
| `VAPID_PRIVATE_KEY` | no | VAPID private key: base64url raw key or a JWK JSON string |
| `ADMIN_CONTACT` | recommended | Contact sent to push services, e.g. `mailto:you@example.com` (defaults to `mailto:admin@example.com`) |
| `OPEN_REGISTRATION` | no | `true` approves every new device automatically (see below) |
| `RETENTION_DAYS` | no | Days to keep delivery logs and finished scheduled pushes; default `30`, `0` keeps them forever. Inbox entries stay as long as their message. See [retention](api.md#delivery-behaviour) |
| `DEVICE_INACTIVE_DAYS` | no | Days after which a device that has not contacted the server is deleted; default `30`, `0` keeps devices forever. See [last seen](api.md#device-api) |
| `CORS_ORIGINS` | no | Comma-separated origins allowed to call `/api/send`, `/api/schedule` and `/api/vapid-key` from a browser; unset means any origin (`*`). See [CORS](api.md#cors) |
| `AUTH_MODE` | no | `accounts` turns on [user accounts](#user-accounts-workers-paid) (Workers Paid). Unset (or `master`) keeps the master-key-only dashboard |
| `PASSWORD_ITERATIONS` | no | Accounts mode: PBKDF2 iterations for new password hashes. Default and maximum `100000`; see [password hashing](#password-hashing-and-the-paid-plan) |
| `EMAIL_FROM` | no | Accounts mode: sender address for invite and reset emails, on a domain onboarded to Email Sending. Needs the `EMAIL` binding; see [email](#email-optional) |

Generate a master key and VAPID key pair:

```bash
npm run setup
```

This writes `.dev.vars` if it doesn't exist yet (an existing file is left
alone and the new values are printed instead), and prints the
`npx wrangler secret put` commands for production.

Locally, the values live in `.dev.vars`. In production, set the master key with:

```bash
npx wrangler secret put MASTER_KEY
```

### VAPID keys

When neither VAPID secret is set, the Worker generates a key pair the first
time it needs one and keeps it in the D1 `settings` table, so a fresh
deployment needs no key setup. To use your own pair instead (for example, to
move existing subscribers to a new deployment), set both secrets:

```bash
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
```

Keys from `npx web-push generate-vapid-keys` also work: `VAPID_PRIVATE_KEY`
may be either the base64url private key or a JWK JSON string. Keep the VAPID
keys stable: changing them (or switching between generated and configured
keys, or recreating the database) invalidates every existing subscription,
and all devices must subscribe again.

## API tokens

Use `MASTER_KEY` only to bootstrap. Sign in to the admin dashboard, open
**API tokens**, and create one token per script or integration with only the
scopes it needs (`send`, `read` or `admin`); see
[API tokens and scopes](api.md#api-tokens-and-scopes). A leaked token can be
revoked on its own, while a leaked `MASTER_KEY` means rotating it.

## Rate limiting

`wrangler.jsonc` declares two [Workers Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
bindings:

| Binding | Limit | Key | Applies to |
| --- | --- | --- | --- |
| `AUTH_LIMITER` | 10 / 60 s | Client IP (`CF-Connecting-IP`) | Failed credential checks only |
| `SEND_LIMITER` | 60 / 60 s (`RATE_LIMIT_PER_MINUTE`) | SHA-256 of the credential, or the Bark device key | Sends |
| `ACCOUNT_LIMITER` | 10 / 60 s | Client IP, and separately the email's SHA-256 | Accounts mode: every sign-in, password change, bootstrap, invite and reset attempt (each costs a password hash) |
| `RECOVERY_LIMITER` | 3 / 60 s | SHA-256 of the email | Accounts mode: password-reset requests, so nobody can flood a user's devices or inbox |

`namespace_id` is any positive integer that is unique within your Cloudflare
account; change `4101`–`4104` if another Worker already uses them. To change
a limit, edit `simple.limit` (the period may be `10` or `60` seconds) and, for
the send limit, `RATE_LIMIT_PER_MINUTE` in `workers/auth.ts` so error messages
match. If a binding is missing, requests are allowed and the Worker logs a
warning once.

## Answer wake-ups

Agents wait for a question's answer (`ask_human`, `get_answer`, or
`GET /api/questions/:id?wait=`) by holding the request open. `wrangler.jsonc`
binds a `QuestionWaiter` [Durable Object](https://developers.cloudflare.com/durable-objects/)
as `QUESTION_WAITER`, one per question. Each waiting call parks there, and the
answer wakes them all at once, so the agent gets the answer immediately and
D1 is re-read only every 30 seconds as a safety net. It uses SQLite-backed
Durable Objects, which the free plan includes.

If you keep your own `wrangler.local.jsonc`, copy the `durable_objects` and
`migrations` blocks into it. Without the binding, waiting calls fall back to
polling D1 every 1.5 seconds.

## Device approval

Anyone who opens the app can subscribe, so new devices start out **pending**
(disabled) and receive nothing until you approve them on the **Devices** page.
A device is approved immediately when:

- it subscribes from a browser that is signed in to the admin dashboard, or
- it is the very first device on the server, or
- `OPEN_REGISTRATION` is set to `true`.

## User accounts (Workers Paid)

By default, one person runs the server: the master key opens the dashboard and
anyone with the app can subscribe. Set `AUTH_MODE=accounts` to let several
people share one server, for example a household or a small team:

- People sign in with an **email and password**. There is no public sign-up:
  an admin **invites** each person, by email address.
- Each device belongs to the account that subscribed it. Members see only
  their own devices and inbox; admins see everything, as before.
- Members can create **personal send tokens** for their scripts and AI agents.
  These can only send, and only to that member's devices.
- **Sending never needs a login.** Device keys, API tokens, Bark URLs and MCP
  work exactly as before, and a signed-out device keeps receiving
  notifications. Only reading the inbox needs the owner signed in.

### Turning it on

1. If you keep your own `wrangler.local.jsonc`, copy the `ACCOUNT_LIMITER` and
   `RECOVERY_LIMITER` bindings from `wrangler.jsonc` into it. Without them,
   sign-in and reset attempts are not rate limited (the Worker logs a warning).
2. Set `AUTH_MODE` to `accounts`. It is not a secret, so a plain variable in
   your wrangler config is enough:

   ```jsonc
   "vars": {
     "AUTH_MODE": "accounts"
   }
   ```

   Then deploy (migrations add the account tables first):

   ```bash
   npm run deploy
   ```

   With the Deploy button, add `AUTH_MODE` under **Settings → Variables and
   Secrets** in the Worker's dashboard page instead. Note that `vars` in a
   wrangler config replace dashboard variables on every deploy, so set each
   variable in one place only.
3. Open `/admin`. With no accounts yet, it asks for `MASTER_KEY` once, then the
   first admin's name, email and password. Every existing device is assigned
   to that admin.
4. Invite people under **Users**. Each invite is a link plus an
   `XXXX-XXXX` code, valid for 48 hours and only for that email address. On
   iPhone, links open in Safari, which doesn't share sign-ins with the
   home-screen app; open `/join` inside the app and type the code instead.

### Password hashing and the paid plan

Passwords are hashed with PBKDF2-SHA256 at 100,000 iterations, the most
Workers allows. On Cloudflare that hash costs about **20 ms of CPU** per
sign-in, and a whole sign-in about 25 ms. The free plan allows 10 ms of CPU
per request, so **accounts mode is supported on Workers Paid only**.
Master-key mode is unaffected and stays free-plan friendly.

`PASSWORD_ITERATIONS` lowers the cost of new hashes if you accept weaker
password storage. Even 20,000 iterations takes about 12 ms per sign-in, so it
doesn't reliably fit the free plan either. Each stored hash records its own
iteration count, so changing the setting never breaks existing passwords.

### Sessions and the master key

- A sign-in in the app lasts 90 days and refreshes as it is used. A dashboard
  sign-in lasts 12 hours. A phone's app session never opens the dashboard,
  even for an admin.
- `MASTER_KEY` still works as a Bearer credential and as a recovery sign-in
  (**Use the master key instead** on the dashboard sign-in). The dashboard
  then shows a banner: use it to invite or reset an admin account.
- The account system's signing secret is derived from `MASTER_KEY`, so
  **rotating `MASTER_KEY` signs every account out**. Passwords are not affected.

### Password resets

- **Forgot password?** on the sign-in screens sends a 30-minute reset link and
  code to the account's own devices as a notification. With email set up,
  it is also emailed. Tapping the notification opens the app itself, so it
  works for home-screen apps on iPhone.
- An admin can issue a 24-hour reset link and code under **Users → Reset
  password**, for someone who has no device left and no email.
- A reset signs the account out everywhere.

### Email (optional)

Without email, everything still works:

- **Invites** are a link and a code that the admin passes on.
- **Forgot password?** pushes the reset link to the person's own devices.
- **Admin resets** (Users → Reset password) are a link and code to hand over.

With [Cloudflare Email Service](https://developers.cloudflare.com/email-service/)
set up, all three are also emailed. Email Sending is in open beta at the time
of writing, and sending to arbitrary addresses needs Workers Paid.

1. **Onboard the sending domain.** This adds the SPF and DKIM DNS records to the
   zone, which must be on your Cloudflare account. They usually take effect
   within 5–15 minutes:

   ```bash
   npx wrangler email sending enable example.com
   npx wrangler email sending dns get example.com   # check the records
   ```

   You can onboard a subdomain instead (for example `notify.example.com`) to
   keep this mail apart from your main domain's mail.

2. **Add the binding and the sender** to your wrangler config. `EMAIL_FROM`
   must be on the onboarded domain:

   ```jsonc
   "send_email": [{ "name": "EMAIL" }],
   "vars": {
     "AUTH_MODE": "accounts",
     "EMAIL_FROM": "push@example.com"
   }
   ```

3. **Deploy** with `npm run deploy`.

4. **Check it.** `GET /api/account/mode` should show `"emailEnabled": true`.
   Invite an address you control: the Users page says "Sent to …" when the
   email went out.

Things to know:

- Email is used only when both `EMAIL` and `EMAIL_FROM` are set.
- If a send fails, the link and code still show on screen, and the failure is
  logged without breaking anything.
- New accounts start with conservative daily sending limits.
- A DMARC record for the domain (for example `v=DMARC1; p=none;`) helps keep
  mail out of spam folders.
- Emails and the reset notification are in English only for now.

### Turning it off

Set `AUTH_MODE` back to `master` (or remove it). Accounts stay in the
database but can't sign in, the inbox no longer needs a login, and the
dashboard uses the master key again. Nothing becomes visible that the master
key couldn't already see.

## Deploying to Cloudflare

### One click

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chada/biubiubiu)

Cloudflare copies the repository to your GitHub or GitLab account, creates the
D1 database, and sets up [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/)
so every push to the new repository redeploys. Fill in `MASTER_KEY` when asked;
the deploy command (`npm run deploy`) applies migrations before it deploys.
Optional secrets can be added later under **Settings → Variables and Secrets**
in the Worker's dashboard page.

### Manually

1. **Create the D1 database.** Wrangler offers to add the binding to your
   config; otherwise copy the returned `database_id` into the `d1_databases`
   entry (keep the binding name `DB`):

   ```bash
   npx wrangler d1 create biubiubiu-db
   ```

2. **Set your domain** (optional): add a `routes` entry for a custom domain on
   a zone in your Cloudflare account, or keep the default `*.workers.dev`
   address.

3. **Set the master key and deploy:**

   ```bash
   npx wrangler secret put MASTER_KEY
   npm run deploy
   ```

   `npm run deploy` applies pending D1 migrations (`npm run db:migrate`),
   builds, and deploys. When upgrading an existing deployment this runs the
   migrations before the new code goes live.

### Keeping your settings out of git

`wrangler.jsonc` holds generic defaults. To deploy from a fork without
committing your own Worker name, domain or `database_id`, copy it to
`wrangler.local.jsonc` (gitignored) and edit that copy: `npm run dev`,
`npm run build`, `npm run db:migrate` and `npm run deploy` all use it when it
exists. Tests always use `wrangler.jsonc`.

To run a second deployment next to your own, such as a public demo, copy
`wrangler.jsonc` to another gitignored file like `wrangler.demo.local.jsonc`.
Give it its own Worker name, custom domain, D1 database and rate-limit
namespace IDs, then select it with `BIUBIUBIU_CONFIG`:

```bash
BIUBIUBIU_CONFIG=wrangler.demo.local.jsonc npm run deploy
```

Create its database first and put the ID in that config. Set its secrets with
`npx wrangler secret put MASTER_KEY --config wrangler.demo.local.jsonc`.
`BIUBIUBIU_CONFIG` applies only to the command it prefixes; the regular commands
keep using `wrangler.local.jsonc`. If you build separately, set it there too so the generated
deployment config targets the intended Worker.

### Versions and updating

biubiubiu is released as numbered versions ([semver](https://semver.org/)) on
the [releases page](https://github.com/chada/biubiubiu/releases), each with
notes on what changed. `CHANGELOG.md` collects them. During the 0.x phase,
ordinary features and fixes both increment the patch number:
`0.1.0 → 0.1.1 → 0.1.2`. Release Please's
`bump-patch-for-minor-pre-major` setting makes a `feat` commit a patch release
instead of automatically jumping to `0.2.0`.

Explicitly breaking changes still increment the minor number before 1.0,
and their release notes must explain the upgrade. A version shown in an open
release PR is only a proposal: it is not a published tag until that PR is merged.

**Which version am I running?** The dashboard's **Settings** page shows it,
along with the commit it was built from and whether a newer release is out
(your browser asks GitHub; the Worker makes no outbound calls). Or ask the
server:

```bash
curl https://push.example.com/api/version
```

To hear about new releases, **Watch → Custom → Releases** on the GitHub
repository.

**Updating.** Read the release notes first, especially for new migrations or
secrets; back up D1 before a release that migrates
(`npx wrangler d1 export DB --remote --output backup.sql`). Then deploy that
release's tag. The `v0.1.1` commands below are examples; choose a tag that has
already been published on the releases page:

- **One click copy:** Cloudflare's copy isn't a GitHub fork, so pull the
  release in from upstream and push; Workers Builds redeploys.

  ```bash
  git remote add upstream https://github.com/chada/biubiubiu.git   # once
  git fetch upstream --tags
  git merge v0.1.1
  git push
  ```

- **Manual deploys:** check out the tag and deploy as usual.

  ```bash
  git fetch --tags
  git checkout v0.1.1
  npm ci
  npm run deploy
  ```

`main` moves ahead of the latest release between releases; deploy a tag for a
version that has release notes.

### Upgrade notes

- Migration `0018_question_closure_outbox.sql` adds durable question-closure tasks,
  non-secret device transport and identity incarnations, their actual send-time
  snapshots on delivery logs, and the excluded answering-device reference on messages.
  Identity changes on insertion or owner/approval/secret changes; a subscription-only
  rotation changes the transport incarnation but keeps the identity. Eligibility
  requires both a visible original `sent` inbox anchor under that identity and a
  successful current-transport `sent`/`realert` receipt. A late re-alert alone
  cannot recreate a hidden/deleted inbox or borrow another identity's anchor.
  It adds custom triggers and a receipt lookup index; preserve these **and the
  existing 0017 claim-version trigger** when generating future migrations.
  Existing device/message/log data is retained; old log incarnations remain NULL.
  No historical closed question is enqueued. Old open questions still accept
  answers, but unversioned historical recipients do not receive closure pushes:
  their former ownership/subscription cannot safely be reconstructed.
  Back up first, pause traffic for the upgrade, apply migrations through 0018,
  deploy the matching Worker, then resume traffic and verify the cron/stats.
  `npm run deploy` applies migrations before deploying, but does not itself pause
  traffic. Avoid a mixed old/new Worker window: old code can still directly send
  closure pushes and does not record the new exclusion/receipt snapshots.
  Do not backfill tasks from all historical `closed_at` rows or reset terminal
  tasks to pending. Roll back code only with a reviewed compatibility plan; do
  not drop the new columns/table/triggers and lose pending work. No new service,
  Queue binding, account or dependency is required.
- Migration `0017` adds `devices.claim_version` and its security-state update
  trigger. Apply it before deploying the Worker that reads the new column;
  `npm run deploy` already applies migrations before deployment. Preserve the
  custom trigger if regenerating schema migrations. Existing device approval
  codes and ownership are retained, with versions starting at zero.
  This update intentionally changes the claim/transfer protocol: clients must
  send the confirmed account ID, device ID and claim version, or an
  ownership-changing request is rejected with `409`. Refresh/update clients
  together with the server; the compatibility and recovery rules are in the
  [account API reference](api.md#user-accounts). Old responses remain readable,
  but an old Worker does not enforce the new preconditions. Treat this as a
  breaking API change in release notes, not a transparent patch-only upgrade.
- Migration `0002` adds the device secret column; `0004` adds the
  `api_tokens` table and drops the old `rate_limits` table; `0005` adds the
  `settings` table used for generated VAPID keys. Deployments that already set
  the VAPID secrets keep using them.
- Upgrading to API tokens: the dashboard no longer keeps the master key in
  `localStorage`. A browser that saved it exchanges it for a 12-hour session
  cookie on its next visit and deletes it; if that fails (for example, the key
  was rotated), the admin simply signs in again. From then on admins sign in
  every 12 hours. Then create scoped tokens and replace `MASTER_KEY` in your
  scripts and MCP clients.
- Migration `0006` adds the account tables (`users`, `sessions`, `accounts`,
  `verifications`, `invites`) and `owner_id` on devices and API tokens. It
  changes nothing in master mode. From `0006` on, migrations are generated by
  Drizzle Kit from `workers/db/schema.ts` (`npm run db:generate`) and still
  applied by wrangler.
- Migration `0007` makes device groups admin-managed. It adds the `groups`
  and `device_groups` tables, turns every existing group name and tag into a
  group (plus `default`, which always exists), puts each device in the groups
  it matched before, then drops `devices.group_name` and `devices.tags`. Every
  `toGroup` send reaches the same devices as before. After upgrading, devices
  can no longer choose their group: `group` and `tags` sent at registration are
  ignored and new devices join `default`. Manage groups on the **Devices** page
  or with `/api/groups` (see the [API reference](api.md#device-groups)). The
  migration can't be undone automatically, so back up first if you want a way
  back: `npx wrangler d1 export DB --remote --output backup.sql`.

## Cron triggers

`wrangler.jsonc` defines two cron triggers:

| Schedule | Job |
| --- | --- |
| `* * * * *` | Deliver due scheduled pushes and re-alerts; logically expire questions and process/retry durable closure updates |
| `17 * * * *` | Hourly cleanup (expired messages; in accounts mode also expired sessions and old invites and resets) |

### Question closure recovery

Closure tasks use D1, not an external queue. The same claim/lease guard serves the
post-answer `waitUntil` path and every-minute cron. A process interrupted before
acknowledgement leaves a 120-second lease; cron can reclaim it with a new random
token. Late success, failure or 404/410 cleanup from an old token cannot overwrite
a newer attempt. Subscription removal additionally compares the exact non-secret
incarnation used for that send, including in ordinary push delivery: a late 410
must not delete a replacement subscription.

Operational budgets (constants in `workers/question-outbox.ts`):

- At most 50 selected tasks per invocation and six concurrent sends. A network
  request has a 20-second abort signal; the runtime can still interrupt work.
- At most eight persisted claims and 24 hours from logical closure. Claims count
  even if a process dies before sending; one claim makes **at most one** HTTP
  request. Ordinary pushes retain their existing maximum of two inline attempts;
  closure tasks bypass that retry loop. No unbounded double-layer retry.
- Backoff is 30 seconds times `2^(attempt-1)`, capped at one hour. A valid
  `Retry-After` (seconds or HTTP date) may extend that delay, never shorten it.
  A delay reaching the remaining 24-hour budget ends as `retry_after_expiry`,
  rather than retrying earlier than the provider requested. Cron granularity can
  make the effective delay longer.
- Terminal rows stay seven days, then cron removes at most 200 per invocation.
  This policy is independent of `RETENTION_DAYS`, including `0`. The due and
  finished indexes bound selected work; a receipt index avoids scanning the
  delivery-log history for every recipient. Sustained ingress beyond processing
  or cleanup capacity still creates backlog; bounded batches are not a claim of
  infinite throughput. Inspect retained counts and age, reduce ingress and let
  cron drain it instead of disabling limits or dumping payloads into logs.

Use the existing protected `/api/admin/stats` endpoint. Growing `due` and
`oldestDueAgeSeconds` indicate backlog or a missing cron; `leased` plus repeated
structured-log `stale`/`errors` suggests interrupted work or storage trouble.
`transport`, `provider_5xx`, and `rate_limited` retry automatically. Check Worker
and push-provider health; for `configuration` check VAPID configuration privately,
without logging keys. `provider_4xx` is terminal; `subscription_gone` is a dead
snapshot. `ineligible` is an intentional privacy/lifecycle skip, not delivery.
`no_recipients` includes excluded-only, hidden, changed and unversioned historical
recipients. `attempts_exhausted`, `age_exhausted`, and `retry_after_expiry` require
operator investigation, not blind replay of an old answer to a new identity.

One `question_closures` JSON summary is emitted per invocation **with work**, with
claimed/delivered/retry/permanent_failed/canceled/stale/errors counts. A top-level
storage failure emits the fixed `question_closure_processor` classification.
Idle polls emit nothing. Logs do not include task IDs, subscription endpoints,
raw errors/SQL bindings, credentials, names, email, titles or answers. The task
table stores references and non-secret versions only, not payload/credential
copies; aggregate stats remain read-authorized. There is no new monitoring UI.

After repairs, leave pending/retry/expired leases for cron. Terminal tasks are not
automatically reopened. If an outcome still matters after the budget expires,
confirm current authorization and send a **new** question through the normal API.
Successful acceptance followed by a lost database ack can safely replay the same
passive tag without a new inbox/unread entry, but Web Push cannot guarantee
exactly-once display or recall a push already in flight. New re-alert requests
recheck logical closure/read/hide termination; an older in-flight prompt may still
arrive late. D1 answer checks continue to reject it as answerable.
