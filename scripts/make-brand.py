"""Draws Preamp's brand assets (Option 4: orthogonal 9 x 7 square-pixel VFD >_ prompt + geometric PREAMP wordmark, the
word's capitals exactly as tall as the matrix):
- docs/assets/wordmark-dark.png (960 x 220, transparent, for dark surfaces)
- docs/assets/wordmark-light.png (960 x 220, transparent, for light surfaces)
- docs/assets/social-preview.png (1280 x 640, GitHub repository social preview banner)
Usage: python scripts/make-brand.py"""
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

CH = [0, 1, 2, 3, 2, 1, 0]
WHITE_CORE, WHITE_MID = (255, 255, 255), (223, 230, 239)
VFD_CORE, VFD_MID = (232, 255, 251), (92, 235, 212)
INK_DARK = (18, 20, 23)
TEAL_LIGHT = (24, 154, 140)
DARK_BG = (11, 12, 14, 255)


def pick_font(size):
    font_dirs = [r'C:\Windows\Fonts', '/usr/share/fonts', '/System/Library/Fonts']
    candidates = ['GOTHICB.TTF', 'bahnschrift.ttf', 'segoeuib.ttf', 'arialbd.ttf']
    for d in font_dirs:
        for name in candidates:
            p = os.path.join(d, name)
            if os.path.exists(p):
                return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def sq_sprite(d, core, mid, glow=True, rad_ratio=0.22):
    im = Image.new('RGBA', (d, d), (0, 0, 0, 0))
    rad = max(2, round(d * rad_ratio))
    g = ImageDraw.Draw(im)
    if glow:
        g.rounded_rectangle([0, 0, d - 1, d - 1], radius=rad, fill=(*mid, 255))
        pad = max(1, round(d * 0.18))
        g.rounded_rectangle([pad, pad, d - 1 - pad, d - 1 - pad], radius=max(1, rad - 1), fill=(*core, 255))
    else:
        g.rounded_rectangle([0, 0, d - 1, d - 1], radius=rad, fill=(*core, 255))
    return im


def color_bloom(size, mask_im, rgb, radius, strength=1.0):
    """Pure-color alpha bloom so transparent PNGs never pick up dark RGB fringing."""
    a = mask_im.getchannel('A').filter(ImageFilter.GaussianBlur(radius))
    if strength != 1.0:
        a = a.point(lambda v: min(255, round(v * strength)))
    glow = Image.new('RGBA', size, (*rgb, 0))
    glow.putalpha(a)
    return glow


def over(im, paint):
    layer = Image.new('RGBA', im.size, (0, 0, 0, 0))
    paint(ImageDraw.Draw(layer))
    im.alpha_composite(layer)


def measure_tracked(text, font, tracking):
    g = ImageDraw.Draw(Image.new('RGBA', (10, 10)))
    return sum(g.textlength(ch, font=font) + (tracking if i < len(text) - 1 else 0) for i, ch in enumerate(text))


def draw_tracked(canvas, text, x0, cy, font, fill, tracking):
    g = ImageDraw.Draw(canvas)
    bb = g.textbbox((0, 0), text, font=font)
    h = bb[3] - bb[1]
    y = round(cy - h / 2.0 - bb[1])
    x = x0
    for i, ch in enumerate(text):
        g.text((x, y), ch, font=font, fill=fill)
        x += g.textlength(ch, font=font) + (tracking if i < len(text) - 1 else 0)


WORD = 'PREAMP'


def cap_font(cap_h):
    """The font whose capitals stand exactly cap_h tall, so the word fills the same height as the matrix."""
    g = ImageDraw.Draw(Image.new('RGBA', (10, 10)))
    size = 200
    for _ in range(3):  # proportional guess, then settle the rounding
        bb = g.textbbox((0, 0), WORD, font=pick_font(size))
        size = max(1, round(size * cap_h / (bb[3] - bb[1])))
    return pick_font(size), size


def lockup_metrics(scale):
    cell = round(18 * scale)
    gap = round(6 * scale)
    pitch = cell + gap
    mat_w = 9 * pitch - gap
    mat_h = 7 * pitch - gap
    gap_to_word = round(2.6 * pitch)  # clear air between the cursor and the P, at the word's full height
    font, size = cap_font(mat_h)
    tracking = round(size * 0.16)
    total_w = mat_w + gap_to_word + measure_tracked(WORD, font, tracking)
    return cell, gap, pitch, mat_w, mat_h, gap_to_word, font, tracking, total_w


def fit_scale(want, max_w):
    """The largest scale up to want whose lockup is at most max_w wide."""
    return min(want, want * max_w / lockup_metrics(want)[-1])


