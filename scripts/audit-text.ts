// Text contrast and size audit (ADR 0045): every visible text node of a demo window, over CDP.
// Usage: npx tsx scripts/audit-text.ts [--app <dir>] [--size <W>x<H>] [--lines] [view...]   (after a build; main = no view)
// --lines prints the transcript text lines that fit in each window instead.
// Not seen: canvas text (the terminals), gradients, images, and anything positioned behind text without being its ancestor.
import { launch } from './perf/launch';
import { sleep } from './perf/cdp';

type Rgb = [number, number, number];
type Raw = {
  sel: string;
  text: string;
  size: number;
  weight: string;
  lh: string;
  fg: Rgb;
  bg: Rgb;
  /** The text's own colour before opacity and alpha: what says "state colour". */
  ink: Rgb;
  /** Disabled, aria-hidden or a placeholder: the 45 floor. */
  quiet: boolean;
  placeholder: boolean;
};

const CEILING = 90;
const MIN_SIZE = 12;
const STATE_FLOOR = 55;
/** The ink scale's greys differ by up to 11 between channels; the palest state pastel by 58. */
const STATE_CHROMA = 24;

/** APCA-W3 0.0.98G-4g. Negative = light text on a dark ground. */
export function apca(text: Rgb, bg: Rgb): number {
  const lum = ([r, g, b]: Rgb) => {
    const y = 0.2126729 * (r / 255) ** 2.4 + 0.7151522 * (g / 255) ** 2.4 + 0.072175 * (b / 255) ** 2.4;
    return y > 0.022 ? y : y + (0.022 - y) ** 1.414;
  };
  const [yt, yb] = [lum(text), lum(bg)];
  if (Math.abs(yb - yt) < 0.0005) return 0;
  if (yb > yt) {
    const s = (yb ** 0.56 - yt ** 0.57) * 1.14;
    return s < 0.1 ? 0 : (s - 0.027) * 100;
  }
  const s = (yb ** 0.65 - yt ** 0.62) * 1.14;
  return s > -0.1 ? 0 : (s + 0.027) * 100;
}

// Plain JS in a string: tsx compiles functions with a __name helper the page does not have.
const COLLECT = String.raw`await (async () => {
  await document.fonts.ready;
  // Endless pulses are judged at rest, one-shot fades at their end.
  for (const a of document.getAnimations()) {
    try { a.effect.getComputedTiming().iterations === Infinity ? a.cancel() : a.finish(); } catch {}
  }
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const seen = new Map();
  const rgba = (c) => {
    let v = seen.get(c);
    if (!v) {
      cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1);
      const d = cx.getImageData(0, 0, 1, 1).data;
      // Read back at low alpha a canvas loses colour precision: take rgb()'s own numbers when it has them.
      const m = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(c);
      v = m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]] : [d[0], d[1], d[2], d[3] / 255];
      seen.set(c, v);
    }
    return v;
  };
  const over = (t, b) => {
    const a = t[3] + b[3] * (1 - t[3]);
    return a ? [0, 1, 2].map((i) => (t[i] * t[3] + b[i] * b[3] * (1 - t[3])) / a).concat(a) : [0, 0, 0, 0];
  };
  const fade = (c, o) => [c[0], c[1], c[2], c[3] * o];
  // Text and ground climb together, so an ancestor's opacity thins both before the next ground shows through.
  const settle = (el, ink, own) => {
    let t = rgba(ink), b = [0, 0, 0, 0];
    if (own) { b = rgba(own.backgroundColor); t = fade(over(t, b), +own.opacity); b = fade(b, +own.opacity); }
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e), g = rgba(s.backgroundColor), o = +s.opacity;
      t = over(t, g); b = over(b, g);
      if (o < 1) { t = fade(t, o); b = fade(b, o); }
    }
    const win = [20, 20, 22, 1];
    return [over(t, win).slice(0, 3), over(b, win).slice(0, 3)];
  };
  const name = (el) => {
    const own = (e) => e.tagName.toLowerCase() + [...e.classList].slice(0, 3).map((c) => '.' + c).join('');
    if (el.classList.length) return own(el);
    const up = el.parentElement && el.parentElement.closest('[class]');
    return (up ? own(up) + ' ' : '') + own(el);
  };
  const shown = (el) => {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    // Screen-reader text and fields shrunk to nothing.
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const r = e.getBoundingClientRect();
      if ((r.width <= 1 || r.height <= 1) && getComputedStyle(e).overflow !== 'visible') return false;
    }
    return true;
  };
  const out = [];
  const add = (el, s, text, sel, own, placeholder) => {
    const ink = el instanceof SVGElement ? s.fill : s.webkitTextFillColor || s.color;
    if (ink === 'none' || !rgba(ink)[3]) return;
    const [fg, bg] = settle(el, ink, own);
    out.push({
      sel, text: text.trim().replace(/\s+/g, ' ').slice(0, 32), size: parseFloat(s.fontSize), weight: s.fontWeight, lh: s.lineHeight, fg, bg, ink: rgba(ink).slice(0, 3),
      quiet: placeholder || !!el.closest(':disabled, [aria-disabled="true"], [aria-hidden="true"]'), placeholder: !!placeholder,
    });
  };
  const range = document.createRange();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode()); ) {
    const el = n.parentElement;
    if (!n.data.trim() || /^(STYLE|SCRIPT|TEXTAREA)$/.test(el.tagName)) continue;
    range.selectNodeContents(n);
    if (![...range.getClientRects()].some((r) => r.width && r.height) || !shown(el)) continue;
    add(el, getComputedStyle(el), n.data, name(el));
  }
  for (const el of document.body.querySelectorAll('*')) {
    for (const p of ['::before', '::after']) {
      const s = getComputedStyle(el, p);
      const c = s.content.replace(/attr\(([\w-]+)\)/g, (_, a) => JSON.stringify(el.getAttribute(a) || ''));
      const text = (c.match(/"((?:[^"\\]|\\.)*)"/g) || []).map((q) => q.slice(1, -1)).join('');
      if (text.trim() && s.display !== 'none' && s.visibility === 'visible' && +s.opacity && shown(el)) add(el, s, text, name(el) + p, s);
    }
    if (/^(INPUT|TEXTAREA)$/.test(el.tagName) && shown(el)) {
      if (el.value) add(el, getComputedStyle(el), el.value, name(el));
      if (el.placeholder) add(el, getComputedStyle(el, '::placeholder'), el.placeholder, name(el) + '::placeholder', getComputedStyle(el, '::placeholder'), true);
    }
  }
  return out;
})()`;

