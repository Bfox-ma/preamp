"""Draws the Preamp app icon: the >_ prompt on a 9 x 7 square-pixel VFD matrix, lit like a hi-fi deck's
display. Lit cells have hot cores and phosphor bloom (white chevron, VFD-teal bottom underscore), unlit cells stay
faintly visible, each chevron cell leaves a faint afterglow beside it, all in a recessed display window on a dark tile.
Writes build/icon.png (256 px) and build/icon.ico (16-256 px). Usage: python scripts/make-icon.py"""
import os

from PIL import Image, ImageChops, ImageDraw, ImageFilter

K = 4  # supersampling: drawn at 1024, sized down
S = 256 * K
CH = [0, 1, 2, 3, 2, 1, 0]  # chevron column per row
X0, Y0, CELL, GAP = 34, 58, 17, 4  # matrix layout in 256 px units
WHITE_CORE, WHITE_MID = (255, 255, 255), (223, 230, 239)
VFD_CORE, VFD_MID = (232, 255, 251), (92, 235, 212)


def lit(r, c):
    if c in (CH[r], CH[r] + 1):
        return 'chev'
    if r == 6 and c in (6, 7, 8):
        return 'under'
    return None


def box(x, y, w, h):
    return [x * K, y * K, (x + w) * K - 1, (y + h) * K - 1]


def sq_sprite(d, core, mid, rad_ratio=0.22):
    """A square-pixel VFD phosphor cell with rounded corners and a hot inner core."""
    im = Image.new('RGBA', (d, d), (0, 0, 0, 0))
    rad = max(2, round(d * rad_ratio))
    g = ImageDraw.Draw(im)
    g.rounded_rectangle([0, 0, d - 1, d - 1], radius=rad, fill=(*mid, 255))
    pad = max(1, round(d * 0.18))
    g.rounded_rectangle([pad, pad, d - 1 - pad, d - 1 - pad], radius=max(1, rad - 1), fill=(*core, 255))
    return im


def sq_ghost(d, alpha, rgb=(255, 255, 255), rad_ratio=0.22):
    im = Image.new('RGBA', (d, d), (0, 0, 0, 0))
    rad = max(2, round(d * rad_ratio))
    ImageDraw.Draw(im).rounded_rectangle([0, 0, d - 1, d - 1], radius=rad, fill=(*rgb, round(255 * alpha)))
    return im


def color_bloom(size, mask_im, rgb, radius, strength=1.0):
    """Pure-color alpha bloom so transparent layers never pick up dark RGB fringing."""
    a = mask_im.getchannel('A').filter(ImageFilter.GaussianBlur(radius))
    if strength != 1.0:
        a = a.point(lambda v: min(255, round(v * strength)))
    glow = Image.new('RGBA', size, (*rgb, 0))
    glow.putalpha(a)
    return glow


def over(im, paint):
    """Draws on a clear layer and blends it in (ImageDraw on RGBA replaces pixels, it never blends)."""
    layer = Image.new('RGBA', im.size, (0, 0, 0, 0))
    paint(ImageDraw.Draw(layer))
    im.alpha_composite(layer)


def draw():
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    g = ImageDraw.Draw(im)
    # tile and hairline rim
    g.rounded_rectangle(box(8, 8, 240, 240), radius=34 * K, fill=(11, 12, 14, 255))
    over(im, lambda d: d.rounded_rectangle(box(8, 8, 240, 240), radius=34 * K, outline=(255, 255, 255, 38), width=K))
    # recessed display window: dark glass, soft inner shadow, faint lit lower lip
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
    # unlit cells and chevron afterglow
    ghost = sq_ghost(CELL * K, 0.04)
    after = sq_ghost(CELL * K, 0.18, WHITE_MID)
    for r in range(7):
        for c in range(9):
            if lit(r, c):
                continue
            at = ((X0 + c * (CELL + GAP)) * K, (Y0 + r * (CELL + GAP)) * K)
            im.alpha_composite(after if c < 5 and c == CH[r] + 2 else ghost, at)
    # lit square-pixel phosphor cells + pure-alpha bloom
    w_layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    t_layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    chev = sq_sprite(CELL * K, WHITE_CORE, WHITE_MID)
    under = sq_sprite(CELL * K, VFD_CORE, VFD_MID)
    for r in range(7):
        for c in range(9):
            k = lit(r, c)
            if k:
                at = ((X0 + c * (CELL + GAP)) * K, (Y0 + r * (CELL + GAP)) * K)
                (w_layer if k == 'chev' else t_layer).alpha_composite(chev if k == 'chev' else under, at)
    im.alpha_composite(color_bloom((S, S), w_layer, WHITE_MID, 4 * K, 0.9))
    im.alpha_composite(color_bloom((S, S), t_layer, VFD_MID, 5 * K, 1.15))
    im.alpha_composite(w_layer)
    im.alpha_composite(t_layer)
    return im


if __name__ == '__main__':
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'build')
    os.makedirs(root, exist_ok=True)
    big = draw()
    icon = big.resize((256, 256), Image.LANCZOS)
    icon.save(os.path.join(root, 'icon.png'))
    sizes = [16, 24, 32, 48, 64, 128, 256]
    # Bitmap entries, not PNG: the shell's icon extraction (taskbar, Start, the shortcut) can drop PNG-packed small
    # sizes and fall back to electron.exe's own icon.
    icon.save(
        os.path.join(root, 'icon.ico'),
        sizes=[(s, s) for s in sizes],
        bitmap_format='bmp',
        append_images=[big.resize((s, s), Image.LANCZOS) for s in sizes],
    )
    print('wrote build/icon.png and build/icon.ico')
