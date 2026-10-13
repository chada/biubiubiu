# Deployment

[← Back to README](../README.md)

biubiubiu is a single Cloudflare Worker (API + web app) backed by a D1
database. You need Node.js 20+ and a Cloudflare account.

## Local development

```bash
npm install
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
npm run dev          # http://localhost:5173
npm test             # vitest (Workers runtime + local D1)
```

## Secrets

| Name | Required | Description |
| --- | --- | --- |
| `MASTER_KEY` | yes | Admin credential for the web app, JSON API and MCP |
| `VAPID_PUBLIC_KEY` | yes | VAPID public key (base64url) |
| `VAPID_PRIVATE_KEY` | yes | VAPID private key (base64url) |
| `ADMIN_CONTACT` | no | Contact sent to push services, e.g. `mailto:you@example.com` |

Generate a VAPID key pair:

```bash
npx web-push generate-vapid-keys
```

Locally, put the values in `.dev.vars`. In production, set each one with:

```bash
npx wrangler secret put MASTER_KEY
```

Keep the VAPID keys stable: changing them invalidates every existing
subscription, and all devices must subscribe again.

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

The `SUBSCRIPTIONS` KV binding only exists for importing subscriptions from
older pre-D1 versions (`POST /api/admin/import-legacy`); new deployments can
remove it from `wrangler.jsonc`.

## Cron triggers

`wrangler.jsonc` defines two cron triggers:

| Schedule | Job |
| --- | --- |
| `* * * * *` | Deliver scheduled pushes that are due |
| `17 * * * *` | Hourly cleanup (expired messages, stale rate-limit windows) |
