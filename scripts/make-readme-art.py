"""Draws the README art in docs/readme/: banner.svg, the PREAMP faceplate (the name on the icon's lit square-pixel matrix, three
channel meters that move, transport keys and silkscreen labels; colours from the Studio tokens in
src/renderer/src/styles.css), and, given a folder of demo screenshots, the hero and tour images (cropped to what each
caption is about, TOUR) and palettes.png, the Details meters under four display palettes side by side.
Usage: python scripts/make-readme-art.py [shotsDir]   (scripts/readme-shots.sh makes the shots and runs this)"""
import os
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(ROOT, 'docs', 'readme')

# Studio tokens
CHASSIS_HI, CHASSIS_LO = '#17191c', '#0b0c0e'
WINDOW = '#050607'
LABEL = '#8e939b'
KEY_INK = '#b4b8be'
UNLIT = '#16191d'
WHITE_MID = '#dfe6ef'
VFD = '#7cf2e0'
WARN = '#ebc866'
NEED = '#ff8166'
MONO = "ui-monospace, 'Cascadia Mono', Consolas, 'SFMono-Regular', Menlo, monospace"

FONT = {  # 5 x 7
    'P': ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
    'R': ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
    'E': ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
    'A': ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
    'M': ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
}

W, H = 1200, 280
PITCH, R = 14, 4.9  # the name's dot matrix
STRIDE = 7  # columns per letter: 5 lit, 2 gap
SEG_W, SEG_GAP, SEGS = 14, 4, 20  # each meter
REST = 19  # segments a meter shows with no transform
# Per channel: name, cycle seconds, and the lit segment count at evenly spaced keyframes (first = last, so it loops).
CHANNELS = (
    ('CH 1', 'CLAUDE CODE', 2.6, [17, 12, 16, 9, 14, 11, 19, 17]),
    ('CH 2', 'OPENAI CODEX', 3.1, [13, 18, 10, 15, 8, 12, 16, 13]),
    ('CH 3', 'ANTIGRAVITY', 2.2, [15, 9, 19, 13, 17, 10, 14, 15]),
)
KEYS = ('MODE', 'COMPACT', 'REWIND', 'CONTINUE ON')


def style():
    pitch = SEG_W + SEG_GAP
    css = ['@keyframes blink{0%,49%{opacity:1}50%,100%{opacity:.12}}', '.cur{animation:blink 1.1s steps(1) infinite}']
    for i, (_, _, secs, levels) in enumerate(CHANNELS):
        n = len(levels) - 1
        # Each leg moves in whole segments, like an LED ladder: steps() with one step per segment it crosses.
        frames = ''.join(
            f'{round(100 * k / n)}%{{transform:translateX({(lv - REST) * pitch}px);'
            f'animation-timing-function:steps({max(1, abs(levels[min(k + 1, n)] - lv))},end)}}'
            for k, lv in enumerate(levels))
        css.append(f'@keyframes ch{i}{{{frames}}}.m{i}{{animation:ch{i} {secs}s infinite}}')
    css.append('@media (prefers-reduced-motion:reduce){.cur,.m0,.m1,.m2{animation:none}}')
    css.append(f'.lab{{font:600 11px {MONO};letter-spacing:2.4px;fill:{LABEL}}}')
    css.append(f'.name{{font:600 11px {MONO};letter-spacing:2.4px;fill:#dcdcdc}}')
    css.append(f'.key{{font:600 10px {MONO};letter-spacing:1.8px;fill:{KEY_INK}}}')
    return f'<style>{"".join(css)}</style>'


def defs():
    return ('<defs>'
            f'<linearGradient id="chassis" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{CHASSIS_HI}"/>'
            f'<stop offset="1" stop-color="{CHASSIS_LO}"/></linearGradient>'
            '<linearGradient id="rail" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/>'
            '<stop offset=".5" stop-color="#fff" stop-opacity=".16"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>'
            '</linearGradient>'
            '<radialGradient id="dot"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#fff"/>'
            f'<stop offset="1" stop-color="{WHITE_MID}" stop-opacity=".75"/></radialGradient>'
            '<radialGradient id="vfd"><stop offset="0" stop-color="#f2fffd"/><stop offset=".45" stop-color="#f2fffd"/>'
            f'<stop offset="1" stop-color="{VFD}" stop-opacity=".8"/></radialGradient>'
            '<filter id="bloom" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="5" result="b"/>'
            '<feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>'
            '<filter id="soft" x="-10%" y="-50%" width="120%" height="200%"><feGaussianBlur stdDeviation="2.2" result="b"/>'
            '<feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>'
            '</defs>')


