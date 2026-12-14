# Web installer

[Open the installer](https://biubiubiu.app/deploy/) on a trusted device. A personal instance on workers.dev can use the free plan. If access is restricted or you want to customize the code, [deploy from a GitHub fork](deployment.md#manually).

Choose English, 简体中文, 日本語, 한국어 or Español in the header. Changing language keeps your current step and inputs. Before authorization you can return to a completed step to change the destination. After authorization, use **Start over** to choose a different account.

## Choose a sign-in mode

For a new installation, choose **Sign-in mode** when entering the Cloudflare account ID. Save the generated `MASTER_KEY` in either mode.

| Mode | When to choose it | First sign-in |
| --- | --- | --- |
| **Personal** (default) | One person with one or more devices. Works on the free plan. | Use the master key at `/admin`. |
| **Multi-user** | Separate accounts, inboxes and personal send tokens. Requires Workers Paid. | Select **Open admin page** and use the master key at `/admin` to create the first administrator. |

Check the destination account’s plan before selecting **Multi-user**. The installer does not check or purchase a plan. The admin button opens `/admin`, while copying the address gives you the instance root URL for devices.

## Install

1. Sign in to Cloudflare. Under Workers & Pages, set up a workers.dev subdomain if needed. Copy the [Account ID](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/) for the destination account.
2. Choose **New installation**, paste the ID, select the sign-in mode and note the generated Worker name. Authorize the same account. Workers Scripts and D1 write access can affect other resources in the authorized account. Review consent carefully. A dedicated account limits exposure. Usage and quotas are yours.
3. Check the account, sign-in mode, Worker and database. Save the generated master key in a password manager before confirming. If you lose it, replace the MASTER_KEY secret in Worker settings. Never paste an existing key or Cloudflare API token into the installer.
4. Keep the tab open. After Cloudflare confirms the publish request, open the URL once DNS propagates. Complete the first sign-in as described above, then enable notifications on a device. Verify delivery. Publication does not prove device delivery or Cron execution. [Review or revoke OAuth access](https://dash.cloudflare.com/?to=/profile/access-management/authorization) after any attempt.

## Verify the instance mode

Open `/api/account/mode` on your instance, for example `https://push.example.com/api/account/mode`. This read-only endpoint needs no master key.

- `"mode": "master"` means personal mode.
- `"mode": "accounts"` means multi-user mode. If `hasUsers` is false, open `/admin` with the original master key to create the first administrator. If `emailEnabled` is false, invitations still work with links or codes.

If the sign-in mode selector is missing, check that you chose **New installation** and verify the installer version. Older installers may only create personal instances.

## Update and recovery

Updates keep the current sign-in mode. A wizard installation with no `AUTH_MODE` or with `master` stays personal. An instance with `accounts` stays multi-user. You cannot switch modes during an update. If the first deployment stopped after uploading the Worker, finish setup with the original master key after updating.

If you change `AUTH_MODE` in the Cloudflare dashboard, wait for that deployment to finish and verify sign-in before starting the update. Editing the mode during an update can cause your change to be overwritten.

Each website publication bundles the generic app at that commit. Check the displayed version and short commit against the changes you want. There is no automatic update of user instances. Back up D1, record the UTC time, current Worker version and schedules, then choose **Update an installation** and enter the existing Worker name. Confirm the backup after authorization. Run one deployment at a time. Reauthorize every time. The installer checks its marker, secret binding, D1 ID and name, and migration history. It reuses D1 (including generated VAPID keys), inherits MASTER_KEY, applies pending migrations, replaces the app and schedules, and enables workers.dev. Installations with additional custom bindings or invalid mode values, and Git installations, should use [manual deployment](deployment.md). An update can replace direct edits to the code and settings.

A failed request may have changed resources. There is no cross-service transaction or automatic deletion.

- Authorization, domain or identity error — check the account, grants, workers.dev registration and instance name. Restart after a cancellation, expired code or site build change.
- Upload, quota or connection error — inspect Workers & Pages and D1 first. If only an unused new database remains, verify its name and contents before manually removing it. A fresh install gets a new name. If the Worker exists, use Update after inspecting its bindings.
- Migration failure — inspect the database and run `SELECT * FROM d1_migrations ORDER BY id` in the D1 console. Each file and its history insert are submitted together. Verify the schema before retrying. Stop if a file partially applied or history diverged. Restore from export or [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) as appropriate. Restoring can lose later writes.
- Worker uploaded but scheduling or publication failed — check both Cron triggers and the workers.dev setting, then retry Update. To undo an incompatible release, review [Worker rollback restrictions](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/), including Durable Object migrations. Restore a compatible database separately. Verify schedules and domain again.

## Site maintainer activation

The feature fails closed without configuration. Do not put a Cloudflare API token or OAuth secret into the web page.

1. As an administrator or OAuth Client Write member, go to [Manage Account → OAuth clients](https://dash.cloudflare.com/?to=/:account/oauth-clients). [Create a private client](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/) with a name and logo, client URL `https://biubiubiu.app`, exact redirect URI `https://biubiubiu.app/deploy/callback`, authorization code with PKCE, token authentication **none**. The site Worker exchanges codes server-side. No CORS grant is needed.
2. Select only required **Workers Scripts Write** ([upload](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/update/), [assets](https://developers.cloudflare.com/workers/static-assets/direct-upload/), [subdomain](https://developers.cloudflare.com/api/workers/subdomains/methods/get/), [Cron](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/schedules/methods/update/)) and **D1 Write** ([creation](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/create/), [query](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/)). Copy the two actual scope IDs from the client or [scope catalog](https://developers.cloudflare.com/api/resources/iam/subresources/oauth_scopes/methods/list/). The dashboard’s Workers → Edit option selects Workers Editor (`workers-scripts.edit`). If the exact permission is unavailable, use [Update OAuth Client](https://developers.cloudflare.com/api/iam/oauth-clients/methods/update/) with OAuth Client Write access to set the exact two scopes below. No account listing, DNS, zone, Git, user profile or offline access.
3. Configure a text secret named `WIZARD_OAUTH` on **biubiubiu-site** under Settings → Variables and Secrets, using JSON `{"client":"<client ID>","scopes":["workers-scripts.write","d1.write"]}`. This stores public configuration separately from the repository. Remove the binding to disable new requests. Exclude /deploy/* from analytics, caching, request-body capture and URL query logging. A callback URL briefly contains a single-use code.
4. Validate privately before public activation. Use an isolated account with room for two Cron triggers and a D1 database. Budget site CPU, memory and subrequests for a multi-megabyte package, one query per migration and potentially one upload per file. Test cancellation, a clean install, actual push and scheduled delivery, an update with existing data, revocation and recovery. Check the uploaded module graph, D1 triggers and static content types. Remove test resources after review.
5. Complete client-domain verification with the exact DNS TXT value including `cloudflare_oauth_client_publisher=`. After successful private testing and review, use the client menu to make it public. **This visibility change is permanent.** After promotion, add `"visibility":"public"` to the WIZARD_OAUTH JSON to remove the private-test notice. Verify authorization from a different account.

## Local verification

Run `npm ci` and `npm ci --prefix docs`, then `npm run site:prepare` from the repository root. This builds with the generic config, assembles the public package, and exercises the handler against stub HTTP responses and actual migrations in local SQLite. Run `npm run site:dev` to inspect the unavailable state. The installer accepts installation requests only on the production origin. Offline tests do not establish live OAuth or Cloudflare compatibility.

The site workflow builds without deploy credentials. The app package includes Worker modules, public assets, SQL and an allowlist of runtime settings. Review new bindings, asset types and Durable Object migrations before changing the app. The installer only implements the v1 QuestionWaiter migration.
