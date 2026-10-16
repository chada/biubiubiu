#!/usr/bin/env node
// Builds the biubiubiu.app marketing site into site/dist: one page per locale,
// plus brand assets copied from public/ so the site and the app stay in sync.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderPage } from './src/page.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const src = join(here, 'src');
const dist = join(here, 'dist');
const origin = 'https://biubiubiu.app';

const locales = [
  { code: 'en', tag: 'en', name: 'English', short: 'EN', path: '/', readme: '' },
  { code: 'es', tag: 'es', name: 'Español', short: 'ES', path: '/es/', readme: 'doc/readme/README.es.md' },
  { code: 'ja', tag: 'ja', name: '日本語', short: 'JA', path: '/ja/', readme: 'doc/readme/README.ja.md' },
  { code: 'ko', tag: 'ko', name: '한국어', short: 'KO', path: '/ko/', readme: 'doc/readme/README.ko.md' },
  { code: 'zh', tag: 'zh-Hans', name: '简体中文', short: '中文', path: '/zh/', readme: 'doc/readme/README.zh.md' },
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

writeFileSync(join(dist, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
writeFileSync(
  join(dist, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${locales
    .map((l) => `  <url><loc>${origin}${l.path}</loc></url>`)
    .join('\n')}\n</urlset>\n`
);

console.log(`Built ${locales.length} locales into ${dist}`);
