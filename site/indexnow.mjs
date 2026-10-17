#!/usr/bin/env node
// Tells IndexNow search engines (Bing, Yandex, Naver, Seznam, Yep) that the site changed, so they
// recrawl it now instead of whenever they get round to it. Run after deploying: it submits every
// URL in site/dist/sitemap.xml. The key is public by design; build.mjs serves it at /<key>.txt.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const INDEXNOW_KEY = 'fae17d6d5dc1a1161aa3364e5d48306e';

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sitemap = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'dist', 'sitemap.xml'), 'utf8');
  const urlList = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const { host } = new URL(urlList[0]);
  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host, key: INDEXNOW_KEY, keyLocation: `https://${host}/${INDEXNOW_KEY}.txt`, urlList }),
  });
  // 200 and 202 both mean accepted; 202 just means the key is still being checked.
  if (!res.ok) {
    console.error(`IndexNow: ${res.status} ${res.statusText} ${await res.text()}`);
    process.exit(1);
  }
  console.log(`IndexNow: submitted ${urlList.length} URLs (${res.status})`);
}
