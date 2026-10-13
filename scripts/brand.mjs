#!/usr/bin/env node
// Generates the biubiubiu icon set from the master artwork in public/Icon.svg:
// favicons, PWA icons (any + maskable), the Apple touch icon, the notification
// badge and the iOS launch images. Re-run after editing the master artwork.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'public');
const splashScreens = JSON.parse(readFileSync(join(root, 'app/lib/splash-screens.json'), 'utf8'));

const BRAND = {
  indigo: '#4F46E5',
  cyan: '#A5F3FC',
  white: '#FFFFFF',
};

// --- Glyph, taken from the master artwork ---------------------------------
const master = readFileSync(join(pub, 'Icon.svg'), 'utf8');
const bubble = master.match(/<path d="([^"]+)" id="bubble"/)?.[1];
const trailsBlock = master.match(/<g id="trails"[^>]*>([\s\S]*?)<\/g>/)?.[1] ?? '';
const trails = [...trailsBlock.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]);
if (!bubble || trails.length !== 3) throw new Error('public/Icon.svg: expected #bubble and three paths in #trails');

// Glyph coordinate space (before the artboard's translate): 447 wide, 259 tall.
// The bubble body (not the tail) is what gets centred, as in the master artwork.
const GLYPH_W = 447;
const BODY_CX = 223.5;
const BODY_CY = 100.2;

function glyph({ cx, cy, width, bubbleFill, trailFill }) {
  const s = width / GLYPH_W;
  const tx = cx - BODY_CX * s;
  const ty = cy - BODY_CY * s;
  return `<g transform="translate(${tx.toFixed(3)} ${ty.toFixed(3)}) scale(${s.toFixed(5)})">
    <path d="${bubble}" fill="${bubbleFill}"/>
    <g transform="translate(0 10)" fill="${trailFill}">${trails.map((d) => `<path d="${d}"/>`).join('')}</g>
  </g>`;
}

const svg = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

/** Square app tile. `radius` is a fraction of the size (0 = full bleed); `scale` is glyph width / tile size. */
function tile(size, { radius = 0, scale, bg = BRAND.indigo, bubbleFill = BRAND.white, trailFill = BRAND.cyan }) {
  const rx = radius * size;
  return svg(
    size,
    size,
    `<rect width="${size}" height="${size}" rx="${rx}" fill="${bg}"/>` +
      glyph({ cx: size / 2, cy: size / 2, width: size * scale, bubbleFill, trailFill })
  );
}

// Proportions. The master artwork uses 447/512 of the width.
const MASTER_SCALE = GLYPH_W / 512;
const ROUNDED = 0.225; // iOS-like corner radius
const MASKABLE_SCALE = 0.7; // keeps the glyph inside the 80% safe-zone circle
const SPLASH_GLYPH_PT = 140; // glyph width on launch screens, in CSS px; matches .biu-splash

const png = (svgText, file) => sharp(Buffer.from(svgText)).png({ compressionLevel: 9 }).toFile(join(pub, file));

/** Minimal ICO container holding PNG images. */
function ico(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(data.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((i) => i.data)]);
}

// --- Outputs ----------------------------------------------------------------
// Favicon: the glyph alone on a transparent square, centred on its full height
// (tail included) so it uses the whole tab slot. The SVG switches to light
// colours on dark browser chrome; the ICO keeps the light-chrome colours.
const GLYPH_H = 259;
const faviconGlyph = (bubbleFill, trailFill) =>
  glyph({ cx: 256, cy: 256 - (GLYPH_H / 2 - BODY_CY) * (512 / GLYPH_W), width: 512, bubbleFill, trailFill });
const favicon = svg(512, 512, faviconGlyph(BRAND.indigo, '#22D3EE'));
writeFileSync(
  join(pub, 'favicon.svg'),
  svg(
    512,
    512,
    `<style>.b{fill:${BRAND.indigo}}.t{fill:#22D3EE}` +
      `@media (prefers-color-scheme: dark){.b{fill:${BRAND.white}}.t{fill:${BRAND.cyan}}}</style>` +
      faviconGlyph('', '').replace('fill=""', 'class="b"').replace('fill=""', 'class="t"')
  )
);
const icoSizes = [16, 32, 48];
const icoImages = await Promise.all(
  icoSizes.map(async (size) => ({ size, data: await sharp(Buffer.from(favicon)).resize(size, size).png().toBuffer() }))
);
writeFileSync(join(pub, 'favicon.ico'), ico(icoImages));

// iOS adds its own rounded corners: full bleed, exactly the master composition.
await png(tile(180, { scale: MASTER_SCALE }), 'apple-touch-icon.png');

// PWA "any" icons (desktop install, Windows/macOS docks): pre-rounded.
for (const size of [192, 512]) {
  await png(tile(size, { radius: ROUNDED, scale: 0.8 }), `icon-${size}.png`);
  await png(tile(size, { scale: MASKABLE_SCALE }), `icon-maskable-${size}.png`);
}

// Android status-bar badge: only the alpha channel is used, so render it solid white.
await png(
  svg(96, 96, glyph({ cx: 48, cy: 44, width: 88, bubbleFill: BRAND.white, trailFill: BRAND.white })),
  'badge-96.png'
);

// Glyph on its own, for docs and the README.
writeFileSync(
  join(pub, 'glyph.svg'),
  svg(447, 259, glyph({ cx: BODY_CX, cy: BODY_CY, width: GLYPH_W, bubbleFill: BRAND.indigo, trailFill: '#22D3EE' }))
);

// iOS launch images, one per device size; the glyph matches the in-app splash.
mkdirSync(join(pub, 'splash'), { recursive: true });
for (const { width, height, ratio } of splashScreens) {
  const w = width * ratio;
  const h = height * ratio;
  const body =
    `<rect width="${w}" height="${h}" fill="${BRAND.indigo}"/>` +
    glyph({ cx: w / 2, cy: h / 2, width: SPLASH_GLYPH_PT * ratio, bubbleFill: BRAND.white, trailFill: BRAND.cyan });
  await sharp(Buffer.from(svg(w, h, body)))
    .png({ compressionLevel: 9, palette: true })
    .toFile(join(pub, 'splash', `${w}x${h}.png`));
}

console.log(`Wrote favicons, app icons, badge, glyph and ${splashScreens.length} launch images to public/.`);
