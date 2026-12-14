# Contributing to biubiubiu

Thanks for helping out! Bug reports, docs fixes and pull requests are all welcome. For a bigger
change, open an issue first so we can agree on the approach before you put time into it.
Security problems go through [private reporting](SECURITY.md), not issues.
Please follow our [community guidelines](CODE_OF_CONDUCT.md).

## Getting set up

You need Node.js 24.22 or later in the 24.x line (see package.json for other supported versions). No Cloudflare account is needed for local
development. The Vite plugin and cf share local D1 state.

```bash
npm install
npm run setup               # writes .dev.vars with a master key and VAPID keys
npm run db:migrate:local
npm run dev                 # http://localhost:5173
```

[Deployment](doc/deployment.md) covers deploying your own copy, and `cloudflare.local.json` for
personal settings that stay out of git.

## Where things live

| Path | What |
|---|---|
| `workers/` | The Worker: Hono API, delivery, cron, MCP server, auth |
| `app/` | React Router app: the installable client and the `/admin` dashboard |
| `app/locales/` | UI strings in English, Spanish, Japanese, Korean and Chinese |
| `migrations/` | D1 migrations, applied in order on every deploy |
| `test/` | Vitest suites, run inside the Workers runtime |
| `site/` | The biubiubiu.app marketing site and its hero video |
| `doc/` | User-facing docs; translated READMEs in `doc/readme/` |

## Before you open a pull request

```bash
npm run typecheck
npm test
npm run build
```

CI runs the same checks, plus `npm run site:build`, on every pull request.

- **Tests:** add or update tests in `test/` for API and Worker changes.
- **Strings:** add new UI text to every file in `app/locales/`. If you can't translate it, copy
  the English and say so in the pull request.
- **Database:** change `workers/db/schema.ts`, run `npm run db:generate`, and read the generated
  SQL before committing it. Never edit a migration that has already shipped; add a new one.
- **Docs:** update `doc/api.md` and friends when behaviour changes. If you change `README.md`,
  mention it so the translations can follow.

## Pull requests

- Keep each pull request to one change.
- Titles follow [Conventional Commits](https://www.conventionalcommits.org/), with a scope
  where it helps: `feat(client): …`, `fix(api): …`, `docs: …`. Pull requests are squash-merged,
  so the title becomes the commit message.
- Say what changed and why, and how you checked it. For UI changes, include screenshots, ideally
  of the light and dark themes and a phone-sized window.

Merges to `main` deploy biubiubiu.app and the project's own instance automatically; you don't
need to do anything for that.

## Releases

Versions are cut by [release-please](https://github.com/googleapis/release-please). It keeps a
`chore(main): release x.y.z` pull request open that bumps `package.json` and `CHANGELOG.md` from
the commits merged since the last release; a maintainer merges it when a release is ready, which
tags `vX.Y.Z` and publishes the GitHub release. That's why titles matter:

- `feat:` adds a Features entry; `fix:` and `perf:` add a fix entry. Until 1.0, all three bump
  the patch version.
- `feat!:` or a `BREAKING CHANGE:` footer marks a breaking change (a minor bump until 1.0).
- `docs:`, `chore:`, `test:`, `refactor:`, `ci:` and changes only under `site/` or `.github/`
  stay out of the changelog.

Write titles for the people who self-host: the changelog is how they decide whether to update.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).

The marketing site uses pre-rendered videos from `site/src/video/`. You can build the site
and self-host the Worker without rendering videos. If you plan to run `npm run video:studio`
or `npm run video:render`, check the [Remotion license](https://github.com/remotion-dev/remotion/blob/v4.0.547/LICENSE.md)
for your organization first.

## Preview the website and docs

After the root dependencies are installed, run `npm ci --prefix docs` once and
`npm run site:dev` from the repository root. Open `/docs/`, `/es/docs/`, `/ja/docs/`, `/ko/docs/` or `/zh/docs/` on
the printed local URL. Restart `npm run site:dev` after edits to refresh the asset list.
The local installer shows its unavailable state and cannot deploy an instance.

Edit English reference pages in `doc/*.md`, new guides in
`docs/src/content/docs/` and translations in its `es/`, `ja/`, `ko/` and `zh/` directories.
`docs/prepare.mjs` assembles all five language trees before Astro builds the
search index. Keep translations in sync and register new pages in
`docs/astro.config.mjs`. The site build checks for missing translations, canonical URLs,
language alternates and internal links, including translated heading fragments.
Keep the site and documentation URL prefixes in sync in `site/locales.mjs`.
