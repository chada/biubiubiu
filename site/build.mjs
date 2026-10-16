#!/usr/bin/env node
// Builds the biubiubiu.app marketing site into site/dist: one page per locale,
// plus brand assets copied from public/ so the site and the app stay in sync.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderPage } from './src/page.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const src = join(here, 'src');
const dist = join(here, 'dist');
const origin = 'https://biubiubiu.app';

const locales = [
  { code: 'en', og: 'en_US', tag: 'en', name: 'English', short: 'EN', path: '/', readme: '' },
  { code: 'es', og: 'es_ES', tag: 'es', name: 'Español', short: 'ES', path: '/es/', readme: 'doc/readme/README.es.md' },
  { code: 'ja', og: 'ja_JP', tag: 'ja', name: '日本語', short: 'JA', path: '/ja/', readme: 'doc/readme/README.ja.md' },
  { code: 'ko', og: 'ko_KR', tag: 'ko', name: '한국어', short: 'KO', path: '/ko/', readme: 'doc/readme/README.ko.md' },
  { code: 'zh', og: 'zh_CN', tag: 'zh-Hans', name: '简体中文', short: '中文', path: '/zh/', readme: 'doc/readme/README.zh.md' },
];

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'fonts'), { recursive: true });

// A locale only needs the strings it translates; anything missing falls back to English.
// Arrays of objects merge item by item, so a translation need not repeat icons or image names.
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
const merge = (base, over) => {
  if (over === undefined) return base;
  if (Array.isArray(base) && Array.isArray(over)) return over.map((item, i) => merge(base[i], item));
  if (isObject(base) && isObject(over))
    return Object.fromEntries(Object.keys(base).map((k) => [k, merge(base[k], over[k])]));
  return over;
};
const { default: en } = await import(join(src, 'i18n', 'en.mjs'));

for (const locale of locales) {
  const file = join(src, 'i18n', `${locale.code}.mjs`);
  const t = existsSync(file) ? merge(en, (await import(file)).default) : en;
  const dir = join(dist, locale.path);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), renderPage({ t, lang: locale.code, locales, origin }));
}

for (const file of ['styles.css', 'site.js', 'theme.js', 'img', '_headers', '404.html']) cpSync(join(src, file), join(dist, file), { recursive: true });
for (const file of ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'glyph.svg', 'icon-512.png'])
  cpSync(join(root, 'public', file), join(dist, file));
for (const file of ['inter-latin-wght-normal.woff2', 'inter-latin-ext-wght-normal.woff2'])
  cpSync(join(root, 'node_modules/@fontsource-variable/inter/files', file), join(dist, 'fonts', file));
cpSync(join(src, 'og.png'), join(dist, 'og.png'));

// Search engines and AI crawlers are welcome: the site exists to be found and cited.
const crawlers = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'CCBot'];
writeFileSync(
  join(dist, 'robots.txt'),
  `User-agent: *\nAllow: /\n\n${crawlers.map((c) => `User-agent: ${c}`).join('\n')}\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`
);

// Every locale lists every other as an alternate, so search engines treat them as one page.
let lastmod;
try {
  lastmod = execFileSync('git', ['log', '-1', '--format=%cs', '--', 'site', 'README.md', 'doc'], { cwd: root, encoding: 'utf8' }).trim();
} catch {}
lastmod ||= new Date().toISOString().slice(0, 10);
const alternates = locales.map((l) => `    <xhtml:link rel="alternate" hreflang="${l.tag}" href="${origin}${l.path}"/>`);
alternates.push(`    <xhtml:link rel="alternate" hreflang="x-default" href="${origin}/"/>`);
writeFileSync(
  join(dist, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${locales
    .map((l) => `  <url>\n    <loc>${origin}${l.path}</loc>\n    <lastmod>${lastmod}</lastmod>\n${alternates.join('\n')}\n  </url>`)
    .join('\n')}\n</urlset>\n`
);

// llms.txt (https://llmstxt.org): a map of the project for AI assistants, and llms-full.txt with
// the README and every doc inlined, links made absolute so they still resolve out of context.
const REPO = 'https://github.com/chada/biubiubiu';
const RAW = 'https://raw.githubusercontent.com/chada/biubiubiu/main/';
const docs = [
  ['doc/api.md', 'API reference', 'authentication, every endpoint and parameter, Bark-compatible endpoints, MCP, end-to-end encryption'],
  ['doc/deployment.md', 'Deployment', 'one-click and manual deploy, secrets, D1, custom domains, rate limits, accounts mode'],
  ['doc/agents.md', 'AI agents', 'MCP server setup, ask_human (typed replies, passkeys for risky answers), the notify Agent Skill, Claude Code hooks'],
  ['doc/platforms.md', 'Platform notes', 'iOS 16.4+ setup, Android and desktop, Web Push limitations'],
];
const summary = en.meta.description;
writeFileSync(
  join(dist, 'llms.txt'),
  `# biubiubiu

> ${summary}

biubiubiu is a free, open-source (MIT) Web Push notification server you deploy to your own Cloudflare account (Workers + D1). Clients are a web app (PWA) on iOS 16.4+, Android and desktop browsers; there is no native app and no hosted service. Send with \`curl https://<your-server>/<deviceKey>/<message>\` or \`POST /api/send\` with an API token. It follows the Bark URL/JSON API, and exposes an MCP server at \`/mcp\` for AI agents, with tools including \`send_notification\`, \`schedule_notification\`, \`ask_human\` and \`get_answer\`; \`ask_human\` can also take a typed reply (\`allow_text\`) and require a passkey for risky answers (\`require_passkey\`). The default master-key mode runs on the Cloudflare free plan; optional multi-user accounts mode needs Workers Paid.

## Docs

- [README](${RAW}README.md): overview, features, quick start, sending notifications
${docs.map(([file, title, desc]) => `- [${title}](${RAW}${file}): ${desc}`).join('\n')}

## Links

- [Source code](${REPO}): GitHub repository, MIT license
- [Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=${REPO}): one-click deploy
- [Full docs in one file](${origin}/llms-full.txt)

## Optional

- [Agent Skill](${RAW}skills/biubiubiu-notify/SKILL.md): when and how an agent should send notifications
${locales
  .filter((l) => l.code !== 'en')
  .map((l) => `- [Website in ${l.name}](${origin}${l.path}): the landing page, translated`)
  .join('\n')}
`
);
const absolute = (md, file) =>
  md.replace(/\]\((?!https?:|#|mailto:)([^)\s]+)\)/g, (_, href) => `](${new URL(href, `${REPO}/blob/main/${file}`).href})`);
writeFileSync(
  join(dist, 'llms-full.txt'),
  ['README.md', ...docs.map(([file]) => file)]
    .map((file) => `<!-- ${REPO}/blob/main/${file} -->\n\n${absolute(readFileSync(join(root, file), 'utf8').trim(), file)}`)
    .join('\n\n---\n\n') + '\n'
);

console.log(`Built ${locales.length} locales into ${dist}`);