def draw_lockup(canvas, cx, cy, scale, mode):
    cell, gap, pitch, mat_w, mat_h, gap_to_word, font, tracking, total_w = lockup_metrics(scale)
    word = WORD

    x0 = round(cx - total_w / 2.0)
    y0 = round(cy - mat_h / 2.0)

    if mode == 'dark':
        sp_main = sq_sprite(cell, WHITE_CORE, WHITE_MID, glow=True)
        sp_teal = sq_sprite(cell, VFD_CORE, VFD_MID, glow=True)
        w_layer = Image.new('RGBA', canvas.size, (0, 0, 0, 0))
        t_layer = Image.new('RGBA', canvas.size, (0, 0, 0, 0))
        for r in range(7):
            w_layer.alpha_composite(sp_main, (x0 + CH[r] * pitch, y0 + r * pitch))
            w_layer.alpha_composite(sp_main, (x0 + (CH[r] + 1) * pitch, y0 + r * pitch))
        for c in (6, 7, 8):
            t_layer.alpha_composite(sp_teal, (x0 + c * pitch, y0 + 6 * pitch))
        canvas.alpha_composite(color_bloom(canvas.size, w_layer, WHITE_MID, round(5 * scale), 0.75))
        canvas.alpha_composite(color_bloom(canvas.size, t_layer, VFD_MID, round(6 * scale), 1.1))
        canvas.alpha_composite(w_layer)
        canvas.alpha_composite(t_layer)
        text_fill = (242, 245, 249, 255)
    else:
        sp_main = sq_sprite(cell, INK_DARK, INK_DARK, glow=False)
        sp_teal = sq_sprite(cell, TEAL_LIGHT, TEAL_LIGHT, glow=False)
        for r in range(7):
            canvas.alpha_composite(sp_main, (x0 + CH[r] * pitch, y0 + r * pitch))
            canvas.alpha_composite(sp_main, (x0 + (CH[r] + 1) * pitch, y0 + r * pitch))
        for c in (6, 7, 8):
            canvas.alpha_composite(sp_teal, (x0 + c * pitch, y0 + 6 * pitch))
        text_fill = (*INK_DARK, 255)

    draw_tracked(canvas, word, x0 + mat_w + gap_to_word, cy, font, text_fill, tracking)
    return total_w, mat_h


def build_wordmarks(assets_dir):
    K = 2
    W, H = 960, 220
    for mode in ('dark', 'light'):
        im = Image.new('RGBA', (W * K, H * K), (0, 0, 0, 0))
        draw_lockup(im, (W * K) / 2, (H * K) / 2, fit_scale(0.92 * K, (W - 60) * K), mode)
        out = im.resize((W, H), Image.LANCZOS)
        out.save(os.path.join(assets_dir, f'wordmark-{mode}.png'))
        print(f'wrote docs/assets/wordmark-{mode}.png')


def build_social_preview(assets_dir):
    K = 2
    W, H = 1280, 640
    im = Image.new('RGBA', (W * K, H * K), DARK_BG)
    pad = 28 * K
    line_col = (255, 255, 255, 26)
    tick_col = (255, 255, 255, 64)
    over(im, lambda d: d.rectangle([pad, pad, W * K - pad, H * K - pad], outline=line_col, width=K))
    tl = 14 * K
    for x, y, dx, dy in [
        (pad, pad, 1, 1),
        (W * K - pad, pad, -1, 1),
        (pad, H * K - pad, 1, -1),
        (W * K - pad, H * K - pad, -1, -1),
    ]:
        over(
            im,
            lambda d, x=x, y=y, dx=dx, dy=dy: (
                d.line([(x, y), (x + dx * tl, y)], fill=tick_col, width=K),
                d.line([(x, y), (x, y + dy * tl)], fill=tick_col, width=K),
            ),
        )

    lock_y = round(H * K * 0.43)
    total_w, _ = draw_lockup(im, (W * K) / 2, lock_y, fit_scale(0.96 * K, W * K * 0.72), 'dark')

    rule_y = round(H * K * 0.625)
    rx0 = round((W * K - total_w) / 2)
    rx1 = round((W * K + total_w) / 2)
    over(im, lambda d: d.line([(rx0, rule_y), (rx1, rule_y)], fill=(255, 255, 255, 34), width=K))

    sub_font = pick_font(22 * K)
    sub = 'CLAUDE  \u00b7  CODEX  \u00b7  ANTIGRAVITY'
    sub_y = round(H * K * 0.695)
    sub_tr = round(6 * K)
    sub_w = measure_tracked(sub, sub_font, sub_tr)
    draw_tracked(im, sub, round((W * K - sub_w) / 2), sub_y, sub_font, (158, 168, 180, 255), sub_tr)

    lamp_sz = 10 * K
    lamp = sq_sprite(lamp_sz, VFD_CORE, VFD_MID, glow=True, rad_ratio=0.5)
    lx, ly = W * K - pad - 24 * K, H * K - pad - 24 * K
    l_layer = Image.new('RGBA', im.size, (0, 0, 0, 0))
    l_layer.alpha_composite(lamp, (lx, ly))
    im.alpha_composite(color_bloom(im.size, l_layer, VFD_MID, 6 * K, 1.3))
    im.alpha_composite(l_layer)

    out = im.resize((W, H), Image.LANCZOS).convert('RGB')
    out.save(os.path.join(assets_dir, 'social-preview.png'))
    print('wrote docs/assets/social-preview.png')


if __name__ == '__main__':
    assets_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs', 'assets')
    os.makedirs(assets_dir, exist_ok=True)
    build_wordmarks(assets_dir)
    build_social_preview(assets_dir)
