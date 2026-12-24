#!/usr/bin/env python3
"""Generate FTW.AG favicons and logo assets from app/brand/ftw-logo-source.jpg.

The source is the painterly gold FTW monogram on a near-black field. We key the
mark off that field to get a transparent master, then compose the icon set.

Run from the repo root:
    python3 app/scripts/brand-icons.py
"""

import io
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "app" / "brand" / "ftw-logo-source.jpg"
PUBLIC = ROOT / "app" / "public"
BRAND = PUBLIC / "brand"

BG = np.array([16.5, 16.5, 17.5])  # sampled flat field of the source
TILE = (17, 17, 18, 255)  # icon tile, matched to the source field
KEY_LO, KEY_HI = 8.0, 26.0  # distance ramp used to separate mark from field


def key_mark() -> Image.Image:
    """Crop the mark and return gold-on-transparent RGBA."""
    im = Image.open(SRC).convert("RGB")
    a = np.asarray(im).astype(np.float32)

    # Bounding box of the mark: the field is neutral, the mark is saturated.
    sat = a.max(axis=2) - a.min(axis=2)
    ys, xs = np.where(sat > 25)
    x0, y0, x1, y1 = xs.min(), ys.min(), xs.max() + 1, ys.max() + 1

    # A little air around the mark so we do not clip the paint texture.
    pad = round(max(x1 - x0, y1 - y0) * 0.06)
    x0, y0 = max(0, x0 - pad), max(0, y0 - pad)
    x1, y1 = min(a.shape[1], x1 + pad), min(a.shape[0], y1 + pad)

    px = a[y0:y1, x0:x1]
    dist = np.linalg.norm(px - BG, axis=2)

    # Distance key: field falls away, paint stays solid. Unmix the old field so
    # the transparent master has no grey fringe on light surfaces.
    alpha = np.clip((dist - KEY_LO) / (KEY_HI - KEY_LO), 0.0, 1.0)
    alpha[alpha < 0.04] = 0.0
    safe = np.maximum(alpha, 1e-3)[..., None]
    rgb = np.clip((px - BG * (1.0 - alpha[..., None])) / safe, 0.0, 255.0)

    mark = Image.fromarray(np.dstack([rgb, alpha * 255.0]).astype(np.uint8), "RGBA")
    bbox = mark.getbbox()
    return mark.crop(bbox)


def _downscale(img: Image.Image, width: int) -> Image.Image:
    """Halve repeatedly before the final resize so paint texture does not alias."""
    w, h = img.size
    while w // 2 >= width * 2 and h // 2 >= width * 2:
        w, h = w // 2, h // 2
        img = img.resize((w, h), Image.LANCZOS)
    return img.resize((width, max(1, round(img.height * width / img.width))), Image.LANCZOS)


def plate(mark: Image.Image, size: int, radius: float = 0.0) -> Image.Image:
    """Full-bleed icon tile: the painted field is the artwork, so no compositing seam."""
    scaled = _downscale(mark, size)
    # Composite over the icon field BEFORE dropping alpha. Converting RGBA
    # straight to RGB exposes the coloured pixels hidden under alpha, which
    # becomes visible as stray specks at favicon sizes.
    canvas = Image.new("RGBA", (size, size), TILE)
    canvas.alpha_composite(scaled, ((size - scaled.width) // 2, (size - scaled.height) // 2))
    canvas = canvas.convert("RGB")
    if size <= 64:
        # Small sizes get a little local contrast back after downsampling.
        canvas = canvas.filter(ImageFilter.UnsharpMask(radius=1, percent=60, threshold=0))
    if radius > 0:
        mask = Image.new("L", (size * 4, size * 4), 0)
        ImageDraw.Draw(mask).rounded_rectangle(
            (0, 0, size * 4 - 1, size * 4 - 1), radius=round(size * 4 * radius), fill=255
        )
        mask = mask.resize((size, size), Image.LANCZOS)
        out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        out.paste(canvas, (0, 0), mask)
        return out
    return canvas.convert("RGBA")


def logo_tile(mark: Image.Image, size: int, ratio: float) -> Image.Image:
    """Square share/deck tile: flat field with the keyed mark centered."""
    canvas = Image.new("RGBA", (size, size), TILE)
    m = _downscale(mark, max(1, round(size * ratio)))
    canvas.alpha_composite(m, ((size - m.width) // 2, (size - m.height) // 2))
    return canvas


def save_png(img: Image.Image, path: Path, quantize: bool = False) -> None:
    """Save a PNG, optionally palettised. The painted gold gradients survive 256
    colours at icon sizes and the file drops from ~420 KB to ~90 KB."""
    if quantize:
        img = img.quantize(colors=256, method=Image.FASTOCTREE)
    img.save(path, optimize=True)


def write_ico(frames: list[Image.Image], path: Path) -> None:
    """Write a multi-resolution ICO with PNG payloads (one crisp render per size)."""
    blobs = []
    for frame in frames:
        buf = io.BytesIO()
        frame.save(buf, format="PNG", optimize=True)
        blobs.append(buf.getvalue())

    header = struct.pack("<HHH", 0, 1, len(frames))
    offset = 6 + 16 * len(frames)
    entries = b""
    for frame, blob in zip(frames, blobs):
        w, h = frame.size
        entries += struct.pack(
            "<BBBBHHII", w % 256, h % 256, 0, 0, 1, 32, len(blob), offset
        )
        offset += len(blob)

    path.write_bytes(header + entries + b"".join(blobs))


def main() -> None:
    BRAND.mkdir(parents=True, exist_ok=True)

    mark = key_mark()
    print(f"mark {mark.size[0]}x{mark.size[1]}")

    # Transparent master for dark surfaces and the header. Painterly texture
    # makes PNG large, so 384px keeps the file under ~260 KB.
    _downscale(mark, 384).save(BRAND / "ftw-mark.png", optimize=True)

    # Header lockup mark: a 36px icon tile. Baking the dark field in keeps the
    # mark legible on the light Pro theme, where the pale paint would vanish.
    plate(mark, 192, 0.14).save(BRAND / "ftw-mark-nav.png", optimize=True)

    # Share / deck tile.
    logo_tile(mark, 512, 0.66).save(BRAND / "ftw-logo.png", optimize=True)

    # The painted field is part of the mark, so browser icons are full-bleed
    # crops with rounded corners: no tile seam, no keyed fringe.
    plate(mark, 16, 0.10).save(PUBLIC / "favicon-16.png", optimize=True)
    plate(mark, 32, 0.12).save(PUBLIC / "favicon-32.png", optimize=True)
    write_ico(
        [plate(mark, 16, 0.10), plate(mark, 32, 0.12), plate(mark, 48, 0.14)],
        PUBLIC / "favicon.ico",
    )

    # iOS home screen icon: full-bleed square, iOS applies its own mask.
    plate(mark, 180).save(PUBLIC / "apple-touch-icon.png", optimize=True)

    # PWA / install tiles.
    save_png(plate(mark, 192), PUBLIC / "icon-192.png", quantize=True)
    save_png(plate(mark, 512), PUBLIC / "icon-512.png", quantize=True)

    for p in sorted(
        list(PUBLIC.glob("favicon*"))
        + list(PUBLIC.glob("icon-*.png"))
        + list(PUBLIC.glob("apple-touch-icon.png"))
        + list(BRAND.glob("*.png"))
    ):
        print(f"{p.relative_to(ROOT)}  {p.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
