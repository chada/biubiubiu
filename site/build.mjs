#!/usr/bin/env node
// Builds the biubiubiu.app marketing site into site/dist: one page per locale,
// plus brand assets copied from public/ so the site and the app stay in sync.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { build } from 'vite';
import { INDEXNOW_KEY } from './indexnow.mjs';
import { locales } from './locales.mjs';
import { includeDocs } from './docs.mjs';
import { renderPage } from './src/page.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const src = join(here, 'src');
const dist = join(here, 'dist');
const origin = 'https://biubiubiu.app';

// Analytics IDs come from the environment, or from site/.env (gitignored; see site/.env.example).
// GA_ID is a GA4 measurement ID (G-XXXXXXXXXX), GTM_ID a Tag Manager container (GTM-XXXXXXX).
// Each is optional; with neither set, no analytics code ships.
try {
  process.loadEnvFile(join(here, '.env'));
} catch {}
const GA_ID = process.env.GA_ID?.trim() ?? '';
const GTM_ID = process.env.GTM_ID?.trim() ?? '';
for (const [name, value, pattern] of [['GA_ID', GA_ID, /^G-[A-Z0-9]+$/], ['GTM_ID', GTM_ID, /^GTM-[A-Z0-9]+$/]])
  if (value && !pattern.test(value)) throw new Error(`${name} looks wrong: ${value}`);
// Site-ownership tokens: the content="…" value each webmaster tool's "HTML tag" method gives.
// Empty ones are left out. A DNS TXT record on the Cloudflare zone works instead for Google and Bing.
const VERIFY = {
  'google-site-verification': '', // Google Search Console
  'msvalidate.01': '', // Bing Webmaster Tools (also serves Yahoo, DuckDuckGo and Ecosia)
  'yandex-verification': 'f247ffce08156db0', // Yandex Webmaster
  'naver-site-verification': '', // Naver Search Advisor
  'baidu-site-verification': '', // Baidu Search Resource Platform
};

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'fonts'), { recursive: true });
for (const file of ['wizard-shell.txt', 'wizard.css', 'wizard.js', 'wizard-art.js', 'wizard-i18n.js', 'docs-links.js']) cpSync(join(here, 'wizard', file), join(dist, file));

// The app screens: the client's components rendered on the server (src/app/shots.tsx),
// and the client's Tailwind stylesheet for the shadow roots they live in.
const cache = join(here, '.cache');
const vite = { configFile: false, root, publicDir: false, logLevel: 'warn', resolve: { alias: { '@': join(root, 'app') } } };
await build({
  ...vite,
  build: { ssr: join(src, 'app', 'shots.tsx'), outDir: join(cache, 'ssr'), emptyOutDir: true, rollupOptions: { output: { entryFileNames: 'shots.mjs' } } },
});
await build({
  ...vite,
  plugins: [tailwindcss()],
  build: { outDir: join(cache, 'css'), emptyOutDir: true, assetsDir: '', rollupOptions: { input: join(src, 'app', 'shots.css') } },
});
const { renderShots } = await import(pathToFileURL(join(cache, 'ssr', 'shots.mjs')).href);
const appCss = readFileSync(join(cache, 'css', readdirSync(join(cache, 'css')).find((f) => f.endsWith('.css'))), 'utf8');
writeFileSync(join(dist, 'app.css'), appCss);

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
const { default: en } = await import(pathToFileURL(join(src, 'i18n', 'en.mjs')).href);

for (const locale of locales) {
  const file = join(src, 'i18n', `${locale.code}.mjs`);
  const t = existsSync(file) ? merge(en, (await import(pathToFileURL(file).href)).default) : en;
  const dir = join(dist, locale.path);
  mkdirSync(dir, { recursive: true });
  const shots = renderShots(locale.code, t.shots.demo);
  writeFileSync(join(dir, 'index.html'), renderPage({ t, lang: locale.code, locales, origin, shots, gaId: GA_ID, gtmId: GTM_ID, verify: VERIFY }));
}

for (const file of ['site.js', 'theme.js', 'ga.js', '404.html']) cpSync(join(src, file), join(dist, file), { recursive: true });
// gtm.js / gtag.js load from Google and report to it, so the CSP opens those origins only when GA is on.
let headers = readFileSync(join(src, '_headers'), 'utf8');
if (GA_ID || GTM_ID) {
  const google = 'https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com';
  headers = headers
    .replace(/(script-src [^;]+)/, '$1 https://www.googletagmanager.com')
    .replace(/(connect-src [^;]+)/, `$1 ${google}`)
    .replace(/(img-src [^;]+)/, `$1 ${google}`);
}
const documentation = includeDocs(root, dist, origin);
writeFileSync(join(dist, '_headers'), headers + documentation.headers);
// IndexNow (Bing, Yandex, Naver, Seznam…) checks this file before accepting a submission.
writeFileSync(join(dist, `${INDEXNOW_KEY}.txt`), INDEXNOW_KEY);
const siteCss = readFileSync(join(src, 'styles.css'), 'utf8');
writeFileSync(join(dist, 'styles.css'), siteCss + hostCss(siteCss));

