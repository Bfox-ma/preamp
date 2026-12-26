// Motion audit (docs/custom-look.md, Motion): what moves in demo windows under real input, over CDP. Exits 1 on a violation.
// Usage: npx tsx scripts/audit-motion.ts [--report-only] [--app <dir>] [--only <view,view>] [--frames <outDir>]   (after a build)
// Fails on: over MAX_MS; an easing that is no token; a move (not a colour) at first paint or on a step marked still; a step marked
// moves with none; anything at all under prefers-reduced-motion. --frames writes PNG strips instead, held at fixed times.
// Not seen: smoothness, scrollTo({ behavior: 'smooth' }), a state no step opens.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './perf/cdp';
import { driver, patch, WIRE } from './perf/driver';
import { launch, type App } from './perf/launch';

const args = process.argv.slice(2);
const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const MAX_MS = 280;
/** Endless on purpose: a state that goes on. Any other endless animation fails. */
const LOOPS = ['am-tide', 'breathe', 'cli-blink', 'st-ask-blink', 'st-breathe', 'st-wave', 'hv-pulse', 'limit-spin', 'rw-roll', 'rw-blink'];

type D = ReturnType<typeof driver>;
type Seen = { what: string; prop: string; ms: number; delay: number; ease: string; loop: boolean; scroll: boolean; anim: string };
type Step = { name: string; act: (d: D, app: App) => Promise<unknown>; /** Has to animate. */ moves?: true; /** Must not. */ still?: true };

// Plain JS in a string: tsx compiles functions with a __name helper the page does not have.
const RECORDER = String.raw`(() => {
  const known = new WeakSet();
  const label = (e) => e.effect.target ? (e.effect.target.tagName || '').toLowerCase() + [...(e.effect.target.classList || [])].slice(0, 3).map((c) => '.' + c).join('') + (e.effect.pseudoElement || '') : '?';
  const M = (window.__motion = { list: [], hold: false });
  M.scan = () => {
    for (const a of document.getAnimations()) {
      if (known.has(a) || !a.effect) continue;
      known.add(a);
      const t = a.effect.getComputedTiming(), keys = a.effect.getKeyframes();
      const props = a.transitionProperty ? [a.transitionProperty] : [...new Set(keys.flatMap((k) => Object.keys(k)))].filter((k) => !/^(offset|computedOffset|easing|composite)$/.test(k));
      const own = a.transitionProperty || !a.animationName;
      if (M.hold && t.endTime < 1000) { a.pause(); a.currentTime = 0; }
      M.list.push({ what: label(a), prop: props.join(' '), ms: t.duration, delay: t.delay, ease: own && t.easing !== 'linear' ? t.easing : keys[0]?.easing ?? t.easing, loop: t.iterations === Infinity, scroll: !!a.timeline && !(a.timeline instanceof DocumentTimeline), anim: a.animationName || '' });
    }
  };
  // Events as well as frames: an off-screen window can skip some.
  for (const e of ['transitionrun', 'animationstart']) document.addEventListener(e, M.scan, true);
  const loop = () => { M.scan(); requestAnimationFrame(loop); };
  loop();
  return true;
})()`;
/** The tokens as the browser writes them back. */
const TOKENS = String.raw`(() => {
  const e = document.body.appendChild(document.createElement('i'));
  const out = Object.fromEntries(['--ease-out', '--spring', '--spring-small'].map((k) => { e.style.transitionTimingFunction = 'var(' + k + ')'; return [getComputedStyle(e).transitionTimingFunction, k]; }));
  e.remove();
  return out;
})()`;
/** Every transition that could run, by element and pseudo-element. */
const COMPUTED = String.raw`(() => {
  const out = new Map();
  for (const el of document.querySelectorAll('body, body *')) for (const p of ['', '::before', '::after']) {
    const s = getComputedStyle(el, p || null);
    if (p && s.content === 'none') continue;
    const split = (v) => v.split(/,\s*(?![^()]*\))/);
    const [props, ms, wait, ease] = [split(s.transitionProperty), split(s.transitionDuration), split(s.transitionDelay), split(s.transitionTimingFunction)];
    props.forEach((prop, i) => {
      const at = (list) => list[i % list.length];
      if (prop === 'none' || !parseFloat(at(ms))) return;
      const what = el.tagName.toLowerCase() + [...el.classList].slice(0, 2).map((c) => '.' + c).join('') + p;
      const x = { what, prop, ms: parseFloat(at(ms)) * 1000, delay: parseFloat(at(wait)) * 1000, ease: at(ease), loop: false, scroll: false, anim: '' };
      out.set([what, prop, x.ms, x.ease].join(), x);
    });
  }
  return [...out.values()];
})()`;