def cells(at, ox, oy):
    """Square VFD pixels with softened corners, like the icon and wordmark (scripts/make-icon.py, make-brand.py)."""
    side, rx = 2 * R, round(2 * R * 0.22, 1)
    return ''.join(f'<rect x="{ox + c * PITCH - R:g}" y="{oy + r * PITCH - R:g}" width="{side:g}" height="{side:g}" rx="{rx:g}"/>'
                   for r, c in sorted(at))


def banner():
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" '
           'aria-label="Preamp: three agents in, one clean signal out">', defs(), style()]
    add = out.append

    # chassis, top rail highlight, screws
    add(f'<rect x="1" y="1" width="{W - 2}" height="{H - 2}" rx="22" fill="url(#chassis)" stroke="#000" stroke-width="2"/>')
    add(f'<rect x="24" y="2" width="{W - 48}" height="1.5" fill="url(#rail)"/>')
    add(f'<rect x="3" y="3" width="{W - 6}" height="{H - 6}" rx="20" fill="none" stroke="#fff" stroke-opacity=".05"/>')
    for sx, sy in ((26, 26), (W - 26, 26), (26, H - 26), (W - 26, H - 26)):
        add(f'<circle cx="{sx}" cy="{sy}" r="6" fill="#0d0e10" stroke="#000"/>'
            f'<path d="M{sx - 3.5} {sy + 2} L{sx + 3.5} {sy - 2}" stroke="#3a3d42" stroke-width="1.4"/>')

    # the display window: PREAMP lit white, a blinking teal cursor (the icon's underscore), every other cell unlit
    word = 'PREAMP'
    cols, rows = len(word) * STRIDE + 3, 9  # letters and their gaps, then the 3-dot cursor
    dw, dh = (cols + 2) * PITCH, (rows + 2) * PITCH
    dx, dy = 64, 46
    add(f'<rect x="{dx}" y="{dy}" width="{dw}" height="{dh}" rx="10" fill="{WINDOW}" stroke="#000" stroke-width="2"/>')
    add(f'<rect x="{dx + 8}" y="{dy + dh - 1}" width="{dw - 16}" height="1" fill="#fff" fill-opacity=".08"/>')
    ox, oy = dx + PITCH * 1.5, dy + PITCH * 1.5
    lit = {(r + 1, i * STRIDE + c) for i, ch in enumerate(word) for r, line in enumerate(FONT[ch]) for c, bit in enumerate(line)
           if bit == '1'}
    cursor = {(7, cols - 3), (7, cols - 2), (7, cols - 1)}
    unlit = {(r, c) for r in range(rows) for c in range(cols)} - lit - cursor
    add(f'<g fill="{UNLIT}">{cells(unlit, ox, oy)}</g>')
    add(f'<g fill="url(#dot)" filter="url(#bloom)">{cells(lit, ox, oy)}</g>')
    add(f'<g class="cur" fill="url(#vfd)" filter="url(#bloom)">{cells(cursor, ox, oy)}</g>')
    add(f'<text class="lab" x="{dx + 4}" y="{dy + dh + 26}">MODEL P-1</text>')
    add(f'<text class="lab" x="{dx + dw - 4}" y="{dy + dh + 26}" text-anchor="end">AGENT WORKBENCH</text>')

    # channel meters: unlit segments, then the lit run clipped by a rect whose right edge the animation slides
    pitch = SEG_W + SEG_GAP
    bar_w = SEGS * pitch - SEG_GAP
    mx = dx + dw + 60
    add(f'<text class="lab" x="{mx}" y="{dy + 14}">INPUT LEVEL</text>')
    for i, (ch, name, _, _) in enumerate(CHANNELS):
        y = dy + 24 + i * 44
        add(f'<text class="lab" x="{mx}" y="{y + 11}">{ch}</text><text class="name" x="{mx + 50}" y="{y + 11}">{name}</text>')
        by = y + 20
        add(f'<rect x="{mx - 6}" y="{by - 5}" width="{bar_w + 12}" height="24" rx="5" fill="{WINDOW}" stroke="#000"/>')
        segs = [(mx + s * pitch, NEED if s >= SEGS - 2 else WARN if s >= SEGS - 5 else VFD) for s in range(SEGS)]
        add(f'<g fill="{UNLIT}">' + ''.join(f'<rect x="{x}" y="{by}" width="{SEG_W}" height="14" rx="2"/>' for x, _ in segs) + '</g>')
        add(f'<clipPath id="lvl{i}"><rect class="m{i}" x="{mx + REST * pitch - bar_w - 2}" y="{by - 8}" '
            f'width="{bar_w}" height="30"/></clipPath>')
        add(f'<g clip-path="url(#lvl{i})"><g filter="url(#soft)">'
            + ''.join(f'<rect x="{x}" y="{by}" width="{SEG_W}" height="14" rx="2" fill="{c}"/>' for x, c in segs)
            + '</g></g>')

    # transport keys under the meters
    kx, ky = mx, dy + dh + 10
    for k in KEYS:
        kw = len(k) * 8 + 26
        add(f'<rect x="{kx}" y="{ky}" width="{kw}" height="26" rx="5" fill="#1b1d21" stroke="#000"/>'
            f'<rect x="{kx + 3}" y="{ky + 1}" width="{kw - 6}" height="1" fill="#fff" fill-opacity=".09"/>'
            f'<text class="key" x="{kx + kw / 2:g}" y="{ky + 17}" text-anchor="middle">{k}</text>')
        kx += kw + 10
    add('</svg>')
    return '\n'.join(out)


