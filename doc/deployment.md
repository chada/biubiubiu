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
| `MASTER_KEY` | yes | Admin credential for the web app, JSON API and MCP |
| `VAPID_PUBLIC_KEY` | yes | VAPID public key (base64url uncompressed P-256 point) |
| `VAPID_PRIVATE_KEY` | yes | VAPID private key: base64url raw key or a JWK JSON string |
| `ADMIN_CONTACT` | no | Contact sent to push services, e.g. `mailto:you@example.com` |
| `OPEN_REGISTRATION` | no | `true` approves every new device automatically (see below) |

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

## Device approval

Anyone who opens the app can subscribe, so new devices start out **pending**
(disabled) and receive nothing until you approve them on the **Devices** page.
A device is approved immediately when:

- it subscribes while the app has your master key saved (Settings), or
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
   the new code (migration `0002` adds the device secret column).

The `SUBSCRIPTIONS` KV binding only exists for importing subscriptions from
older pre-D1 versions (`POST /api/admin/import-legacy`); new deployments can
remove it from `wrangler.jsonc`.

## Cron triggers

`wrangler.jsonc` defines two cron triggers:

| Schedule | Job |
| --- | --- |
| `* * * * *` | Deliver scheduled pushes that are due |
| `17 * * * *` | Hourly cleanup (expired messages, stale rate-limit windows) |