/** A state's colour arriving, a hover or a press: not a move, so allowed at first paint and while typing. */
const COLOUR = /^(background|color|border|outline|box-shadow|scale$)/;
const moves = (x: Seen) => !x.loop && !x.scroll && !COLOUR.test(x.prop);

const key = (name: string, combo: string, more: Partial<Step> = { moves: true }): Step => ({ name, act: (d) => d.key(combo), ...more });
const press = (name: string, sel: string, more: Partial<Step> = { moves: true }): Step => ({
  name,
  act: async (d) => {
    const p = await d.at(`[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility() && !e.closest('[inert]'))`);
    if (!p) throw new Error(`absent: ${sel}`);
    await d.click(p);
  },
  ...more,
});
const rest = (name: string, sel: string, more: Partial<Step> = { moves: true }): Step => ({
  name,
  act: async (d) => {
    const p = await d.at(`[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility())`);
    if (!p) throw new Error(`absent: ${sel}`);
    await d.page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
    await sleep(500);
  },
  ...more,
});
const right = (name: string, sel: string): Step => ({
  name,
  moves: true,
  act: async (d) => {
    const p = (await d.at(`document.querySelector(${JSON.stringify(sel)})`))!;
    for (const type of ['mousePressed', 'mouseReleased']) await d.page.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'right', buttons: type === 'mousePressed' ? 2 : 0, clickCount: 1 });
  },
});
const go = (name: string, session: string): Step => ({ name, moves: true, act: async (d) => d.key(`ctrl+${await d.nth(session)}`) });
const idle: Step = { name: 'nothing pressed for 2 s', still: true, act: (d) => d.page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 720, y: 2 }).then(() => sleep(2000)) };
const clear = (d: D) => d.js(`(() => { const t = document.querySelector('.pane.active .composer textarea'); t.focus(); t.select(); document.execCommand('delete'); return 1; })()`);
const shown = async (d: D, sel: string) => { if (!(await d.at(`document.querySelector(${JSON.stringify(sel)})`))) throw new Error(`not there: ${sel}`); };
const NOTES = 'Release notes';
const ATLAS = 'Atlas checkout flow';

