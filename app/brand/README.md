# Brand assets

Source of truth for the FTW.AG mark used by the venue app.

```text
ftw-logo-source.jpg   original 2048x2048 export (painted gold monogram on near-black)
brand-set.png         review sheet of the generated set
```

Generated files live in `app/public/brand/` and in the `app/public/` root
(browser icons must sit at the root so `/favicon.ico` resolves).

| File | Size | Use |
|---|---|---|
| `public/favicon.ico` | 16, 32, 48 | browser tab, notifications (`sw.js`) |
| `public/favicon-16.png` | 16 | modern browsers |
| `public/favicon-32.png` | 32 | modern browsers, bookmarks |
| `public/apple-touch-icon.png` | 180 | iOS / iPadOS home screen |
| `public/icon-192.png` | 192 | PWA / install surfaces |
| `public/icon-512.png` | 512 | PWA / install surfaces |
| `public/brand/ftw-logo.png` | 512 | share cards, decks, partner one-pagers |
| `public/brand/ftw-mark.png` | 384 (transparent) | mark on dark surfaces, hero and deck use |
| `public/brand/ftw-mark-nav.png` | 192 tile | nav lockup icon (36px slot) |

The artwork is painted: the near-black field, the glow and the soft shadow are
part of the logo. Icons therefore use a full-bleed crop of the source rather
than a keyed mark pasted on a flat tile, which would show a seam and a dark
fringe. Corners are rounded with a 4x supersampled mask.

`ftw-mark-nav.png` is a 192px icon tile with the dark field baked in. The nav
brand sits on the light Pro theme as well as the dark Classic one, and on light
the pale paint in the transparent master disappears; the baked tile keeps the
logo legible on both without a per-theme override.

`ftw-mark.png` is the one asset that is keyed: a distance ramp separates paint
from field and the old field is unmixed out of the colour, so there is no grey
fringe on light surfaces. It is meant for dark backgrounds; on cream the pale
paint reads as highlight, not hole.

Small icons get an unsharp pass after downsampling, and the 192/512 tiles are
palettised to 256 colours: the painted gradients survive at icon size and the
512 file drops from ~420 KB to ~90 KB.

## Regenerate

```bash
python3 app/scripts/brand-icons.py
```

The script needs Pillow and numpy (bundled in the DSH runtime). It recomputes
every icon from `ftw-logo-source.jpg`.

## Wiring

`app/index.html` links the root icons and sets `theme-color` to the app
background. `app/public/demo-brand.js` still swaps the icon on the private
`ftwiz` demo host, rewriting every icon link so the FTW mark never leaks there.

The nav lockup is live: the mark sits before the wordmark in
`app/src/App.tsx` and is positioned by `.brand-mark` in
`app/src/styles/foundation.css` (46px inset on desktop, 28px mark below 480px).
The wordmark and its per-theme colour overrides are untouched, so Classic and
Pro keep their existing treatment.
