# Contributing to biubiubiu

Thanks for helping out! Bug reports, docs fixes and pull requests are all welcome. For a bigger
change, open an issue first so we can agree on the approach before you put time into it.
Security problems go through [private reporting](SECURITY.md), not issues.

## Getting set up

You need Node.js 22 or newer (CI uses 24). No Cloudflare account is needed for local
development: Wrangler runs Workers and D1 locally.

```bash
npm install
npm run setup               # writes .dev.vars with a master key and VAPID keys
npm run db:migrate:local
npm run dev                 # http://localhost:5173
```

[Deployment](doc/deployment.md) covers deploying your own copy, and `wrangler.local.jsonc` for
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

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