/** Each view's steps end where they began: they run once more under reduced motion. */
const VIEWS: Record<string, Step[]> = {
  quiet: [
    idle,
    go('focus another window: the prompt rises', NOTES),
    { name: 'type, and a new line', still: true, act: async (d) => { await d.type('one'); await d.key('shift+Enter'); await d.type('two'); } },
    go('and back: the draft leaves its pencil', ATLAS),
    key('focus mode on', 'ctrl+shift+m'),
    key('focus mode off', 'ctrl+shift+m'),
    { name: 'add a tab: the menu', moves: true, act: async (d) => { await d.click(await d.inside(ATLAS, '.wt-add')); await sleep(60); await shown(d, '.rk-menu'); } },
    key('Esc', 'Escape', {}),
    { name: 'type /: the menu', still: true, act: async (d) => { await clear(d); await d.key('/'); await sleep(60); await shown(d, '.sc-sheet'); } },
    { name: 'Esc, deleted', still: true, act: async (d) => { await d.key('Escape'); await clear(d); } },
    press('the browse sheet', '.sb-skills'),
    key('Esc', 'Escape', {}),
    {
      name: 'Compact arrives at 80%',
      moves: true,
      act: async (d, app) => {
        const id = await d.js<string>(`document.querySelector('.pane.active').dataset.pane`);
        await patch(app, id, { ctxPct: 50 });
        await sleep(400);
        await patch(app, id, { ctxPct: 86 });
      },
    },
    { name: 'compact while it works: the queued row', moves: true, act: async (d) => { await sleep(600); await d.click(await d.inside(ATLAS, '.mt-pill')); await sleep(150); await shown(d, '.pane.active .pc-queue'); } },
    { name: 'Cancel', act: async (d, app) => { await sleep(600); await d.click(await d.inside(ATLAS, '.pc-queue-btn')); await patch(app, await d.js(`document.querySelector('.pane.active').dataset.pane`), { ctxPct: 46 }); } },
    { name: 'drag a session over a window: the drop zones', moves: true, act: dragOver },
  ],
  'details-busy': [
    idle,
    key('Details to its strip', 'ctrl+i'),
    key('Details from its strip', 'ctrl+i'),
    { name: 'show a section from the strip', act: async (d) => { await d.key('ctrl+i'); await sleep(400); await d.click((await d.at(`document.querySelector('.dr-b')`))!); await sleep(300); } },
    rest('hover card on a usage row', '.now-usage .sd-meter, .now-usage button'),
    rest('and off it', '.pane .transcript', {}),
    press('open a section', '.now-fold[aria-expanded="false"]'),
    press('and close it', '.now-fold[aria-expanded="true"]'),
    key('the sidebar changes form', 'ctrl+shift+l'),
    key('and back', 'ctrl+shift+l'),
  ],
  '': [
    idle,
    rest("a session's preview card", '.rl-row'),
    rest('and off it', '.pane .transcript', {}),
    press('the More list', '.rl-menu'),
    press('a menu of it', '.mbar.active .mbar-title:not(.act)'),
    key('Esc', 'Escape', {}),
    key('Esc', 'Escape', {}),
    right("a session's menu", '.rl-row'),
    press('its colours', '.smenu-item[aria-haspopup]'),
    key('Esc', 'Escape', {}),
    key('Esc', 'Escape', {}),
    rest('the pointer away', '.pane .transcript', {}),
    press('the usage card', '.sb-u'),
    key('Esc', 'Escape', {}),
    press('a project opens', '.sb-main [aria-expanded="false"]:not([aria-haspopup])'),
    press('and closes', '.sb-main [aria-expanded="true"]:not([aria-haspopup])'),
    key('the palette', 'ctrl+shift+p'),
    key('Esc', 'Escape', {}),
    key('Settings', 'ctrl+,'),
    key('Esc', 'Escape', {}),
    key('find in the chat', 'ctrl+f'),
    key('Esc', 'Escape', {}),
    key('a toast', 'ctrl+j'),
  ],
  strip: [
    rest('the sidebar over the windows', '.sb-tile'),
    rest('and off it', '.pane .transcript'),
    press('the sidebar from its strip', '[aria-label="Open the sidebar"]'),
    key('to its strip', 'ctrl+shift+l'),
  ],
  meters: [
    idle,
    press('the context popover', '.pane.active .mts > .mt'),
    key('Esc', 'Escape'),
  ],
  'tabs-grid': [
    idle,
    { name: 'a session dropped on a window: its tab', moves: true, act: (d) => dragOver(d, undefined, true) },
    { name: 'a tab closes', moves: true, act: async (d) => { await sleep(500); const p = await d.at(`document.querySelector('.pane.active .wt-tab.on')`); for (const type of ['mousePressed', 'mouseReleased']) await d.mouse(type, p!.x, p!.y, { button: 'middle', buttons: type === 'mousePressed' ? 4 : 0 }); } },
  ],
  'quiet-marks': [idle],
  blank: [idle],
  split: [idle],
  grid: [idle],
  'focus-tl': [idle],
};

