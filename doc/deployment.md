# Deployment

[← Back to README](../README.md)

biubiubiu is a single Cloudflare Worker (API + web app) backed by a D1
database. You need Node.js 20+ and a Cloudflare account.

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
| `CORS_ORIGINS` | no | Comma-separated origins allowed to call `/api/send`, `/api/schedule` and `/api/vapid-key` from a browser; unset means any origin (`*`). See [CORS](api.md#cors) |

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

`namespace_id` is any positive integer that is unique within your Cloudflare
account; change `4101`/`4102` if another Worker already uses them. To change
a limit, edit `simple.limit` (the period may be `10` or `60` seconds) and, for
the send limit, `RATE_LIMIT_PER_MINUTE` in `workers/auth.ts` so error messages
match. If a binding is missing, requests are allowed and the Worker logs a
warning once.

## Device approval

Anyone who opens the app can subscribe, so new devices start out **pending**
(disabled) and receive nothing until you approve them on the **Devices** page.
A device is approved immediately when:

- it subscribes from a browser that is signed in to the admin dashboard, or
- it is the very first device on the server, or
- `OPEN_REGISTRATION` is set to `true`.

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

### Upgrade notes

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

## Cron triggers

`wrangler.jsonc` defines two cron triggers:

| Schedule | Job |
| --- | --- |
| `* * * * *` | Deliver scheduled pushes that are due |
| `17 * * * *` | Hourly cleanup (expired messages) |