/** Line boxes inside each transcript's visible box; the pieces of one line share a middle, so they are merged by overlap. */
const LINES = String.raw`(() => [...document.querySelectorAll('.pane .transcript')].filter((t) => t.checkVisibility({ visibilityProperty: true })).map((t) => {
  const box = t.getBoundingClientRect(), rows = [], range = document.createRange();
  const walk = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode()); ) {
    if (!n.data.trim() || !n.parentElement.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) if (r.width > 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1) rows.push([r.top, r.bottom]);
  }
  rows.sort((a, b) => a[0] + a[1] - b[0] - b[1]);
  let lines = 0, mid = -1e9;
  for (const [a, b] of rows) if ((a + b) / 2 - mid > 7) { lines++; mid = (a + b) / 2; }
  return { name: t.closest('.pane').getAttribute('aria-label') || '', height: Math.round(box.height), lines };
}))()`;

const hex = (c: Rgb) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const isState = (r: Raw) => Math.max(...r.ink) - Math.min(...r.ink) >= STATE_CHROMA;
const floorOf = (r: Raw) => (r.quiet ? 45 : isState(r) ? STATE_FLOOR : r.size >= 14 ? 75 : 60);

type Row = Raw & { lc: number; n: number; views: Set<string> };

function table(title: string, rows: Row[]) {
  console.log(`\n${title}: ${rows.length} kinds, ${rows.reduce((n, r) => n + r.n, 0)} nodes`);
  for (const r of rows.sort((a, b) => a.sel.localeCompare(b.sel) || a.lc - b.lc)) {
    const cells = [r.lc.toFixed(1).padStart(6), String(floorOf(r)).padStart(3), `${+r.size.toFixed(2)}px/${r.weight}`.padEnd(11), `${hex(r.fg)} on ${hex(r.bg)}`, `x${r.n}`.padEnd(5), r.sel.padEnd(58), `"${r.text}"`, `[${[...r.views].join(' ')}]`];
    console.log('  ' + cells.join('  '));
  }
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (k: string) => (args.includes(k) ? args.splice(args.indexOf(k), 2)[1] : undefined);
  const app = opt('--app');
  const size = opt('--size');
  const lines = args.includes('--lines') && !!args.splice(args.indexOf('--lines'), 1);
  const views = args.length ? args : ['main', 'split', 'grid', 'tabs-grid', 'inspector', 'details-busy', 'details-quiet', 'blank', 'changes', 'plan'];
  const kinds = new Map<string, Row>();
  for (const view of views) {
    const env = { QUILL_VIEW: view === 'main' ? '' : view, ...(size ? { QUILL_SNAP_SIZE: size } : {}) };
    const run = await launch({ appPath: app, env, seedAccounts: false, openRepo: false });
    try {
      await sleep(3500);
      if (lines) {
        for (const t of await run.page.eval<{ name: string; height: number; lines: number }[]>(LINES)) console.log(`${view}  ${String(t.lines).padStart(3)} lines in ${t.height}px  ${t.name}`);
        continue;
      }
      const raw = await run.page.eval<Raw[]>(COLLECT);
      console.log(`${view}: ${raw.length} text nodes`);
      for (const r of raw) {
        const key = [r.sel, r.size, r.weight, hex(r.fg), hex(r.bg), r.quiet].join('|');
        const k = kinds.get(key) ?? { ...r, lc: Math.abs(apca(r.fg, r.bg)), n: 0, views: new Set<string>() };
        k.n++;
        k.views.add(view);
        kinds.set(key, k);
      }
    } finally {
      await run.stop();
    }
  }
  if (lines) return;
  const all = [...kinds.values()];
  const plain = all.filter((r) => !isState(r) && !r.placeholder);
  console.log('\nColumns: |Lc|, floor, size/weight, composited colours, nodes, element, sample, views');
  table('ALL TEXT', all);
  table(`OVER Lc ${CEILING} (light text on a dark ground)`, plain.filter((r) => r.lc > CEILING && apca(r.fg, r.bg) < 0));
  table('UNDER ITS FLOOR', plain.filter((r) => r.lc < floorOf(r)));
  table(`UNDER ${MIN_SIZE}px`, all.filter((r) => r.size < MIN_SIZE));
  table(`STATE AND SYNTAX COLOURS under Lc ${STATE_FLOOR}`, all.filter((r) => isState(r) && !r.placeholder && r.lc < floorOf(r)));
  table('PLACEHOLDERS', all.filter((r) => r.placeholder));
}

main().catch((e) => (console.error(e), process.exit(1)));
