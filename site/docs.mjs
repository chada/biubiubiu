import { createHash } from 'node:crypto';
import { cpSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { locales } from './locales.mjs';

// Merge the documentation routes into the site, keeping the site's 404 and sitemap.
export function includeDocs(root, dist, origin) {
  const source = join(root, 'docs/dist');
  const prefixes = locales.map(locale => locale.path + 'docs/');
  for (const path of [...prefixes, '_astro', 'pagefind'])
    cpSync(join(source, path), join(dist, path), { recursive: true });

  // Starlight emits small inline scripts (including pre-paint theme selection).
  // Allow their exact contents and Pagefind's WebAssembly only on docs pages.
  const hashes = new Set();
  const pages = new Map();
  const entries = [];
  const errors = [];
  for (const locale of locales) {
    const prefix = locale.path + 'docs/';
    const lang = locale.docsTag ?? locale.tag;
    for (const file of readdirSync(join(dist, prefix), { recursive: true }).sort()) {
      if (!file.endsWith('index.html')) continue;
      const html = readFileSync(join(dist, prefix, file), 'utf8');
      const slug = file.slice(0, -'index.html'.length);
      const path = prefix + slug;
      if (!html.includes(`<html lang="${lang}"`) || !html.includes(`data-pagefind-body lang="${lang}"`))
        errors.push(`Incorrect document or search language on ${path}`);
      pages.set(path, html);
      const alternates = locales.map(l => [l.docsTag ?? l.tag, l.path + 'docs/' + slug]);
      alternates.push(['x-default', '/docs/' + slug]);
      const links = alternates.map(([tag, href]) => {
        if (!html.includes(`hreflang="${tag}" href="${origin}${href}"`))
          errors.push(`Missing ${tag} alternate on ${path}`);
        return `    <xhtml:link rel="alternate" hreflang="${tag}" href="${origin}${href}"/>`;
      });
      if (!html.includes(`rel="canonical" href="${origin}${path}"`))
        errors.push(`Incorrect canonical on ${path}`);
      entries.push(`  <url>\n    <loc>${origin}${path}</loc>\n${links.join('\n')}\n  </url>`);
      for (const [, code] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
        if (!code) continue;
        hashes.add(`'sha256-${createHash('sha256').update(code).digest('base64')}'`);
      }
    }
  }

  // Include landing-page deep links in the checks, especially translated headings.
  for (const { path } of locales) pages.set(path, readFileSync(join(dist, path, 'index.html'), 'utf8'));
  for (const [path, html] of pages) {
    for (const [, href] of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)) {
      const target = new URL(href, origin + path);
      if (target.origin !== origin || !target.pathname.includes('/docs/')) continue;
      const dest = pages.get(target.pathname);
      if (!dest || (target.hash && !dest.includes(`id="${decodeURIComponent(target.hash.slice(1))}"`)))
        errors.push(`Broken docs link on ${path}: ${href}`);
    }
  }
  if (errors.length) throw new Error([...new Set(errors)].join('\n'));
  const policy = `default-src 'self'; img-src 'self' data:; style-src 'self'; style-src-attr 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval' ${[...hashes].join(' ')}; frame-ancestors 'none'`;
  const headers = prefixes.map(path =>
    `\n${path}*\n  ! Content-Security-Policy\n  Content-Security-Policy: ${policy}\n`).join('');
  return { headers, sitemap: entries.join('\n') };
}