async function dragOver(d: D, _app?: unknown, drop = false) {
  await d.page.send('Input.setInterceptDrags', { enabled: true });
  const data = new Promise<any>((r) => { const off = d.page.on('Input.dragIntercepted', (e) => (off(), r(e.data))); });
  const from = (await d.at(`[...document.querySelectorAll('.sb-tile, .rl-row')].find((r) => /QSR demo/.test(r.getAttribute('aria-label'))) ?? [...document.querySelectorAll('.sb-tile, .rl-row')].at(-1)`))!;
  await d.mouse('mousePressed', from.x, from.y);
  for (let i = 1; i <= 4; i++) await d.mouse('mouseMoved', from.x + i * 6, from.y + i * 2);
  const got = await Promise.race([data, sleep(2000)]);
  if (!got) throw new Error('no drag started');
  const to = (await d.at(`document.querySelector('.pane.active .transcript')`))!;
  for (const type of ['dragEnter', 'dragOver', ...(drop ? ['drop'] : [])]) {
    await d.page.send('Input.dispatchDragEvent', { type, x: to.x, y: to.y, data: got });
    if (!drop) await sleep(200);
  }
  if (!drop) await d.page.send('Input.dispatchDragEvent', { type: 'dragCancel', x: to.x, y: to.y, data: got });
  await d.mouse('mouseReleased', to.x, to.y);
  await d.page.send('Input.setInterceptDrags', { enabled: false });
}

const open = async (view: string) => {
  const app = await launch({ appPath: opt('--app'), env: { QUILL_VIEW: view, QUILL_SNAP_SIZE: '1440x900' }, seedAccounts: false, openRepo: false });
  await app.main.eval(WIRE, { commandLineAPI: true });
  await app.page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  return app;
};

async function audit() {
  const only = opt('--only')?.split(',');
  const bad = new Map<string, number>();
  const fail = (text: string) => void bad.set(text, (bad.get(text) ?? 0) + 1);
  const printed = new Set<string>();
  for (const [view, steps] of Object.entries(VIEWS)) {
    if (only && !only.includes(view || 'main')) continue;
    console.log(`\n== ${view || 'main'}`);
    const app = await open(view);
    try {
      const d = driver(app);
      const tokens = await d.js<Record<string, string>>(TOKENS);
      const take = () => d.js<Seen[]>(`(__motion.scan(), __motion.list.splice(0))`);
      const line = (x: Seen) => `${(x.what || '?').padEnd(44)} ${(x.prop + (x.anim ? ` (${x.anim})` : '')).padEnd(38)} ${String(Math.round(x.ms)).padStart(4)}ms${x.delay ? ` +${Math.round(x.delay)}` : ''}  ${tokens[x.ease] ?? x.ease}`;
      const judge = (x: Seen) => {
        if (x.scroll) return;
        if (x.loop) return void (LOOPS.includes(x.anim) || fail(`endless and not in LOOPS: ${line(x)}`));
        if (x.ms + x.delay > MAX_MS) fail(`over ${MAX_MS} ms: ${line(x)}`);
        if (x.ms && !tokens[x.ease]) fail(`no token easing: ${line(x)}`);
      };
      // First paint, with everything a launch restores: the page is loaded again with the recorder in it.
      await app.page.send('Page.addScriptToEvaluateOnNewDocument', { source: RECORDER });
      await app.page.send('Page.reload');
      await sleep(3500);
      for (const x of await take()) if (moves(x)) fail(`at first paint of ${view || 'main'}: ${line(x)}`);
      for (const reduced of [false, true]) {
        if (reduced) await app.page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        await sleep(300);
        await take();
        for (const s of steps) {
          let seen: Seen[] = [];
          try {
            await s.act(d, app);
            await sleep(120);
            const computed = await d.js<Seen[]>(COMPUTED);
            await sleep(400);
            seen = await take();
            for (const x of computed) reduced ? fail(`reduced motion, transition: ${line(x)}`) : judge(x);
          } catch (e) {
            fail(`${view || 'main'}: "${s.name}" did not run: ${String(e).slice(0, 160)}`);
          }
          const moving = seen.filter(moves);
          if (reduced) {
            for (const x of seen) fail(`reduced motion, "${s.name}": ${line(x)}`);
            continue;
          }
          for (const x of seen) judge(x);
          if (s.still) for (const x of moving) fail(`has to stay still, "${s.name}": ${line(x)}`);
          if (s.moves && !moving.length) fail(`${view || 'main'}: "${s.name}" animated nothing`);
          console.log(`  ${s.name}${moving.length ? '' : ': nothing moves'}`);
          for (const l of new Set(moving.map(line))) if (!printed.has(s.name + l)) (printed.add(s.name + l), console.log(`      ${l}`));
        }
      }
    } finally {
      await app.stop();
    }
  }
  console.log(bad.size ? `\nFAIL: ${bad.size} kinds` : '\nPASS');
  for (const [t, n] of [...bad].sort()) console.log(`  x${String(n).padEnd(4)} ${t}`);
  if (bad.size && !args.includes('--report-only')) process.exitCode = 1;
}

