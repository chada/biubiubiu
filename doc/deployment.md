# Deployment

[← Back to README](../README.md)

biubiubiu is a single Cloudflare Worker (API + web app) backed by a D1
database. You need Node.js 20+ and a Cloudflare account.

## Local development

```bash
npm install
npm run setup        # writes .dev.vars (master key + VAPID keys) if it doesn't exist
npx wrangler d1 migrations apply DB --local
npm run dev          # http://localhost:5173
npm test             # vitest (Workers runtime + local D1)
```

## Secrets

| Name | Required | Description |
| --- | --- | --- |
| `MASTER_KEY` | yes | Bootstrap admin credential: signs in to the admin dashboard and creates API tokens. Rotating it signs out every admin browser |
| `VAPID_PUBLIC_KEY` | yes | VAPID public key (base64url uncompressed P-256 point) |
| `VAPID_PRIVATE_KEY` | yes | VAPID private key: base64url raw key or a JWK JSON string |
| `ADMIN_CONTACT` | recommended | Contact sent to push services, e.g. `mailto:you@example.com` (defaults to `mailto:admin@example.com`) |
| `OPEN_REGISTRATION` | no | `true` approves every new device automatically (see below) |
| `CORS_ORIGINS` | no | Comma-separated origins allowed to call `/api/send`, `/api/schedule` and `/api/vapid-key` from a browser; unset means any origin (`*`). See [CORS](api.md#cors) |

Generate a master key and VAPID key pair:

```bash
npm run setup
```

This writes `.dev.vars` if it doesn't exist yet (an existing file is left
alone and the new values are printed instead), and prints the
`npx wrangler secret put` commands for production. Keys from
`npx web-push generate-vapid-keys` also work: `VAPID_PRIVATE_KEY` may be either
the base64url private key or a JWK JSON string.

Locally, the values live in `.dev.vars`. In production, set each one with:

```bash
npx wrangler secret put MASTER_KEY
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
```

Keep the VAPID keys stable: changing them invalidates every existing
subscription, and all devices must subscribe again.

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

1. **Create the D1 database** and put the returned `database_id` into the
   `d1_databases` entry in `wrangler.jsonc`:

   ```bash
   npx wrangler d1 create <database-name>
   ```

2. **Set your domain** in the `routes` entry of `wrangler.jsonc` (a custom
   domain on a zone in your Cloudflare account), or remove `routes` to use the
   default `*.workers.dev` address.

3. **Apply migrations, set secrets and deploy:**

   ```bash
   npx wrangler d1 migrations apply DB --remote
   npm run deploy
   ```

   When upgrading an existing deployment, run the migrations before deploying
   the new code (migration `0002` adds the device secret column; `0004` adds
   the `api_tokens` table and drops the old `rate_limits` table).

   Upgrading to API tokens: the dashboard no longer keeps the master key in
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