// What the shadow roots cannot provide for themselves: the app's theme tokens, which inherit
// into them (following the site's light/dark choice), the font under the app's family name,
// and Tailwind's @property rules, which only register at document level.
function hostCss(siteCss) {
  const source = readFileSync(join(root, 'app', 'app.css'), 'utf8');
  const blocks = (selector) =>
    [...source.matchAll(new RegExp(`^${selector.replace('.', '\\.')} \\{\\n([\\s\\S]*?)\\n\\}`, 'gm'))].map((m) => m[1]).join('\n');
  const dark = blocks('.dark');
  const fonts = [...siteCss.matchAll(/@font-face \{[\s\S]*?\n\}/g)].map((m) => m[0].replace('"Inter"', '"Inter Variable"'));
  const properties = appCss.match(/@property [^{]+\{[^}]*\}/g) ?? [];
  return `
/* App screens: generated by build.mjs from app/app.css. */
${fonts.join('\n')}
.app-shot {
${blocks(':root')}
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .app-shot {
${dark}
  }
}
:root[data-theme="dark"] .app-shot {
${dark}
}
${properties.join('\n')}
`;
}
for (const file of ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'glyph.svg', 'icon-512.png'])
  cpSync(join(root, 'public', file), join(dist, file));
for (const file of ['inter-latin-wght-normal.woff2', 'inter-latin-ext-wght-normal.woff2'])
  cpSync(join(root, 'node_modules/@fontsource-variable/inter/files', file), join(dist, 'fonts', file));
cpSync(join(src, 'og.png'), join(dist, 'og.png'));
// The hero video, rendered ahead of time by site/video/render.mjs.
cpSync(join(src, 'video'), join(dist, 'video'), { recursive: true });

// Search engines and AI crawlers are welcome: the site exists to be found and cited.
const crawlers = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'CCBot'];
writeFileSync(
  join(dist, 'robots.txt'),
  `User-agent: *\nAllow: /\n\n${crawlers.map((c) => `User-agent: ${c}`).join('\n')}\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`
);

// Every locale lists every other as an alternate, so search engines treat them as one page.
let lastmod;
try {
  lastmod = execFileSync('git', ['log', '-1', '--format=%cs', '--', 'site', 'README.md', 'doc/readme'], { cwd: root, encoding: 'utf8' }).trim();
} catch {}
lastmod ||= new Date().toISOString().slice(0, 10);
const alternates = locales.map((l) => `    <xhtml:link rel="alternate" hreflang="${l.tag}" href="${origin}${l.path}"/>`);
alternates.push(`    <xhtml:link rel="alternate" hreflang="x-default" href="${origin}/"/>`);
writeFileSync(
  join(dist, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${locales
    .map((l) => `  <url>\n    <loc>${origin}${l.path}</loc>\n    <lastmod>${lastmod}</lastmod>\n${alternates.join('\n')}\n  </url>`)
    .join('\n')}\n${documentation.sitemap}\n</urlset>\n`
);

// llms.txt (https://llmstxt.org): a map of the project for AI assistants, and llms-full.txt with
// the README and every doc inlined, links made absolute so they still resolve out of context.
const REPO = 'https://github.com/chada/biubiubiu';
const RAW = 'https://raw.githubusercontent.com/chada/biubiubiu/main/';
const docs = [
  ['doc/events.md', 'Developer events', 'event aggregation, severity, silences'],
  ['doc/privacy.md', 'Privacy', 'data flow, retention and deletion'],
  ['doc/web-installer.md', 'Web installer', 'installation, upgrades and recovery'],
  ['doc/api.md', 'API reference', 'authentication, every endpoint and parameter, Bark-compatible endpoints, webhook templates, ntfy-style publishing, re-alerts, MCP, end-to-end encryption'],
  ['doc/deployment.md', 'Deployment', 'web installer and manual deployment, secrets, D1, custom domains, rate limits, accounts mode'],
  ['doc/agents.md', 'AI agents', 'MCP server setup, ask_human (typed replies, passkeys for risky answers), the notify Agent Skill, Claude Code hooks'],
  ['doc/platforms.md', 'Platform notes', 'iOS 16.4+ setup, Android and desktop, Web Push limitations'],
];
const summary = en.meta.description;
writeFileSync(
  join(dist, 'llms.txt'),
  `# biubiubiu

> ${summary}

biubiubiu is a free, open-source (MIT) Web Push notification server you deploy to your own Cloudflare account (Workers + D1). Clients are a web app (PWA) on iOS 16.4+, Android and desktop browsers; there is no native app and no hosted service. Send with \`curl https://<your-server>/<deviceKey>/<message>\` or \`POST /api/send\` with an API token. It follows the Bark URL/JSON API and accepts ntfy-style publishes (the device key is the topic). Webhook templates (\`?template=github|grafana|alertmanager|slack|discord|custom\`) turn other services' webhooks into notifications, and a \`critical\` message with \`retry\` re-alerts until it is opened or marked read. It exposes an MCP server at \`/mcp\` for AI agents, with tools including \`send_notification\`, \`schedule_notification\`, \`ask_human\` and \`get_answer\`; \`ask_human\` can also take a typed reply (\`allow_text\`) and require a passkey for risky answers (\`require_passkey\`). The default master-key mode runs on the Cloudflare free plan; optional multi-user accounts mode needs Workers Paid.

## Docs

${locales.map(l => `[${l.name}](${origin}${l.path}docs/)`).join(' · ')}

- [Documentation](${origin}/docs/): [Quick start](${origin}/docs/start/), [Integrations](${origin}/docs/integrations/), [Troubleshooting](${origin}/docs/troubleshooting/)
- [Dashboard](${origin}/docs/console/), [Inbox](${origin}/docs/inbox/), [User accounts](${origin}/docs/accounts/)
- [GitHub Actions alerts](${origin}/docs/ci/), [Interactive questions](${origin}/docs/questions/)
- [README](${RAW}README.md): overview, features, quick start, sending notifications
${docs.map(([file, title, desc]) => `- [${title}](${RAW}${file}): ${desc}`).join('\n')}

## Links

- [Source code](${REPO}): GitHub repository, MIT license
- [Web installer](${origin}/deploy/): deploy with a Cloudflare account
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
