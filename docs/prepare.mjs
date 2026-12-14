// Keep the Markdown used by GitHub and llms-full.txt as the English reference source.
import { locales } from '../site/locales.mjs';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const descriptions = {
  api: 'Credentials, permissions, request parameters and responses for the biubiubiu HTTP API.',
  deployment: 'Deploy with the Cloudflare CLI, manage secrets, enable accounts and configure your instance.',
  'web-installer': 'Install, update or recover a biubiubiu instance in your browser.',
  agents: 'Connect MCP clients, install the Agent Skill and answer questions from your phone.',
  events: 'Group repeated events, track severity and silence noisy alerts.',
  platforms: 'Check browser support and understand Web Push delivery limits.',
  privacy: 'Learn where messages travel, what is stored and how to delete your data.',
};
rmSync('.generated', { recursive: true, force: true });
const languages = locales.map(locale => locale.path.slice(1));
for (const lang of languages) {
  const dir = `.generated/${lang}docs`;
  mkdirSync(dir, { recursive: true });
  const source = `src/content/docs/${lang}`;
  for (const name of readdirSync(source)) {
    if (!lang && languages.includes(name + '/')) continue;
    cpSync(source + name, `${dir}/${name}`, { recursive: true });
  }
}
for (const [name, description] of Object.entries(descriptions)) {
  const source = readFileSync(`../doc/${name}.md`, 'utf8');
  const title = source.split('\n')[0].slice(2);
  const body = source.slice(source.indexOf('\n'))
    .replace('[← Back to README](../README.md)', '')
    // Starlight renders its own section links.
    .replace(/^- \[.+?\]\(#.+?\) · \[.+$/m, '')
    .replace(/\]\(([\w-]+)\.md([#\w-]*)\)/g, '](/docs/$1/$2)')
    .replaceAll('](../', '](https://github.com/chada/biubiubiu/blob/main/')
    .replaceAll('](https://biubiubiu.app/deploy/)', '](/deploy/)');
  const intro = name === 'api' ? 'Try [asking a question over HTTP](/docs/questions/) or [mapping a webhook to a notification](/docs/ci/#map-custom-json-to-a-notification).\n\n' : '';
  writeFileSync(`.generated/docs/${name}.md`, `---\ntitle: ${title}\ndescription: ${description}\n---\n${intro}${body.trim()}\n`);
}

// Catch missing or extra translations before Starlight silently falls back to English.
const files = lang => readdirSync(`.generated/${lang}docs`, { recursive: true })
  .filter(file => /\.mdx?$/.test(file));
const originals = new Set(files(''));
for (const lang of languages.filter(Boolean)) {
  const translations = new Set(files(lang));
  for (const file of originals)
    if (!translations.has(file)) throw new Error(`Missing translation: ${lang}${file}`);
  for (const file of translations)
    if (!originals.has(file)) throw new Error(`No English source for ${lang}${file}`);
}