/** The strips: name, view, what stands before it, the press, the time of its longest motion. */
const STRIPS: [name: string, view: string, before: Step['act'] | undefined, act: Step['act'], ms: number][] = [
  ['focus-mode', 'quiet', undefined, (d) => d.key('ctrl+shift+m'), 262],
  ['prompt-rise', 'quiet', undefined, async (d) => d.key(`ctrl+${await d.nth(NOTES)}`), 150],
  ['details-open', 'details-busy', (d) => d.key('ctrl+i'), (d) => d.key('ctrl+i'), 262],
  ['sidebar-open', 'strip', undefined, (d) => d.key('ctrl+shift+l'), 262],
  ['meters-popover', 'meters', undefined, press('', '.pane.active .mts > .mt').act, 253],
  ['browse-sheet', 'quiet', undefined, press('', '.sb-skills').act, 253],
  ['tab-open', 'quiet', undefined, (d) => dragOver(d, undefined, true), 200],
  ['menu-open', '', press('', '.rl-menu').act, press('', '.mbar.active .mbar-title:not(.act)').act, 253],
];

async function film(dir: string) {
  mkdirSync(dir, { recursive: true });
  const only = opt('--only')?.split(',');
  const log: object[] = [];
  for (const [name, view, before, act, ms] of STRIPS) {
    if (only && !only.includes(name)) continue;
    const app = await open(view);
    try {
      const d = driver(app);
      await d.js(RECORDER);
      await sleep(3500);
      await before?.(d, app);
      await sleep(700);
      // Held at 0 as they start; timers and the clock wait too: a class as long as its motion would go, a tab drawn anew would start late (lag in WindowTabs.tsx).
      await d.js(`(() => { __motion.list.length = 0; __motion.hold = true; const real = window.setTimeout; window.setTimeout = (f, t, ...a) => real(f, t >= 100 ? 1e6 : t, ...a); const now = performance.now(); performance.now = () => now; return 1; })()`);
      await act(d, app);
      await sleep(300);
      const frames: object[] = [];
      for (const [i, part] of [0, 0.2, 0.45, 0.7, 1].entries()) {
        const at = Math.round(ms * part);
        await d.js(`(() => { for (const a of document.getAnimations()) { const { endTime } = a.effect.getComputedTiming(); if (endTime < 1000) { a.pause(); a.currentTime = Math.min(${at}, endTime); } } return 1; })()`);
        await sleep(80);
        const file = `${name}-${i + 1}-${at}ms.png`;
        const { data } = await app.page.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(dir, file), Buffer.from(data, 'base64'));
        frames.push({ file, ms: at, part });
      }
      const seen = (await d.js<Seen[]>('__motion.list')).filter(moves).map((x) => `${x.what}: ${x.prop} ${x.ms}ms${x.delay ? ` delay ${Math.round(x.delay)}` : ''}`);
      log.push({ name, view: view || 'main', size: '1440x900', frames, moves: [...new Set(seen)] });
      console.log(`${name}: ${frames.length} frames, ${new Set(seen).size} motions`);
    } finally {
      await app.stop();
    }
  }
  writeFileSync(join(dir, 'frames.json'), JSON.stringify(log, null, 2));
}

const dir = opt('--frames');
(dir ? film(dir) : audit()).catch((e) => (console.error(e), process.exit(1)));
