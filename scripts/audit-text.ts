// Text contrast and size audit (ADR 0045): the text on screen in demo windows, over CDP. Exits 1 on a violation.
// Usage: npx tsx scripts/audit-text.ts [--report-only] [--app <dir>] [--size <W>x<H>] [--lines] [view...]   (after a build; main = no view)
// --report-only keeps exit 0. --lines prints the transcript text lines that fit in each window instead.
// What it cannot see: docs/systems/demo-and-screenshots.md, The text audit.
import { launch } from './perf/launch';
import { sleep } from './perf/cdp';

type Rgb = [number, number, number];
type Raw = {
  sel: string;
  text: string;
  size: number;
  weight: string;
  fg: Rgb;
  bg: Rgb;
  /** Whose colour it is: the app's state tokens, the highlighter's, the user's own pick, or '' for the ink scale. */
  kind: '' | 'state' | 'syntax' | 'user';
  /** Contrast cannot be told from the ancestors' fills: the reason, or ''. */
  why: string;
  /** Disabled, aria-hidden or a placeholder: the 45 floor. */
  quiet: boolean;
  placeholder: boolean;
};

const CEILING = 90;
const MIN_SIZE = 12;
const STATE_FLOOR = 55;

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
  // The app's own state and syntax tokens, then the colours the user picks; a :root token follows the element's own scope (.hot, .ok).
  const STATE = ['--work', '--work-text', '--need', '--need-text', '--warn', '--err', '--err-text', '--success', '--action', '--action-hi', '--accent', '--accent-hi', '--t-green', '--t-red', '--t-warn', '--t-green-text', '--t-red-text'];
  const USER = ['--acct', '--tab', '--proj'];
  const NORD = ['#81a1c1', '#8fafce', '#8b93a6', '#a3aabb', '#8fbcbb', '#88c0d0', '#a3be8c', '#ebcb8b', '#d08770', '#bf616a', '#5e81ac'];
  const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  const kindOf = (el, c) => {
    const s = getComputedStyle(el), has = (names) => names.some((n) => { const v = s.getPropertyValue(n).trim(); return v && same(rgba(v), c); });
    if (has(STATE)) return 'state';
    if (el.closest('.code-line, .cdl, .chg-cell, .cm-line, .rr-code, .rr-lines') && NORD.some((v) => same(rgba(v), c))) return 'syntax';
    return has(USER) ? 'user' : '';
  };
  // The part of a rectangle no scroller or window edge cuts off. An absolute box escapes the clips below its containing block.
  const clip = (el, r) => {
    let [l, t, right, b] = [Math.max(0, r.left), Math.max(0, r.top), Math.min(innerWidth, r.right), Math.min(innerHeight, r.bottom)];
    let escape = '';
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (!(escape === 'fixed' && s.transform === 'none') && !(escape === 'absolute' && s.position === 'static' && s.transform === 'none')) {
        escape = '';
        const q = e.getBoundingClientRect();
        if (s.overflowX !== 'visible' && s.display !== 'inline') { l = Math.max(l, q.left); right = Math.min(right, q.right); }
        if (s.overflowY !== 'visible' && s.display !== 'inline') { t = Math.max(t, q.top); b = Math.min(b, q.bottom); }
        if (s.position === 'fixed' || s.position === 'absolute') escape = s.position;
      }
    }
    return right - l > 1 && b - t > 1 ? { left: l, top: t, right, bottom: b } : null;
  };
  // Where a linear mask is fully opaque, as [from, to] in px along its axis; null when it cannot be told.
  const opaque = (mask, q) => {
    const m = /^linear-gradient\((.*)\)$/.exec(mask);
    if (!m) return null;
    const parts = m[1].split(/,(?![^(]*\))/).map((x) => x.trim());
    const dir = /^(to |-?[\d.]+deg)/.test(parts[0]) ? parts.shift() : 'to bottom';
    const axis = { 'to top': ['y', 1], '0deg': ['y', 1], 'to bottom': ['y', 0], '180deg': ['y', 0], 'to left': ['x', 1], '270deg': ['x', 1], 'to right': ['x', 0], '90deg': ['x', 0] }[dir];
    if (!axis) return null;
    const len = axis[0] === 'y' ? q.height : q.width;
    const stops = parts.map((p, i) => {
      const c = /^(rgba?\([^)]*\)|#\w+)\s*(.*)$/.exec(p);
      if (!c) return null;
      const k = /^calc\((-?[\d.]+)% ([+-]) ([\d.]+)px\)$/.exec(c[2]);
      const at = !c[2] ? (i ? len : 0) : k ? (len * +k[1]) / 100 + (k[2] === '-' ? -1 : 1) * +k[3] : /%$/.test(c[2]) ? (len * parseFloat(c[2])) / 100 : parseFloat(c[2]);
      return { a: rgba(c[1])[3], at };
    });
    if (stops.some((x) => !x) || (stops.length > 2 && parts.slice(1, -1).some((p) => /\)$/.test(p) && !/calc/.test(p)))) return null;
    const solid = stops.filter((x) => x.a === 1);
    if (!solid.length) return null;
    const from = stops[0].a === 1 ? 0 : solid[0].at, to = stops[stops.length - 1].a === 1 ? len : solid[solid.length - 1].at;
    const [lo, hi] = axis[1] ? [len - to, len - from] : [from, to];
    const base = axis[0] === 'y' ? q.top : q.left;
    return { axis: axis[0], lo: base + lo, hi: base + hi };
  };
  const painted = (e, s = getComputedStyle(e)) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && (s.backgroundImage !== 'none' || rgba(s.backgroundColor)[3] > 0);
  /** Why the ancestors' fills do not tell this text's contrast, or ''. */
  const unmeasured = (el, r, own) => {
    if (own && own.backgroundImage !== 'none') return 'gradient or image';
    let covered = !!own && rgba(own.backgroundColor)[3] === 1;
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (!covered) {
        if (s.backgroundImage.split(/,(?![^(]*\))/).some((x) => x.trim() !== 'none')) return 'gradient or image';
        covered = rgba(s.backgroundColor)[3] === 1;
      }
      if (s.maskImage !== 'none') {
        const o = opaque(s.maskImage, e.getBoundingClientRect());
        if (!o || (o.axis === 'y' ? r.top < o.lo - 0.5 || r.bottom > o.hi + 0.5 : r.left < o.lo - 0.5 || r.right > o.hi + 0.5)) return 'mask';
      }
    }
    const stack = document.elementsFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    const at = stack.findIndex((e) => e === el || el.contains(e));
    if (at < 0) return '';
    for (const e of stack.slice(0, at)) if (!e.contains(el) && painted(e)) return 'covered';
    for (const e of stack.slice(at + 1)) {
      const s = getComputedStyle(e);
      if (el.contains(e)) continue;
      if (e.contains(el)) { if (rgba(s.backgroundColor)[3] === 1) break; } else if (painted(e)) return 'layer behind';
    }
    return '';
  };
  // elementsFromPoint skips what takes no clicks; an overlay is one of those as a rule.
  const hits = document.head.appendChild(document.createElement('style'));
  hits.textContent = '* { pointer-events: auto !important; }';
  const out = [];
  const add = (el, s, text, sel, rects, own, placeholder) => {
    const ink = el instanceof SVGElement ? s.fill : s.webkitTextFillColor || s.color;
    if (ink === 'none' || !rgba(ink)[3]) return;
    const seen = rects.map((r) => clip(el, r)).filter(Boolean);
    if (!seen.length) return;
    const [fg, bg] = settle(el, ink, own);
    const why = seen.map((r) => unmeasured(el, r, own));
    out.push({
      sel, text: text.trim().replace(/\s+/g, ' ').slice(0, 32), size: parseFloat(s.fontSize), weight: s.fontWeight, fg, bg, kind: kindOf(el, rgba(ink)),
      // A text partly in the clear is measured there.
      why: why.every(Boolean) ? why[0] : '',
      quiet: !!placeholder || !!el.closest(':disabled, [aria-disabled="true"], [aria-hidden="true"]'), placeholder: !!placeholder,
    });
  };
  const range = document.createRange();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode()); ) {
    const el = n.parentElement;
    if (!n.data.trim() || /^(STYLE|SCRIPT|TEXTAREA)$/.test(el.tagName)) continue;
    range.selectNodeContents(n);
    const rects = [...range.getClientRects()].filter((r) => r.width && r.height);
    if (rects.length && shown(el)) add(el, getComputedStyle(el), n.data, name(el), rects);
  }
  for (const el of document.body.querySelectorAll('*')) {
    const box = [el.getBoundingClientRect()];
    for (const p of ['::before', '::after']) {
      const s = getComputedStyle(el, p);
      const c = s.content.replace(/attr\(([\w-]+)\)/g, (_, a) => JSON.stringify(el.getAttribute(a) || ''));
      const text = (c.match(/"((?:[^"\\]|\\.)*)"/g) || []).map((q) => q.slice(1, -1)).join('');
      if (text.trim() && s.display !== 'none' && s.visibility === 'visible' && +s.opacity && shown(el)) add(el, s, text, name(el) + p, box, s);
    }
    const own = getComputedStyle(el);
    if (own.display === 'list-item' && own.listStyleType !== 'none' && shown(el)) {
      // Outside the item's box, on its first line: the gutter the list's padding leaves.
      const r = box[0], h = parseFloat(own.lineHeight) || r.height;
      add(el, getComputedStyle(el, '::marker'), own.listStyleType, name(el) + '::marker', [new DOMRect(r.left - 16, r.top, 14, Math.min(h, r.height))]);
    }
    if (/^(INPUT|TEXTAREA)$/.test(el.tagName) && shown(el)) {
      if (el.value && !/^(checkbox|radio|range|color|file)$/.test(el.type)) add(el, own, el.value, name(el), box);
      if (el.matches(':placeholder-shown')) add(el, getComputedStyle(el, '::placeholder'), el.placeholder, name(el) + '::placeholder', box, getComputedStyle(el, '::placeholder'), true);
    }
  }
  hits.remove();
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
const floorOf = (r: Raw) => (r.quiet ? 45 : r.kind ? STATE_FLOOR : r.size >= 14 ? 75 : 60);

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
  const flag = (k: string) => args.includes(k) && !!args.splice(args.indexOf(k), 1);
  const app = opt('--app');
  const size = opt('--size');
  const lines = flag('--lines');
  const reportOnly = flag('--report-only');
  const views = args.length ? args : ['main', 'split', 'grid', 'tabs-grid', 'inspector', 'details-busy', 'details-quiet', 'blank', 'changes', 'plan', 'projects-open', 'usage-card', 'strip', 'strip-peek', 'strip-projects', 'quiet', 'quiet-marks', 'focus-tl', 'focus-tr', 'focus-rest', 'meters', 'meters-pop', 'meters-focus', 'wrapup', 'wrapup-pop', 'wrapup-focus'];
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
        const key = [r.sel, r.size, r.weight, hex(r.fg), hex(r.bg), r.quiet, r.kind, r.why].join('|');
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
  const scored = all.filter((r) => !r.why);
  const over = scored.filter((r) => r.lc > CEILING && apca(r.fg, r.bg) < 0);
  const under = scored.filter((r) => !r.kind && r.lc < floorOf(r));
  const small = all.filter((r) => r.size < MIN_SIZE);
  console.log('\nColumns: |Lc|, floor, size/weight, composited colours, nodes, element, sample, views');
  table('ALL TEXT', all);
  table(`OVER Lc ${CEILING} (light text on a dark ground)`, over);
  table('UNDER ITS FLOOR', under);
  table(`UNDER ${MIN_SIZE}px`, small);
  table(`STATE, SYNTAX AND THE USER'S OWN COLOURS under Lc ${STATE_FLOOR} (not a violation)`, scored.filter((r) => r.kind && r.lc < floorOf(r)));
  for (const why of ['gradient or image', 'mask', 'covered', 'layer behind']) table(`UNMEASURED: ${why}`, all.filter((r) => r.why === why));
  table('PLACEHOLDERS', all.filter((r) => r.placeholder));
  const bad = new Set([...over, ...under, ...small]).size;
  console.log(bad ? `\nFAIL: ${bad} kinds of text break a rule` : '\nPASS');
  if (bad && !reportOnly) process.exitCode = 1;
}

main().catch((e) => (console.error(e), process.exit(1)));
