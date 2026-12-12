# Security policy

biubiubiu guards the keys that can push to your devices, the answers your agents act on, and,
in accounts mode, people's sign-ins. Reports that help keep those safe are very welcome.

## Reporting a vulnerability

Please **don't open a public issue** for a security problem. Report it privately through
GitHub instead: on the repository's **Security** tab, choose
[**Report a vulnerability**](https://github.com/chada/biubiubiu/security/advisories/new).

Include what you can of:

- what an attacker can do, and what they need first (a device key, a send token, an account…)
- steps or a request sequence that reproduces it
- the commit or deployment it affects, and the auth mode (`master` or `accounts`)

You'll get a reply within a week. Once a fix is ready we publish a GitHub security advisory and,
if you like, credit you in it.

## Supported versions

biubiubiu is deployed from `main`; there are no release branches. Fixes land on `main`, and
self-hosted deployments pick them up by [updating through the installer](doc/web-installer.md#update-and-recovery)
or [redeploying from updated source](doc/deployment.md#versions-and-updating).

## In scope

Anything in this repository, for example:

- signing in without the right credentials: the master key, API tokens, device keys, account
  sessions, invites, password resets
- a token or account reaching beyond its scope, such as one user's token sending to or reading
  another user's devices or inbox
- a high-risk `ask_human` answer counting without its passkey check
- end-to-end encrypted payloads becoming readable by the server
- cross-site scripting through message content (Markdown, titles, URLs) in the app or dashboard
- leaking VAPID private keys, push subscriptions or secrets

## Out of scope

- problems in your own deployment's setup, such as a weak `MASTER_KEY` or a permissive
  `CORS_ORIGINS`
- denial of service, and limits that Cloudflare's rate limiting enforces approximately
- bugs in Cloudflare, browsers or push services themselves (report those to their vendors)
- the marketing site at biubiubiu.app, unless it exposes something about the app