def palettes(shots):
    from PIL import Image, ImageDraw, ImageFont
    # the palettes' own names (PALETTES in Themes.tsx)
    names = [('hk730', 'MINT RECEIVER'), ('mcintosh', 'BLUE METER'), ('nakamichi', 'AQUA PEAK'), ('braun', 'BAUHAUS WHITE')]
    box = (1364, 118, 1596, 272)  # the Details meters in a 1600 x 1000 snapshot
    scale, pad, gap, lab = 2, 16, 14, 30
    tw, th = (box[2] - box[0]) * scale, (box[3] - box[1]) * scale
    im = Image.new('RGB', (pad * 2 + len(names) * tw + (len(names) - 1) * gap, pad * 2 + th + lab), (11, 12, 14))
    d = ImageDraw.Draw(im)
    try:
        font = ImageFont.truetype('consolab.ttf', 18)
    except OSError:
        font = ImageFont.load_default()
    for i, (pid, label) in enumerate(names):
        tile = Image.open(os.path.join(shots, f'pal-{pid}.png')).convert('RGB').crop(box).resize((tw, th), Image.LANCZOS)
        x = pad + i * (tw + gap)
        d.rounded_rectangle([x - 4, pad - 4, x + tw + 3, pad + th + 3], 8, fill=(5, 6, 7), outline=(0, 0, 0))
        im.paste(tile, (x, pad))
        d.text((x + 2, pad + th + 9), label, fill=(142, 147, 155), font=font)
    im.save(os.path.join(OUT, 'palettes.png'), optimize=True)


TOUR = {  # README name: (snapshot, crop box in the 1600 x 1000 window); the tour shows the part each caption is about
    'hero': ('main', None),
    'grid': ('grid', (84, 30, 1360, 1000)),  # the four panes, without the rail and deck
    'changes': ('changes', (232, 30, 1360, 660)),  # commit card and the hunk-by-hunk diff
    'plan': ('plan-doc', (232, 30, 1360, 960)),  # the plan document and its approval box
    'workflow': ('workflow-run', (232, 30, 1360, 720)),  # the run view: phases, verifiers, the busy agent
}


def tour(shots):
    from PIL import Image
    for name, (src, box) in TOUR.items():
        im = Image.open(os.path.join(shots, f'{src}.png')).convert('RGB')
        (im.crop(box) if box else im).save(os.path.join(OUT, f'{name}.png'), optimize=True)


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, 'banner.svg'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(banner())
    if len(sys.argv) > 1:
        tour(sys.argv[1])
        palettes(sys.argv[1])
    print('wrote', os.path.relpath(OUT, ROOT))
