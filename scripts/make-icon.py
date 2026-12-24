"""Draws the app icon (design E3, 2026-11-25): the >_ prompt on a 9 x 7 dot matrix, lit like a hi-fi deck's
display. Lit dots have hot cores and bloom (white chevron, VFD-teal underscore), unlit cells stay faintly visible,
each chevron dot leaves a faint afterglow beside it, all in a recessed display window on a black tile.
Writes build/icon.png (256 px) and build/icon.ico (16-256 px). Usage: python scripts/make-icon.py"""
import os

from PIL import Image, ImageChops, ImageDraw, ImageFilter

K = 4  # supersampling: drawn at 1024, sized down
S = 256 * K
CH = [0, 1, 2, 3, 2, 1, 0]  # the chevron's column per row
X0, Y0, CELL, GAP = 34, 58, 17, 4  # the matrix, in 256 px units
WHITE_CORE, WHITE_MID = (255, 255, 255), (223, 230, 239)
VFD_CORE, VFD_MID = (242, 255, 253), (124, 242, 224)


def lit(r, c):
    if c in (CH[r], CH[r] + 1):
        return 'chev'
    if r == 6 and c in (6, 7, 8):
        return 'under'
    return None


def box(x, y, w, h):
    return [x * K, y * K, (x + w) * K - 1, (y + h) * K - 1]


def dot_sprite(core, mid):
    """A phosphor dot: hot core to the colour, its rim a little transparent."""
    d = CELL * K
    sprite = Image.new('RGBA', (d, d), (0, 0, 0, 0))
    px = sprite.load()
    c = (d - 1) / 2
    for y in range(d):
        for x in range(d):
            t = ((x - c) ** 2 + (y - c) ** 2) ** 0.5 / (d / 2)
            if t > 1:
                continue
            u = min(1, t / 0.45)
            rgb = tuple(round(core[i] + (mid[i] - core[i]) * u) for i in range(3))
            a = 255 if t < 0.45 else round(255 * (1 - 0.45 * (t - 0.45) / 0.55))
            edge = max(0.0, min(1.0, (1 - t) * d / 2))  # anti-aliased rim
            px[x, y] = (*rgb, round(a * edge))
    return sprite


def disc(alpha, rgb=(255, 255, 255)):
    d = CELL * K
    im = Image.new('RGBA', (d, d), (0, 0, 0, 0))
    ImageDraw.Draw(im).ellipse([0, 0, d - 1, d - 1], fill=(*rgb, round(255 * alpha)))
    return im


def over(im, paint):
    """Draws on a clear layer and blends it in (ImageDraw on RGBA replaces pixels, it never blends)."""
    layer = Image.new('RGBA', im.size, (0, 0, 0, 0))
    paint(ImageDraw.Draw(layer))
    im.alpha_composite(layer)


def draw():
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    g = ImageDraw.Draw(im)
    # the tile and its hairline rim
    g.rounded_rectangle(box(8, 8, 240, 240), radius=34 * K, fill=(11, 12, 14, 255))
    over(im, lambda d: d.rounded_rectangle(box(8, 8, 240, 240), radius=34 * K, outline=(255, 255, 255, 36), width=K))
    # the display window: dark glass, a soft inner shadow, a faint lit lower lip
    g.rounded_rectangle(box(26, 48, 204, 160), radius=6 * K, fill=(5, 7, 8, 255))
    shade = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(shade).rounded_rectangle(box(26, 48, 204, 160), radius=6 * K, outline=(0, 0, 0, 180), width=6 * K)
    shade = shade.filter(ImageFilter.GaussianBlur(6 * K))
    mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle(box(26, 48, 204, 160), radius=6 * K, fill=255)
    shade.putalpha(ImageChops.multiply(shade.getchannel('A'), mask))
    im.alpha_composite(shade)
    over(im, lambda d: d.rounded_rectangle(box(26, 48, 204, 160), radius=6 * K, outline=(255, 255, 255, 18), width=K))
    over(im, lambda d: d.rectangle(box(32, 207, 192, 1), fill=(255, 255, 255, 31)))
    # unlit cells and afterglow
    ghost, after = disc(0.035), disc(0.2, WHITE_MID)
    for r in range(7):
        for c in range(9):
            if lit(r, c):
                continue
            at = ((X0 + c * (CELL + GAP)) * K, (Y0 + r * (CELL + GAP)) * K)
            im.alpha_composite(after if c < 5 and c == CH[r] + 2 else ghost, at)
    # the lit dots, then their bloom three times under them
    lights = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    chev, under = dot_sprite(WHITE_CORE, WHITE_MID), dot_sprite(VFD_CORE, VFD_MID)
    for r in range(7):
        for c in range(9):
            k = lit(r, c)
            if k:
                lights.alpha_composite(chev if k == 'chev' else under, ((X0 + c * (CELL + GAP)) * K, (Y0 + r * (CELL + GAP)) * K))
    bloom = lights.filter(ImageFilter.GaussianBlur(4 * K))
    for _ in range(3):
        im.alpha_composite(bloom)
    im.alpha_composite(lights)
    return im


root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'build')
big = draw()
icon = big.resize((256, 256), Image.LANCZOS)
icon.save(os.path.join(root, 'icon.png'))
sizes = [16, 24, 32, 48, 64, 128, 256]
# Bitmap entries, not PNG: the shell's icon extraction (taskbar, Start, the shortcut) can drop PNG-packed small
# sizes and fall back to electron.exe's own icon.
icon.save(os.path.join(root, 'icon.ico'), sizes=[(s, s) for s in sizes], bitmap_format='bmp', append_images=[big.resize((s, s), Image.LANCZOS) for s in sizes])
print('wrote build/icon.png and build/icon.ico')
