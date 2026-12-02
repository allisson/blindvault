#!/usr/bin/env python3
"""Draws the app icons into apps/web/public (D329): a dark rounded square with a white shield and
check, the app's own mark (the shield-check of its header) drawn as strokes.

Deterministic, standard library only. Run from the repository root after changing the drawing:
    python3 apps/web/build/icons.py
"""

import math
import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / 'public'
BACKGROUND = (0x18, 0x18, 0x1B)  # zinc-900
FOREGROUND = (0xFF, 0xFF, 0xFF)
RADIUS = 0.22  # corner radius of the "any" icon, as a fraction of its side
SAMPLES = 4  # per axis, for the antialiased edge of the rounded square
MASKABLE_SCALE = 0.8  # a maskable icon keeps the glyph in its 80% safe zone

# The glyph, in a 512 grid: the shield's outline and the check, each a stroke with round caps and
# joins. Android's adaptive icon draws the same paths (ic_launcher_foreground.xml).
STROKE = 30
SHIELD = 'M256 100l124 46v104c0 82-54 136-124 160c-70-24-124-78-124-160V146z'
CHECK = 'M200 258l40 40l74-80'
SHIELD_POINTS = [(256, 100), (380, 146), (380, 250)]
SHIELD_CURVES = [
    ((380, 250), (380, 332), (326, 386), (256, 410)),
    ((256, 410), (186, 386), (132, 332), (132, 250)),
]
SHIELD_CLOSE = [(132, 250), (132, 146), (256, 100)]
CHECK_POINTS = [(200, 258), (240, 298), (314, 218)]
CURVE_STEPS = 48


def cubic(p0, p1, p2, p3):
    points = []
    for i in range(CURVE_STEPS + 1):
        t = i / CURVE_STEPS
        u = 1 - t
        points.append(
            tuple(
                u**3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t**3 * d
                for a, b, c, d in zip(p0, p1, p2, p3)
            )
        )
    return points


def segments():
    """The glyph's centrelines as segments in the 512 grid."""
    lines = [SHIELD_POINTS] + [cubic(*c) for c in SHIELD_CURVES] + [SHIELD_CLOSE, CHECK_POINTS]
    return [(a, b) for line in lines for a, b in zip(line, line[1:])]


def distance(px, py, segs):
    best = math.inf
    for (ax, ay), (bx, by) in segs:
        dx, dy = bx - ax, by - ay
        length = dx * dx + dy * dy
        t = 0.0 if length == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / length))
        ex, ey = px - ax - t * dx, py - ay - t * dy
        best = min(best, ex * ex + ey * ey)
    return math.sqrt(best)


def in_rounded_square(x, y):
    r = RADIUS
    cx = min(max(x, r), 1 - r)
    cy = min(max(y, r), 1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def draw(size, maskable):
    """RGBA rows. A maskable icon fills the square."""
    scale = MASKABLE_SCALE if maskable else 1.0
    unit = 512 / (size * scale)  # grid units per pixel
    segs = segments()
    rows = []
    for py in range(size):
        row = bytearray([0])  # PNG filter: none
        for px in range(size):
            shape = 1.0
            if not maskable:
                inside = sum(
                    in_rounded_square(
                        (px + (sx + 0.5) / SAMPLES) / size, (py + (sy + 0.5) / SAMPLES) / size
                    )
                    for sy in range(SAMPLES)
                    for sx in range(SAMPLES)
                )
                shape = inside / (SAMPLES * SAMPLES)
            if shape == 0:
                row += bytes(4)
                continue
            gx = 256 + ((px + 0.5) / size - 0.5) * 512 / scale
            gy = 256 + ((py + 0.5) / size - 0.5) * 512 / scale
            # Coverage of the stroke from the distance to its centreline, one pixel of ramp.
            edge = (STROKE / 2 - distance(gx, gy, segs)) / unit + 0.5
            t = max(0.0, min(1.0, edge))
            rgb = [round(b + (f - b) * t) for b, f in zip(BACKGROUND, FOREGROUND)]
            row += bytes(rgb + [round(255 * shape)])
        rows.append(bytes(row))
    return b''.join(rows)


def png(size, pixels):
    def chunk(kind, data):
        return (
            struct.pack('>I', len(data))
            + kind
            + data
            + struct.pack('>I', zlib.crc32(kind + data) & 0xFFFFFFFF)
        )

    header = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    return (
        b'\x89PNG\r\n\x1a\n'
        + chunk(b'IHDR', header)
        + chunk(b'IDAT', zlib.compress(pixels, 9))
        + chunk(b'IEND', b'')
    )


def svg():
    s = 512
    fill = '#%02x%02x%02x' % BACKGROUND
    stroke = (
        f'fill="none" stroke="#fff" stroke-width="{STROKE}" '
        'stroke-linecap="round" stroke-linejoin="round"'
    )
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {s} {s}">'
        f'<rect width="{s}" height="{s}" rx="{RADIUS * s:g}" fill="{fill}"/>'
        f'<path d="{SHIELD}" {stroke}/>'
        f'<path d="{CHECK}" {stroke}/>'
        '</svg>\n'
    )


def main():
    OUT.mkdir(exist_ok=True)
    for name, size, maskable in [
        ('icon-128.png', 128, False),
        ('icon-192.png', 192, False),
        ('icon-512.png', 512, False),
        ('icon-maskable-512.png', 512, True),
        ('apple-touch-icon.png', 180, True),
    ]:
        (OUT / name).write_bytes(png(size, draw(size, maskable)))
    (OUT / 'icon.svg').write_text(svg())


if __name__ == '__main__':
    main()
