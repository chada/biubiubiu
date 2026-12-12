# Web installer

[Open the installer](https://biubiubiu.app/deploy/) on a trusted device. Availability depends on site OAuth registration. The existing [Deploy to Cloudflare button](https://developers.cloudflare.com/workers/platform/deploy-buttons/) copies the repository to GitHub or GitLab. The installer uses the site build and needs only Cloudflare. It supports the standard master-key configuration on a public workers.dev URL.

## Install

1. Sign in to Cloudflare. Under Workers & Pages, set up a workers.dev subdomain if needed. Copy the [Account ID](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/) for the destination account.
2. Choose **New installation**, paste the ID and note the generated Worker name. Authorize the same account. Workers Scripts and D1 write access can affect other resources in the authorized account. Review consent carefully. A dedicated account limits exposure. Usage and quotas are yours.
3. Check the account, Worker and database. Save the generated master key in a password manager before confirming. If you lose it, replace the MASTER_KEY secret in Worker settings. Never paste an existing key or Cloudflare API token into the installer.
4. Keep the tab open. After Cloudflare confirms the publish request, open the URL once DNS propagates. Sign in at /admin and enable notifications on a device. Verify delivery. Publication does not prove device delivery or Cron execution. [Review or revoke OAuth access](https://dash.cloudflare.com/?to=/profile/access-management/authorization) after any attempt.

## Update and recovery

Each website publication bundles the generic app at that commit. Check the displayed version and short commit against the changes you want. There is no automatic update of user instances. Back up D1, record the UTC time, current Worker version and schedules, then choose **Update** and enter the existing Worker name. Run one deployment at a time. Reauthorize every time. The installer checks its marker, secret binding, D1 ID and name, and migration history. It reuses D1 (including generated VAPID keys), inherits MASTER_KEY, applies pending migrations, replaces the app and schedules, and enables workers.dev. Customized configurations and Git installations should use [manual deployment](deployment.md). An update can replace direct edits to the code and settings.

A failed request may have changed resources. There is no cross-service transaction or automatic deletion.

- Authorization, domain or identity error — check the account, grants, workers.dev registration and instance name. Restart after a cancellation, expired code or site build change.
- Upload, quota or connection error — inspect Workers & Pages and D1 first. If only an unused new database remains, verify its name and contents before manually removing it. A fresh install gets a new name. If the Worker exists, use Update after inspecting its bindings.
- Migration failure — inspect the database and run `SELECT * FROM d1_migrations ORDER BY id` in the D1 console. Each file and its history insert are submitted together. Verify the schema before retrying. Stop if a file partially applied or history diverged. Restore from export or [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) as appropriate. Restoring can lose later writes.
- Worker uploaded but scheduling or publication failed — check both Cron triggers and the workers.dev setting, then retry Update. To undo an incompatible release, review [Worker rollback restrictions](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/), including Durable Object migrations. Restore a compatible database separately. Verify schedules and domain again.

## Site maintainer activation

The feature fails closed without configuration. Do not put a Cloudflare API token or OAuth secret into the web page.

1. As an administrator or OAuth Client Write member, go to [Manage Account → OAuth clients](https://dash.cloudflare.com/?to=/:account/oauth-clients). [Create a private client](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/) with a name and logo, client URL `https://biubiubiu.app`, exact redirect URI `https://biubiubiu.app/deploy/callback`, authorization code with PKCE, token authentication **none**. The site Worker exchanges codes server-side. No CORS grant is needed.
2. Select only required **Workers Scripts Write** ([upload](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/update/), [assets](https://developers.cloudflare.com/workers/static-assets/direct-upload/), [subdomain](https://developers.cloudflare.com/api/workers/subdomains/methods/get/), [Cron](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/schedules/methods/update/)) and **D1 Write** ([creation](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/create/), [query](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/)). Copy the two actual scope IDs from the client or [scope catalog](https://developers.cloudflare.com/api/resources/iam/subresources/oauth_scopes/methods/list/). No account listing, DNS, zone, Git, user profile or offline access.
3. Configure a text secret named `WIZARD_OAUTH` on **biubiubiu-site** under Settings → Variables and Secrets, using JSON `{"client":"<client ID>","scopes":["<Workers Scripts Write ID>","<D1 Write ID>"]}`. This stores public configuration separately from the repository. Remove the binding to disable new requests. Exclude /deploy/* from analytics, caching, request-body capture and URL query logging. A callback URL briefly contains a single-use code.
4. Validate privately before public activation. Use an isolated account with room for two Cron triggers and a D1 database. Budget site CPU, memory and subrequests for a multi-megabyte package, one query per migration and potentially one upload per file. Test cancellation, a clean install, actual push and scheduled delivery, an update with existing data, revocation and recovery. Check the uploaded module graph, D1 triggers and static content types. Remove test resources after review.
5. Complete client-domain verification with the exact DNS TXT value including `cloudflare_oauth_client_publisher=`. After successful private testing and review, use the client menu to make it public. **This visibility change is permanent.** Verify authorization from a different account.

## Local verification

Run `npm ci`, then `npm run site:prepare` from the repository root. This builds with the generic config, assembles the public package, and exercises the handler against stub HTTP responses and actual migrations in local SQLite. Run `npx wrangler dev --local -c site/wrangler.jsonc` to inspect the unavailable state. The installer accepts installation requests only on the production origin. Offline tests do not establish live OAuth or Cloudflare compatibility.

The site workflow builds without deploy credentials. The app package includes Worker modules, public assets, SQL and an allowlist of runtime settings. Review new bindings, asset types and Durable Object migrations before changing the app. The installer only implements the v1 QuestionWaiter migration.
