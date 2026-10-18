# biubiubiu brand

A notification bubble flying forward, with three speed trails behind it: *biu · biu · biu*.

## Source of truth

`public/Icon.svg` is the master artwork. After editing it, run:

```bash
npm run brand
```

That regenerates every derived file below from the glyph in the master. The glyph paths are
also inlined in `app/components/brand.tsx` (for the header, loader and splash); update them
there if the shape changes.

## Colours

| Role | Hex |
|---|---|
| Brand blue (tiles, splash, theme colour, light UI accent) | `#0007CB` |
| Brand blue on dark UI (accent only, never the tile) | `#588CFF` |
| Bubble on blue | `#FFFFFF` |
| Trails on blue | `#A5F3FC` |
| Trails on light UI (glyph only) | `#22D3EE` |

## Files (in `public/`)

| File | Use |
|---|---|
| `favicon.svg`, `favicon.ico` (16/32/48) | Browser tab: glyph only, transparent. The SVG turns white/cyan on dark browser chrome; the ICO stays blue/cyan |
| `apple-touch-icon.png` (180) | iOS home screen; full bleed, iOS rounds the corners |
| `icon-192.png`, `icon-512.png` | PWA `any` icons, pre-rounded |
| `icon-maskable-192.png`, `icon-maskable-512.png` | PWA `maskable` icons; glyph inside the 80% safe zone |
| `badge-96.png` | Android notification badge (white, alpha only) |
| `glyph.svg` | Glyph alone on transparent, for docs and the README |
| `splash/*.png` | iOS launch images, one per screen size listed in `app/lib/splash-screens.json` |

## In the app

- **Header:** `<BrandGlyph className="h-5 w-auto" />`, the glyph without the tile.
- **Loading:** `<BiuLoader label={…} />`. The trails fire one after another and the bubble
  nudges forward; with reduced motion the trails only pulse.
- **Launch:** `<SplashScreen />` covers the client app until it knows the device state. In the
  installed app it is brand blue with a 140px glyph, exactly where the iOS launch image puts it, so
  the static image hands over to the animated one without a jump. In a browser tab it is a
  smaller glyph on the page background. Android builds its own launch screen from the manifest's
  `background_color` and icons.

## Don't

- Don't add the notification dot back, outline the bubble, or recolour the trails per state.
- Don't put the cyan trails on white; use `#22D3EE` there (or the glyph via `BrandGlyph`, which
  picks the right colours).
