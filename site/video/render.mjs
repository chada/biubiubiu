#!/usr/bin/env node
// Renders the hero video (site/video) into site/src/video: an H.264 MP4 and a poster per
// locale and theme. Output is committed, so a site build never needs Chrome.
//   node site/video/render.mjs                 all locales, both themes
//   node site/video/render.mjs en light        one variant
//   node site/video/render.mjs --stills 0,300 [locale] [theme]  PNG stills, for review
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '@remotion/bundler';
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer';
import { webpackOverride } from './webpack.ts';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'src', 'video');
const LOCALES = ['en', 'es', 'ja', 'ko', 'zh'];
const THEMES = ['light', 'dark'];
// The poster: the agent scene with the question open on the phone.
const POSTER_FRAME = 490;

const args = process.argv.slice(2);
const stills = args[0] === '--stills' ? args[1].split(',').map(Number) : null;
const rest = stills ? args.slice(2) : args;
const [locales, themes] = [rest[0] ? [rest[0]] : stills ? ['en'] : LOCALES, rest[1] ? [rest[1]] : stills ? ['light'] : THEMES];

const serveUrl = await bundle({ entryPoint: join(here, 'index.ts'), webpackOverride });
mkdirSync(out, { recursive: true });

for (const locale of locales) {
  for (const theme of themes) {
    const inputProps = { locale, theme };
    const composition = await selectComposition({ serveUrl, id: 'hero', inputProps });
    const name = `hero-${locale}-${theme}`;
    if (stills) {
      const dir = join(here, '.stills');
      mkdirSync(dir, { recursive: true });
      for (const frame of stills) {
        await renderStill({ serveUrl, composition, inputProps, frame, output: join(dir, `${locale}-${theme}-${frame}.png`) });
        console.log(`still ${frame}`);
      }
      continue;
    }
    await renderStill({ serveUrl, composition, inputProps, frame: POSTER_FRAME, output: join(out, `${name}.jpg`), imageFormat: 'jpeg', jpegQuality: 82 });
    await renderMedia({
      serveUrl,
      composition,
      inputProps,
      codec: 'h264',
      crf: 26,
      pixelFormat: 'yuv420p',
      x264Preset: 'slow',
      muted: true,
      outputLocation: join(out, `${name}.mp4`),
      onProgress: ({ progress }) => process.stdout.write(`\r${name} ${Math.round(progress * 100)}%  `),
    });
    console.log();
  }
}
