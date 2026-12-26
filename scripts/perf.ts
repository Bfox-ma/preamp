// Interaction-latency benchmark: launches the built app in demo mode (throwaway profile, window moved
// off-screen) and drives it over the Chrome DevTools Protocol. For each interaction it measures input
// event -> end of the first frame showing the change, long tasks / long animation frames in between,
// and the main process's event-loop delay and wire pushes. Optional Chrome traces of the slowest three.
//
//   npx tsx scripts/perf.ts [--out <dir>] [--name baseline] [--reps 5] [--only rail,close,menus,dialogs,editing,resume,idle]
//                           [--no-build] [--no-trace] [--trace-top 3] [--trace <interaction name>...]
//                           [--compare <old.json>] [--visible] [--transcript <sessionId>]
//   npx tsx scripts/perf.ts --compare <old.json> --against <new.json>     (just print a comparison)
//   npx tsx scripts/perf.ts --render <results.json>                       (rebuild its .md)
//
// Never touches the user's running app: separate process, throwaway %TEMP%\quill-demo-<pid> profile,
// the Start-menu shortcut write is disabled, only the process tree we spawned is ever killed. The big
// resume uses a scratch CLAUDE_CONFIG_DIR under <out>/claude-config holding a COPY of one real transcript.

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sleep, type Cdp } from './perf/cdp';
import { launch, REPO, type App } from './perf/launch';
import { PAGE_HELPER } from './perf/page';
import { saveTrace, startMainProfile, startTrace, stopMainProfile, stopTrace, summarizeCpuProfile, summarizeTrace, top } from './perf/trace';

// ---------------------------------------------------------------- args

const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(`--${n}`);
const opt = (n: string, d?: string) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
};
const opts = (n: string) => argv.flatMap((a, i) => (a === `--${n}` && argv[i + 1] ? [argv[i + 1]] : []));

const OUT = resolve(opt('out', join(tmpdir(), 'quill-perf'))!);
const NAME = opt('name', 'perf')!;
const REPS = Math.max(1, +(opt('reps', '5') ?? 5));
const ONLY = opt('only')?.split(',');
const VISIBLE = flag('visible');
const ALL_GROUPS = ['rail', 'close', 'menus', 'dialogs', 'editing', 'resume', 'idle'] as const;
type Group = (typeof ALL_GROUPS)[number];

// ---------------------------------------------------------------- results

type Rep = {
  name: string;
  ok: boolean;
  ms: number | null;
  error?: string;
  queueMs?: number | null;
  marks?: Record<string, number>;
  longTasks: number;
  longTaskMs: number;
  maxTaskMs: number;
  loafs: { dur: number; block: number; scripts: { fn: string; src: string; inv: string; type: string; dur: number; forced: number }[] }[];
  events: { name: string; dur: number; handlerMs: number }[];
  mutations: number;
  mutationBatches: number;
  mainLoopMaxMs: number;
  sends: Record<string, { n: number; bytes: number }>;
  note?: string;
};
type FrameStat = { name: string; frames: number[]; note?: string };
type Idle = {
  label: string;
  seconds: number;
  cpuPct: Record<string, number>;
  sends: Record<string, { n: number; bytes: number }>;
  page: { mutations: number; mutationBatches: number; loafs: number; loafMs: number; longTasks: number; longTaskMs: number };
  mainLoop: { maxMs: number; p99Ms: number };
};
type TraceSummary = { name: string; file: string; mainProfile: string; ms: number | null; renderer: ReturnType<typeof summarizeTrace>; main: { totalMs: number; self: ReturnType<typeof top>; inclusive: ReturnType<typeof top> } };
type Run = {
  name: string;
  date: string;
  commit: string;
  dirty: boolean;
  electron: string;
  cpu: string;
  reps: number;
  build: string;
  transcript?: { id: string; mb: number };
  reps_: Rep[];
  frames: FrameStat[];
  idle: Idle[];
  traces: TraceSummary[];
  notes: string[];
};

const run: Run = {
  name: NAME,
  date: new Date().toISOString(),
  commit: git(['rev-parse', '--short', 'HEAD']),
  dirty: git(['status', '--porcelain', '--', 'src']).length > 0,
  electron: readJson(join(REPO, 'node_modules', 'electron', 'package.json'))?.version ?? '?',
  cpu: `${cpus()[0]?.model?.trim()} x${cpus().length}`,
  reps: REPS,
  build: 'out/ (npx electron-vite build, production, minified)',
  reps_: [],
  frames: [],
  idle: [],
  traces: [],
  notes: [],
};

function git(a: string[]) {
  try {
    return execFileSync('git', a, { cwd: REPO, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}
function readJson(f: string): any {
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return undefined;
  }
}
const log = (s: string) => console.log(s);

// ---------------------------------------------------------------- context + input

type Ctx = { app: App; page: Cdp; main: Cdp; reps: number; traceName?: string; traced: Set<string>; traceDir: string; label: string };

const KEYS: Record<string, { key: string; code: string; vk: number }> = {
  Enter: { key: 'Enter', code: 'Enter', vk: 13 },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  Backslash: { key: '\\', code: 'Backslash', vk: 220 },
  KeyI: { key: 'i', code: 'KeyI', vk: 73 },
  KeyA: { key: 'a', code: 'KeyA', vk: 65 },
};
const CTRL = 2;

async function press(c: Ctx, name: keyof typeof KEYS | string, modifiers = 0) {
  const k = KEYS[name];
  await c.page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers });
  await c.page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers });
}
function charKey(ch: string) {
  if (ch === ' ') return { code: 'Space', vk: 32 };
  if (ch === '/') return { code: 'Slash', vk: 191 };
  if (ch === '-') return { code: 'Minus', vk: 189 };
  if (/[a-z]/i.test(ch)) return { code: `Key${ch.toUpperCase()}`, vk: ch.toUpperCase().charCodeAt(0) };
  if (/[0-9]/.test(ch)) return { code: `Digit${ch}`, vk: ch.charCodeAt(0) };
  return { code: '', vk: 0 };
}
async function typeCh(c: Ctx, ch: string) {
  const { code, vk } = charKey(ch);
  await c.page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, code, windowsVirtualKeyCode: vk, text: ch, unmodifiedText: ch });
  await c.page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code, windowsVirtualKeyCode: vk });
}
async function typeText(c: Ctx, s: string) {
  for (const ch of s) await typeCh(c, ch);
}
/** Centre of the element an expression returns (null if missing or not laid out). */
async function at(c: Ctx, elExpr: string): Promise<{ x: number; y: number } | null> {
  return c.page.eval(`(() => { const e = (${elExpr}); if (!e) return null; const r = e.getBoundingClientRect(); if (!r.width || !r.height) return null; return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
}
async function click(c: Ctx, p: { x: number; y: number }, button: 'left' | 'middle' = 'left') {
  const buttons = button === 'left' ? 1 : 4;
  await c.page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
  await c.page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button, buttons, clickCount: 1 });
  await c.page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button, buttons: 0, clickCount: 1 });
}
/** Park the pointer over the transcript so no hover card (rail preview) opens between reps. */
async function park(c: Ctx) {
  await c.page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 420 });
}
async function waitFor(c: Ctx, expr: string, timeoutMs = 15000): Promise<boolean> {
  const t = Date.now();
  while (Date.now() - t < timeoutMs) {
    if (await c.page.eval<boolean>(`!!(${expr})`).catch(() => false)) return true;
    await sleep(100);
  }
  return false;
}
const settle = (ms = 400) => sleep(ms);

const ROW = (name: string) => `[...document.querySelectorAll('.rl-row[data-lane]')].find((e) => (e.getAttribute('aria-label') || '').startsWith(${JSON.stringify(name + ',')}))`;
const PANE_LABEL = `document.querySelector('section.pane.active')?.getAttribute('aria-label')`;
/** Main's push has caught up with the window's optimistic focus / close (App sets data-pending while one waits). */
const SETTLED = `!document.querySelector('.shell[data-pending]') && !document.querySelector('section.pane.active[aria-busy]')`;
const PROMPT = `document.querySelector('section.pane.active textarea')`;
const TRANSCRIPT = `document.querySelector('section.pane.active .transcript')`;

type Spec = { start: string[]; pred: string; snap?: string; marks?: Record<string, string>; timeout?: number };

async function measure(c: Ctx, name: string, spec: Spec, action: () => Promise<void>, note?: string): Promise<Rep> {
  const tracing = c.traceName === name && !c.traced.has(name);
  if (tracing) {
    c.traced.add(name);
    await startTrace(c.page);
    await startMainProfile(c.main);
  }
  const timeout = spec.timeout ?? 10_000;
  await c.main.eval('__perfMain.eldReset(); __perfMain.resetSends(); true');
  const id = await c.page.eval<number>(`__perf.arm(${JSON.stringify({ ...spec, timeout })})`);
  await action();
  const r = await c.page.eval<any>(`__perf.result(${id})`, { timeoutMs: timeout + 15_000 });
  const m = await c.main.eval<any>('({ eld: __perfMain.eld(), sends: __perfMain.sends() })');
  const rep: Rep = { name, ...r, mainLoopMaxMs: +m.eld.maxMs.toFixed(1), sends: m.sends, note };
  if (r.preSatisfied) rep.error = 'predicate already true before input';
  if (tracing) {
    await sleep(300);
    await finishTrace(c, name, rep.ms);
  } else if (c.traceName === undefined) {
    run.reps_.push(rep);
  }
  const lt = rep.longTasks ? ` long=${rep.longTasks} (max ${Math.round(rep.maxTaskMs)}ms)` : '';
  log(`  ${name.padEnd(46)} ${rep.ok ? `${rep.ms!.toFixed(1)}ms` : `FAIL ${rep.error}`}${lt} main-loop ${rep.mainLoopMaxMs}ms${note ? `  [${note}]` : ''}`);
  return rep;
}

async function finishTrace(c: Ctx, name: string, ms: number | null) {
  const events = await stopTrace(c.page);
  const profile = await stopMainProfile(c.main);
  const slug = name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
  const file = join(c.traceDir, `trace-${slug}.json`);
  const mainFile = join(c.traceDir, `main-${slug}.cpuprofile`);
  saveTrace(file, events);
  writeFileSync(mainFile, JSON.stringify(profile));
  const mp = summarizeCpuProfile(profile);
  run.traces.push({ name, file, mainProfile: mainFile, ms, renderer: summarizeTrace(events), main: { totalMs: mp.totalMs, self: top(mp.rows, 'selfMs'), inclusive: top(mp.rows, 'totalMs') } });
  log(`    traced -> ${file}`);
}

const IDLE_TRACE = 'idle 3 s: big transcript focused';

async function frameBurst(c: Ctx, name: string, p: { x: number; y: number }, deltaY: number, n = 30) {
  const framesP = c.page.eval<number[]>(`__perf.frames(${n * 16 + 600})`, { timeoutMs: 30_000 });
  for (let i = 0; i < n; i++) {
    await c.page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: p.x, y: p.y, deltaX: 0, deltaY });
    await sleep(16);
  }
  const frames = await framesP;
  if (c.traceName === undefined) run.frames.push({ name, frames: frames.map((f) => +f.toFixed(2)) });
  const s = [...frames].sort((a, b) => a - b);
  log(`  ${name.padEnd(46)} median frame ${s[s.length >> 1]?.toFixed(1)}ms worst ${s[s.length - 1]?.toFixed(1)}ms (${frames.length} frames)`);
}

async function idleWindow(c: Ctx, label: string, ms = 10_000) {
  await sleep(2000);
  await c.main.eval('__perfMain.resetSends(); __perfMain.sizing(true); __perfMain.eldReset(); true');
  const m0 = await c.main.eval<any[]>('__perfMain.metrics()');
  const pageIdle = await c.page.eval<any>(`__perf.idle(${ms})`, { timeoutMs: ms + 15_000 });
  const m1 = await c.main.eval<any[]>('__perfMain.metrics()');
  const sends = await c.main.eval<any>('__perfMain.sends()');
  const eld = await c.main.eval<any>('__perfMain.eld()');
  await c.main.eval('__perfMain.sizing(false); true');
  const secs = pageIdle.ms / 1000;
  const cpuPct: Record<string, number> = {};
  for (const a of m1) {
    const b = m0.find((x) => x.pid === a.pid);
    if (!b || typeof a.cum !== 'number') continue;
    const k = a.type === 'Browser' ? 'main' : a.type === 'Tab' ? 'renderer' : a.type.toLowerCase();
    cpuPct[k] = +((cpuPct[k] ?? 0) + ((a.cum - b.cum) / secs) * 100).toFixed(1);
  }
  const idle: Idle = { label, seconds: +secs.toFixed(1), cpuPct, sends, page: pageIdle, mainLoop: { maxMs: +eld.maxMs.toFixed(1), p99Ms: +eld.p99Ms.toFixed(1) } };
  if (c.traceName === undefined) run.idle.push(idle);
  const pushes = Object.entries(sends).map(([k, v]: [string, any]) => `${k} ${(v.n / secs).toFixed(1)}/s ${(v.bytes / secs / 1024).toFixed(1)}KB/s`).join(', ');
  log(`  idle (${label}): cpu ${JSON.stringify(cpuPct)} pushes: ${pushes || 'none'}; DOM mutation batches ${pageIdle.mutationBatches} (${(pageIdle.mutationBatches / secs).toFixed(1)}/s); long frames ${pageIdle.loafs}`);
}

// ---------------------------------------------------------------- launch helpers

const APP = opt('app') ? resolve(opt('app')!) : '.';
let appPath = APP;
let cfgDir: string | undefined;

async function withApp(label: string, c0: Partial<Ctx>, fn: (c: Ctx) => Promise<void>, env: Record<string, string> = {}) {
  const app = await launch({ appPath, env: { ...(cfgDir ? { CLAUDE_CONFIG_DIR: cfgDir } : {}), ...env }, visible: VISIBLE, log: (s) => log(`  [${s}]`) });
  const c: Ctx = { app, page: app.page, main: app.main, reps: c0.reps ?? REPS, traceName: c0.traceName, traced: c0.traced ?? new Set(), traceDir: c0.traceDir ?? OUT, label };
  try {
    await c.page.eval(PAGE_HELPER);
    await settle(1500); // first paint, demo seeding, initial pushes
    await park(c);
    await fn(c);
  } catch (e) {
    const msg = `${label}: ${String((e as Error)?.message ?? e)}`;
    run.notes.push(`ERROR ${msg}`);
    log(`  ERROR ${msg}`);
  } finally {
    const blocked = await app.main.eval<string[]>('__perfMain.blocked()').catch(() => []);
    if (blocked.length) run.notes.push(`${label}${c.traceName ? ' (trace run)' : ''}: the app tried to start Claude ${blocked.length}x in demo mode (${[...new Set(blocked)].join(', ')}); blocked by the harness`);
    await app.stop();
  }
}

// ---------------------------------------------------------------- groups

const DEMO_SESSIONS = ['Transcript groups', 'Reach phase 2 copy', 'KB layout pass', 'Harbor drill-ins', 'LP void report fix', 'QSR demo polish'];

async function focusRow(c: Ctx, name: string) {
  const p = await at(c, ROW(name));
  if (!p) throw new Error(`no rail row ${name}`);
  await click(c, p);
  await waitFor(c, `${PANE_LABEL} === ${JSON.stringify(name)}`);
  await park(c);
  await settle(600);
}

const GROUPS: Record<Group, (c0: Partial<Ctx>) => Promise<void>> = {
  /** 2. Click another session in the rail until its pane shows it. */
  async rail(c0) {
    await withApp('rail', c0, async (c) => {
      let k = 0;
      for (let i = 0; i < c.reps; i++) {
        let name = DEMO_SESSIONS[k++ % DEMO_SESSIONS.length];
        if ((await c.page.eval(PANE_LABEL)) === name) name = DEMO_SESSIONS[k++ % DEMO_SESSIONS.length];
        const p = await at(c, ROW(name));
        if (!p) throw new Error(`no rail row ${name}`);
        await measure(
          c,
          'focus switch (rail click)',
          { start: ['mouseup'], pred: `${PANE_LABEL} === ${JSON.stringify(name)}`, marks: { wire: `${PANE_LABEL} === ${JSON.stringify(name)} && ${SETTLED}` } },
          () => click(c, p),
          name,
        );
        await park(c);
        await settle(600);
      }
    });
  },

  /** 1. Middle-click a rail row to close it. Fresh launch per rep, so every close is of a session with its demo content. */
  async close(c0) {
    for (let i = 0; i < (c0.reps ?? REPS); i++) {
      await withApp(`close #${i + 1}`, { ...c0, reps: 1 }, async (c) => {
        // A background row that is not working (a working one asks "Stop and close?" first, by design).
        const bg = await c.page.eval<{ id: string; label: string } | null>(
          `(() => { const r = [...document.querySelectorAll('.rl-row[data-lane]')].filter((e) => !e.classList.contains('on') && !e.classList.contains('working')); const e = r[${i} % r.length]; return e ? { id: e.dataset.lane, label: e.getAttribute('aria-label').split(',')[0] } : null; })()`,
        );
        if (!bg) throw new Error('no closable background row');
        const p = await at(c, `document.querySelector('.rl-row[data-lane="${bg.id}"]')`);
        await measure(c, 'close session: middle-click background row', { start: ['mouseup'], pred: `!document.querySelector('.rl-row[data-lane="${bg.id}"]')`, marks: { wire: `!document.querySelector('.rl-row[data-lane="${bg.id}"]') && ${SETTLED}` } }, () => click(c, p!, 'middle'), bg.label);
        await park(c);
        await settle(800);
        // The focused row: it disappears and another session takes the pane.
        const name = ['KB layout pass', 'QSR demo polish', 'Reach phase 2 copy'].filter((x) => x !== bg.label)[i % 2];
        if ((await c.page.eval(PANE_LABEL)) !== name) await focusRow(c, name);
        const id = await c.page.eval<string>(`${ROW(name)}?.dataset.lane`);
        const q = await at(c, ROW(name));
        await measure(
          c,
          'close session: middle-click focused row',
          { start: ['mouseup'], snap: PANE_LABEL, pred: `!document.querySelector('.rl-row[data-lane="${id}"]') && ${PANE_LABEL} !== init`, marks: { rowGone: `!document.querySelector('.rl-row[data-lane="${id}"]')`, wire: `!document.querySelector('.rl-row[data-lane="${id}"]') && ${PANE_LABEL} !== init && ${SETTLED}` } },
          () => click(c, q!, 'middle'),
          name,
        );
      });
    }
  },

  /** 4. Each menu, from the list the sidebar's More key opens: pointerdown until it shows; Esc until it is gone. */
  async menus(c0) {
    await withApp('menus', c0, async (c) => {
      const titles = await c.page.eval<string[]>(`[...document.querySelectorAll('.mbar-title')].map((b) => b.textContent.trim())`);
      for (let i = 0; i < c.reps; i++) {
        for (let t = 0; t < titles.length; t++) {
          const title = titles[t];
          await click(c, (await at(c, `document.querySelector('.rl-menu')`))!);
          await settle(200);
          const p = await at(c, `document.querySelectorAll('.mbar-title')[${t}]`);
          await measure(
            c,
            title === 'View' ? 'menu open: View' : 'menu open: other titles',
            { start: ['pointerdown'], pred: `document.querySelector('.mbar-menu')?.getAttribute('aria-label') === ${JSON.stringify(title)}` },
            () => click(c, p!),
            title,
          );
          await settle(200);
          await measure(c, 'menu close (Esc)', { start: ['keydown'], pred: `!document.querySelector('.mbar-menu')` }, () => press(c, 'Escape'), title);
          await park(c);
          await settle(250);
        }
      }
    });
  },

  /** 5 + 10 + 3a. Settings (/config), Accounts modal, account chip dropdown, slash palette, resume picker (small list). */
  async dialogs(c0) {
    await withApp('dialogs', c0, async (c) => {
      // A finished session: /resume is refused while a turn runs (by design), and 'Transcript groups' is working.
      await focusRow(c, 'QSR demo polish');
      const focusPrompt = async () => {
        const p = await at(c, PROMPT);
        if (p) await click(c, p);
        await settle(150);
      };
      for (let i = 0; i < c.reps; i++) {
        // Settings via /config (typed, then Enter is the measured input).
        await focusPrompt();
        await typeCommand(c, '/config');
        await settle(250);
        await measure(c, 'settings dialog open (/config Enter)', { start: ['keydown'], pred: `document.querySelector('section.dlg-box[aria-label="Settings"]')` }, () => press(c, 'Enter'));
        await settle(300);
        // The Config tab opens with its search box active; the first Esc leaves search (as the CLI), the second closes.
        await press(c, 'Escape');
        await settle(200);
        await measure(c, 'settings dialog close (Esc)', { start: ['keydown'], pred: `!document.querySelector('section.dlg-box[aria-label="Settings"]')` }, () => press(c, 'Escape'));
        await settle(300);

        // Accounts modal from the title bar's limits button.
        const lim = await at(c, `document.querySelector('button.limit')`);
        if (lim) {
          await measure(c, 'accounts modal open (limits click)', { start: ['mouseup'], pred: `document.querySelector('.modal[aria-modal][aria-label="Accounts"]')` }, () => click(c, lim));
          await settle(300);
          await measure(c, 'accounts modal close (Esc)', { start: ['keydown'], pred: `!document.querySelector('.modal[aria-modal][aria-label="Accounts"]')` }, () => press(c, 'Escape'));
          await park(c);
          await settle(300);
        }

        // Account chip dropdown (needs two accounts: the launcher seeds a fake second one).
        const chip = await at(c, `document.querySelector('section.pane.active .chip-select')`);
        if (chip) {
          await measure(c, 'account chip dropdown open', { start: ['mouseup'], pred: `document.querySelector('.chip-menu')` }, () => click(c, chip));
          await settle(200);
          await measure(c, 'account chip dropdown close (Esc)', { start: ['keydown'], pred: `!document.querySelector('.chip-menu')` }, () => press(c, 'Escape'));
          await park(c);
          await settle(300);
        } else if (i === 0) run.notes.push('account chip not found (needs 2+ accounts)');

        // Slash palette.
        await focusPrompt();
        await measure(c, "slash palette open ('/')", { start: ['keydown'], pred: `document.querySelector('.sc-sheet')` }, () => typeCh(c, '/'));
        await settle(200);
        await measure(c, 'slash palette close (Backspace)', { start: ['keydown'], pred: `!document.querySelector('.sc-sheet')` }, () => press(c, 'Backspace'));
        await settle(300);

        // Resume picker (this demo session's folder: a short list).
        await focusPrompt();
        await typeCommand(c, '/resume');
        await settle(250);
        await measure(c, 'resume picker open (demo session)', { start: ['keydown'], pred: `document.querySelector('.dlg-resume')` }, () => press(c, 'Enter'), 'short list');
        await settle(500);
        await press(c, 'Escape');
        await waitFor(c, `!document.querySelector('.dlg-resume')`);
        await settle(300);
      }
    });
  },

  /** 6-9: typing, scrolling, split, Details full/thin, Details filter. */
  async editing(c0) {
    await withApp('editing', c0, async (c) => {
      await focusRow(c, 'Transcript groups');
      await typing(c, 'keystroke in prompt (demo session)');
      // Scroll the first demo session whose transcript is long enough.
      let scrolled = false;
      for (const name of DEMO_SESSIONS) {
        if ((await c.page.eval(PANE_LABEL)) !== name) await focusRow(c, name);
        if (await c.page.eval<boolean>(`(${TRANSCRIPT})?.scrollHeight > (${TRANSCRIPT})?.clientHeight + 200`)) {
          await scrolling(c, 'demo session');
          scrolled = true;
          break;
        }
      }
      if (!scrolled) run.notes.push('scroll demo session: no demo transcript is long enough to scroll (measured on the big transcript instead)');
      await focusRow(c, 'Transcript groups');
      for (let i = 0; i < c.reps; i++) {
        const count = `document.querySelector('main.center')?.className`; // the grid's n<panes> class (hidden kept-mounted panes are sections too)
        await measure(c, 'split (Ctrl+\\)', { start: ['keydown'], snap: count, pred: `${count} !== init` }, () => press(c, 'Backslash', CTRL));
        await settle(600);
        await measure(c, 'unsplit (Ctrl+\\)', { start: ['keydown'], snap: count, pred: `${count} !== init` }, () => press(c, 'Backslash', CTRL));
        await settle(600);
      }
      const asides = `[...document.querySelectorAll('aside')].map((a) => a.className).join('|')`;
      for (let i = 0; i < c.reps; i++) {
        await measure(c, 'details full -> thin (Ctrl+I)', { start: ['keydown'], snap: asides, pred: `${asides} !== init` }, () => press(c, 'KeyI', CTRL));
        await settle(500);
        await measure(c, 'details thin -> full (Ctrl+I)', { start: ['keydown'], snap: asides, pred: `${asides} !== init` }, () => press(c, 'KeyI', CTRL));
        await settle(500);
      }
      // Details filter: per keystroke.
      const input = `document.querySelector('label.df-filter input')`;
      const p = await at(c, input);
      if (!p) run.notes.push('details filter input not found');
      else {
        await click(c, p);
        await settle(200);
        const text = 'read files';
        for (let n = 1; n <= text.length; n++) {
          await measure(c, 'keystroke in Details filter', { start: ['keydown'], pred: `(${input})?.value.length >= ${n}` }, () => typeCh(c, text[n - 1]));
          await sleep(60);
        }
      }
    });
  },

  /** 3. Resume a big real transcript (scratch copy). Fresh launch per rep. Then typing, scrolling, switching and closing with it loaded. */
  async resume(c0) {
    if (!cfgDir) {
      run.notes.push('resume skipped: no transcript copy');
      return;
    }
    for (let i = 0; i < (c0.reps ?? Math.min(REPS, 3)); i++) {
      resetConfig();
      await withApp(`resume #${i + 1}`, { ...c0, reps: c0.reps ?? REPS }, async (c) => {
        // The focused demo session is in another folder: widen the picker to all projects (Ctrl+A, as the CLI)
        // and pick the copy. It opens as a new session in the transcript's own folder (openSessionIn).
        const p = await at(c, PROMPT);
        if (p) await click(c, p);
        await typeCommand(c, '/resume');
        await settle(250);
        await measure(c, 'resume picker open (empty session)', { start: ['keydown'], pred: `document.querySelector('.dlg-resume')` }, () => press(c, 'Enter'));
        await settle(800);
        await press(c, 'KeyA', CTRL);
        if (!(await waitFor(c, `document.querySelector('.dlg-resume .dlg-list')?.children.length > 0`, 20000))) throw new Error('resume picker lists no conversations (all projects)');
        await settle(800);
        const r = await measure(
          c,
          'resume: pick big transcript -> transcript shown',
          {
            start: ['keydown'],
            pred: `${TRANSCRIPT}?.children.length > 50`,
            marks: { pickerClosed: `!document.querySelector('.dlg-resume')`, resuming: `!!document.querySelector('.tx-resuming')` },
            timeout: 120_000,
          },
          () => press(c, 'Enter'),
          run.transcript ? `${run.transcript.mb} MB transcript` : undefined,
        );
        if (!r.ok) return;
        await settle(2000);
        // Tail-first mount check: once settled, every row is in and the view sits at the bottom.
        console.log(`  after resume: ${await c.page.eval<string>(`(() => { const t = ${TRANSCRIPT}; const el = t; return 'rows ' + (t?.children.length ?? 0) + ', gap to bottom ' + (el ? Math.round(el.scrollHeight - el.scrollTop - el.clientHeight) : '?') + 'px'; })()`)}`);
        const bigId = await c.page.eval<string>(`document.querySelector('.rl-row.on')?.dataset.lane`);
        const bigName = await c.page.eval<string>(PANE_LABEL);
        await typing(c, 'keystroke in prompt (big transcript)', i === 0 ? 20 : 10);
        await scrolling(c, 'big transcript');
        // Picker over a loaded big transcript.
        const p2 = await at(c, PROMPT);
        if (p2) await click(c, p2);
        await typeCommand(c, '/resume');
        await settle(250);
        await measure(c, 'resume picker open (big transcript loaded)', { start: ['keydown'], pred: `document.querySelector('.dlg-resume')` }, () => press(c, 'Enter'));
        await settle(400);
        await press(c, 'Escape');
        await waitFor(c, `!document.querySelector('.dlg-resume')`);
        await settle(500);
        // Switch away and back to the big session.
        for (let k = 0; k < 2; k++) {
          await focusRow(c, DEMO_SESSIONS[k]);
          const q = await at(c, `document.querySelector('.rl-row[data-lane="${bigId}"]')`);
          await measure(c, 'focus switch to big-transcript session', { start: ['mouseup'], pred: `${PANE_LABEL} === ${JSON.stringify(bigName)}`, marks: { wire: `${PANE_LABEL} === ${JSON.stringify(bigName)} && ${SETTLED}` } }, () => click(c, q!));
          await park(c);
          await settle(800);
        }
        if (i === 0 && c.traceName === undefined) await idleWindow(c, 'big transcript focused, demo agents ticking');
        if (c.traceName === IDLE_TRACE) {
          await sleep(2000);
          await startTrace(c.page);
          await startMainProfile(c.main);
          await sleep(3000);
          await finishTrace(c, IDLE_TRACE, null);
        }
        const q = await at(c, `document.querySelector('.rl-row[data-lane="${bigId}"]')`);
        await measure(
          c,
          'close session: middle-click big focused row',
          { start: ['mouseup'], snap: PANE_LABEL, pred: `!document.querySelector('.rl-row[data-lane="${bigId}"]') && ${PANE_LABEL} !== init`, marks: { rowGone: `!document.querySelector('.rl-row[data-lane="${bigId}"]')`, wire: `!document.querySelector('.rl-row[data-lane="${bigId}"]') && ${PANE_LABEL} !== init && ${SETTLED}` } },
          () => click(c, q!, 'middle'),
        );
      });
    }
  },

  /** Background work with no input: CPU per process, wire pushes per channel, DOM mutation batches. */
  async idle(c0) {
    await withApp('idle', c0, async (c) => {
      await idleWindow(c, 'demo start screen, demo agents ticking');
      await focusRow(c, 'QSR demo polish');
      await idleWindow(c, "finished session focused ('QSR demo polish')");
    });
  },
};

async function typing(c: Ctx, name: string, n = 20) {
  const p = await at(c, PROMPT);
  if (!p) {
    run.notes.push(`${name}: prompt not found`);
    return;
  }
  await click(c, p);
  await settle(200);
  const text = 'make the rail faster '.slice(0, n).padEnd(n, 'x');
  const base = await c.page.eval<number>(`${PROMPT}.value.length`);
  for (let k = 1; k <= n; k++) {
    await measure(c, name, { start: ['keydown'], pred: `${PROMPT}?.value.length >= ${base + k}` }, () => typeCh(c, text[k - 1]));
    await sleep(70); // ~14 chars/s, a fast typist
  }
  await clearPrompt(c);
  await settle(300);
}

/** Empty the focused pane's prompt with Backspace (caret is at the end after typing). */
async function clearPrompt(c: Ctx) {
  for (let i = 0; i < 400; i++) {
    const n = await c.page.eval<number>(`${PROMPT}?.value.length ?? 0`);
    if (!n) return;
    await press(c, 'Backspace');
  }
  throw new Error('could not clear the prompt');
}

/**
 * Type a slash command into an empty prompt. Never leaves anything else in the prompt: Enter on stray
 * text would send it as a prompt (and demo mode does not stop every session from starting Claude).
 */
async function typeCommand(c: Ctx, text: string) {
  const p = await at(c, PROMPT);
  if (!p) throw new Error('prompt not found');
  await click(c, p);
  await settle(150);
  await clearPrompt(c);
  await typeText(c, text);
  const v = await c.page.eval<string>(`${PROMPT}?.value`);
  if (v !== text) {
    await clearPrompt(c);
    throw new Error(`prompt held ${JSON.stringify(v)} instead of ${text}; not pressing Enter`);
  }
}

async function scrolling(c: Ctx, label: string) {
  const p = await at(c, TRANSCRIPT);
  if (!p) {
    run.notes.push(`scroll ${label}: transcript not found`);
    return;
  }
  const scrollable = await c.page.eval<boolean>(`(${TRANSCRIPT}).scrollHeight > (${TRANSCRIPT}).clientHeight + 200`);
  if (!scrollable) {
    run.notes.push(`scroll ${label}: transcript too short to scroll`);
    return;
  }
  for (let i = 0; i < c.reps; i++) {
    const dy = i % 2 === 0 ? -360 : 240;
    await measure(c, `scroll: wheel -> moved (${label})`, { start: ['wheel'], snap: `${TRANSCRIPT}.scrollTop`, pred: `${TRANSCRIPT}.scrollTop !== init` }, () =>
      c.page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: p.x, y: p.y, deltaX: 0, deltaY: dy }),
    );
    await settle(300);
  }
  await frameBurst(c, `scroll: frame time, 30-wheel burst (${label})`, p, -120);
  await settle(300);
  await frameBurst(c, `scroll: frame time, 30-wheel burst (${label})`, p, 120);
  await settle(300);
}

// ---------------------------------------------------------------- transcript copy

/**
 * One real transcript, copied (read-only) to <out>/transcript-pristine/<its project folder>/<id>.jsonl, and
 * from there into a fresh scratch CLAUDE_CONFIG_DIR (<out>/claude-config) before every resume launch: a run
 * can write to the config dir (see the spawn guard in perf/launch.ts), so each launch starts from the same
 * bytes and before/after runs resume the same conversation. It keeps its project folder name because a
 * picked conversation opens in its recorded folder. The original under ~/.claude is only ever read.
 */
async function prepareTranscript(): Promise<void> {
  const pristine = join(OUT, 'transcript-pristine');
  mkdirSync(pristine, { recursive: true });
  const copies = () => readdirSync(pristine).flatMap((d) => { try { return readdirSync(join(pristine, d)).filter((f) => f.endsWith('.jsonl')).map((f) => join(pristine, d, f)); } catch { return []; } });
  let have = copies();
  const want = opt('transcript');
  const root = join(homedir(), '.claude', 'projects');
  const copyIn = (src: string) => {
    const parts = src.split(/[\\/]/);
    const dir = join(pristine, parts[parts.length - 2]);
    mkdirSync(dir, { recursive: true });
    copyFileSync(src, join(dir, parts[parts.length - 1]));
  };
  if (want && !have.some((f) => f.endsWith(`${want}.jsonl`))) {
    if (have.length) throw new Error(`${pristine} already holds another transcript; use a fresh --out`);
    const src = readdirSync(root).map((d) => join(root, d, `${want}.jsonl`)).find((f) => existsSync(f));
    if (!src) throw new Error(`transcript ${want} not found under ${root}`);
    copyIn(src);
    have = copies();
  }
  if (!have.length) {
    // Most visible messages among the largest transcripts not written in the last 30 minutes.
    const { getSessionMessages } = await import('@anthropic-ai/claude-agent-sdk');
    const files: { f: string; id: string; size: number }[] = [];
    for (const d of readdirSync(root)) {
      let names: string[] = [];
      try {
        names = readdirSync(join(root, d));
      } catch {
        continue;
      }
      for (const n of names) {
        if (!n.endsWith('.jsonl')) continue;
        const st = statSync(join(root, d, n));
        if (Date.now() - st.mtimeMs > 30 * 60_000) files.push({ f: join(root, d, n), id: n.slice(0, -6), size: st.size });
      }
    }
    let best: { f: string; id: string; n: number } | undefined;
    for (const x of files.sort((a, b) => b.size - a.size).slice(0, 30)) {
      const n = (await getSessionMessages(x.id).catch(() => [])).filter((m: any) => !m.parent_tool_use_id).length;
      if (!best || n > best.n) best = { f: x.f, id: x.id, n };
    }
    if (!best) throw new Error('no transcript found');
    copyIn(best.f);
    have = copies();
    log(`copied transcript ${best.id} (${best.n} messages) into ${pristine}`);
  }
  const f = have[0];
  const parts = f.split(/[\\/]/);
  run.transcript = { id: parts[parts.length - 1].slice(0, -6), mb: +(statSync(f).size / 1e6).toFixed(1) };
  pristineFile = f;
  cfgDir = join(OUT, 'claude-config');
}
let pristineFile: string | undefined;
/** A fresh scratch config dir holding only the pristine transcript copy. */
function resetConfig() {
  if (!cfgDir || !pristineFile) return;
  rmSync(cfgDir, { recursive: true, force: true });
  const parts = pristineFile.split(/[\\/]/);
  const dir = join(cfgDir, 'projects', parts[parts.length - 2]);
  mkdirSync(dir, { recursive: true });
  copyFileSync(pristineFile, join(dir, parts[parts.length - 1]));
}

// ---------------------------------------------------------------- report

type Row = { name: string; n: number; median: number | null; p90: number | null; worst: number | null; longTasks: number; maxTask: number; mainLoop: number; fails: number; notes: string };
const q = (s: number[], p: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))] : null);

function rows(r: Run): Row[] {
  const names = [...new Set(r.reps_.map((x) => x.name))];
  const out: Row[] = names.map((name) => {
    const reps = r.reps_.filter((x) => x.name === name);
    const ok = reps.filter((x) => x.ok && x.ms != null);
    const ms = ok.map((x) => x.ms!).sort((a, b) => a - b);
    const notes: string[] = [];
    const marks = new Map<string, number[]>();
    for (const x of ok) for (const [k, v] of Object.entries(x.marks ?? {})) marks.set(k, [...(marks.get(k) ?? []), v]);
    for (const [k, v] of marks) notes.push(`${k} median ${q([...v].sort((a, b) => a - b), 0.5)!.toFixed(0)}ms`);
    const pushes = new Map<string, number>();
    for (const x of reps) for (const [k, v] of Object.entries(x.sends ?? {})) pushes.set(k, (pushes.get(k) ?? 0) + v.n);
    if (pushes.size) notes.push(`pushes/rep ${[...pushes].map(([k, v]) => `${k} ${(v / reps.length).toFixed(1)}`).join(' ')}`);
    const queue = ok.map((x) => x.queueMs ?? 0).sort((a, b) => a - b);
    if (q(queue, 0.5)! > 8) notes.push(`input queued ${q(queue, 0.5)!.toFixed(0)}ms before handler`);
    const worstRep = ok.find((x) => x.ms === ms[ms.length - 1]);
    if (worstRep?.note && reps.some((x) => x.note !== worstRep.note)) notes.push(`worst: ${worstRep.note}`);
    else if (worstRep?.note && reps.length && reps.every((x) => x.note === worstRep.note)) notes.push(worstRep.note);
    const errs = [...new Set(reps.filter((x) => !x.ok || x.error).map((x) => x.error))];
    if (errs.length) notes.push(`errors: ${errs.join('; ')}`);
    return {
      name,
      n: reps.length,
      median: q(ms, 0.5),
      p90: q(ms, 0.9),
      worst: ms.length ? ms[ms.length - 1] : null,
      longTasks: reps.reduce((a, x) => a + x.longTasks, 0),
      maxTask: Math.round(reps.reduce((a, x) => Math.max(a, x.maxTaskMs), 0)),
      mainLoop: Math.round(reps.reduce((a, x) => Math.max(a, x.mainLoopMaxMs), 0)),
      fails: reps.filter((x) => !x.ok).length,
      notes: notes.join('; '),
    };
  });
  for (const f of uniqueFrames(r)) {
    const s = r.frames.filter((x) => x.name === f).flatMap((x) => x.frames).sort((a, b) => a - b);
    const janky = s.filter((x) => x > 25).length;
    out.push({ name: f, n: s.length, median: q(s, 0.5), p90: q(s, 0.9), worst: s[s.length - 1] ?? null, longTasks: 0, maxTask: 0, mainLoop: 0, fails: 0, notes: `frames, not latency; ${janky} of ${s.length} frames over 25ms` });
  }
  return out;
}
const uniqueFrames = (r: Run) => [...new Set(r.frames.map((x) => x.name))];
const f1 = (x: number | null) => (x == null ? '-' : x.toFixed(1));

function markdown(r: Run): string {
  const L: string[] = [];
  L.push(`# Preamp interaction latency: ${r.name}`, '');
  L.push(`${r.date} · commit ${r.commit}${r.dirty ? ' (src dirty)' : ''} · Electron ${r.electron} · ${r.cpu} · ${r.reps} reps · ${r.build}${r.transcript ? ` · big transcript ${r.transcript.id.slice(0, 8)} (${r.transcript.mb} MB)` : ''}`, '');
  L.push('Latency = input event timestamp to the end of the first frame that shows the change (rAF-polled DOM check, MessageChannel after the frame). Long tasks = renderer main-thread tasks over 50 ms during the interaction (sum over reps, and the longest). Main loop = worst main-process event-loop delay during any rep.', '');
  L.push('| Interaction | n | Median ms | p90 ms | Worst ms | Long tasks (max ms) | Main loop max ms | Notes |', '|---|---:|---:|---:|---:|---:|---:|---|');
  for (const x of rows(r)) L.push(`| ${x.name} | ${x.n} | ${f1(x.median)} | ${f1(x.p90)} | ${f1(x.worst)} | ${x.longTasks ? `${x.longTasks} (${x.maxTask})` : '0'} | ${x.mainLoop || '-'} | ${x.fails ? `**${x.fails} failed**; ` : ''}${x.notes.replace(/\|/g, '/')} |`);
  if (r.idle.length) {
    L.push('', '## Idle (10 s, no input)', '');
    L.push('| State | CPU % (main / renderer / gpu / other) | Wire pushes per s (KB/s) | DOM mutation batches /s | Long frames | Main loop max ms |', '|---|---|---|---:|---:|---:|');
    for (const i of r.idle) {
      const other = Object.entries(i.cpuPct).filter(([k]) => !['main', 'renderer', 'gpu'].includes(k)).reduce((a, [, v]) => a + v, 0);
      const pushes = Object.entries(i.sends).map(([k, v]) => `${k} ${(v.n / i.seconds).toFixed(1)} (${(v.bytes / i.seconds / 1024).toFixed(1)})`).join(', ') || 'none';
      L.push(`| ${i.label} | ${i.cpuPct.main ?? 0} / ${i.cpuPct.renderer ?? 0} / ${i.cpuPct.gpu ?? 0} / ${other.toFixed(1)} | ${pushes} | ${(i.page.mutationBatches / i.seconds).toFixed(1)} | ${i.page.loafs} (${Math.round(i.page.loafMs)} ms) | ${i.mainLoop.maxMs} |`);
    }
  }
  if (r.traces.length) {
    L.push('', '## Hotspots (Chrome traces of the slowest interactions)', '');
    for (const t of r.traces) {
      L.push(`### ${t.name} (${f1(t.ms)} ms in the traced rep)`, '');
      L.push(`Trace: \`${t.file}\` (open in DevTools Performance / ui.perfetto.dev). Main-process CPU profile: \`${t.mainProfile}\`.`, '');
      L.push(`Renderer main thread: ${t.renderer.busyMs} ms busy in tasks, ${t.renderer.cpuTotalMs} ms of JS samples.`, '');
      L.push('Timeline event types: ' + t.renderer.timeline.slice(0, 10).map((e) => `${e.name} ${e.ms}`).join(', '), '');
      L.push('| Renderer self time | ms | | Renderer inclusive | ms |', '|---|---:|---|---|---:|');
      const inc = t.renderer.inclusive.filter((x) => !/^\(|^(anonymous)/.test(x.fn));
      for (let k = 0; k < 12; k++) {
        const a = t.renderer.self[k], b = inc[k];
        if (!a && !b) break;
        L.push(`| ${a ? '`' + a.fn + '`' : ''} | ${a?.selfMs ?? ''} | | ${b ? '`' + b.fn + '`' : ''} | ${b?.totalMs ?? ''} |`);
      }
      L.push('', `Main process (${t.main.totalMs} ms sampled): ` + t.main.self.filter((x) => x.fn !== '(program)').slice(0, 8).map((x) => `\`${x.fn}\` ${x.selfMs}`).join(', '), '');
    }
  }
  if (r.notes.length) L.push('', '## Notes', '', ...r.notes.map((n) => `- ${n}`));
  return L.join('\n') + '\n';
}

function compare(before: Run, after: Run): string {
  const a = new Map(rows(before).map((x) => [x.name, x]));
  const L = [`Before: ${before.name} (${before.commit}, ${before.date})  After: ${after.name} (${after.commit}, ${after.date})`, ''];
  L.push('| Interaction | Before median | After median | Change | Before worst | After worst | Long tasks before -> after |', '|---|---:|---:|---:|---:|---:|---|');
  for (const x of rows(after)) {
    const b = a.get(x.name);
    const ch = b?.median && x.median != null ? `${(((x.median - b.median) / b.median) * 100).toFixed(0)}%` : '-';
    L.push(`| ${x.name} | ${f1(b?.median ?? null)} | ${f1(x.median)} | ${ch} | ${f1(b?.worst ?? null)} | ${f1(x.worst)} | ${b ? b.longTasks : '-'} -> ${x.longTasks} |`);
  }
  for (const [k] of a) if (!rows(after).some((x) => x.name === k)) L.push(`| ${k} | ${f1(a.get(k)!.median)} | (not run) | | | | |`);
  return L.join('\n') + '\n';
}

// ---------------------------------------------------------------- main

async function main() {
  const cmpFile = opt('compare');
  const renderFile = opt('render');
  if (renderFile) {
    // Rebuild the .md next to a results JSON (after merging or hand-editing reps).
    const r = readJson(resolve(renderFile)) as Run;
    writeFileSync(resolve(renderFile).replace(/\.json$/, '.md'), markdown(r));
    console.log(markdown(r));
    return;
  }
  if (cmpFile && opt('against')) {
    console.log(compare(readJson(resolve(cmpFile)), readJson(resolve(opt('against')!))));
    return;
  }
  mkdirSync(OUT, { recursive: true });
  if (!flag('no-build')) {
    log('building (npx electron-vite build)...');
    execFileSync('npx', ['electron-vite', 'build', '--logLevel', 'warn'], { cwd: REPO, stdio: 'inherit', shell: true });
  }
  const groups = (ONLY ?? [...ALL_GROUPS]).filter((g): g is Group => (ALL_GROUPS as readonly string[]).includes(g));
  if (groups.includes('resume')) {
    try {
      await prepareTranscript();
    } catch (e) {
      run.notes.push(`resume: ${String(e)}`);
    }
  }
  for (const g of groups) {
    log(`\n== ${g}`);
    await GROUPS[g]({});
  }

  // Traces of the slowest interactions (by median), on an unminified build so names are readable.
  const traceNames = opts('trace');
  const topN = +(opt('trace-top', '3') ?? 3);
  if (!flag('no-trace') && (traceNames.length || topN > 0)) {
    const ranked = rows(run)
      .filter((x) => x.median != null && !x.name.startsWith('scroll: frame'))
      .sort((a, b) => b.median! - a.median!);
    const picks = traceNames.length ? traceNames : ranked.slice(0, topN).map((x) => x.name);
    if (!traceNames.length && run.idle.some((x) => x.label.startsWith('big transcript'))) picks.push(IDLE_TRACE);
    const groupOf = (name: string): Group | undefined => {
      if (name === IDLE_TRACE) return 'resume';
      const rep = run.reps_.find((x) => x.name === name);
      if (!rep) return undefined;
      if (/resume|big/.test(name)) return 'resume';
      if (/^close/.test(name)) return 'close';
      if (/^focus switch/.test(name)) return 'rail';
      if (/^menu/.test(name)) return 'menus';
      if (/settings|accounts|chip|slash|picker/.test(name)) return 'dialogs';
      return 'editing';
    };
    if (picks.length) {
      log('\nbuilding unminified profiling build into scripts/perf/.build ...');
      const outDir = join(REPO, 'scripts', 'perf', '.build');
      execFileSync('npx', ['electron-vite', 'build', '-c', 'scripts/perf/electron.vite.profile.config.ts', '--outDir', 'scripts/perf/.build', '--logLevel', 'warn'], { cwd: REPO, stdio: 'inherit', shell: true });
      writeFileSync(join(outDir, 'package.json'), JSON.stringify({ name: 'quill', version: '0.0.0-perf', type: 'module', main: 'main/index.js' }));
      appPath = outDir;
      for (const name of picks) {
        const g = groupOf(name);
        if (!g) continue;
        log(`\n== trace: ${name} (group ${g}, 1 rep, unminified build)`);
        await GROUPS[g]({ reps: 1, traceName: name, traced: new Set(), traceDir: OUT });
      }
      appPath = APP;
    }
  }

  const jsonFile = join(OUT, `${NAME}.json`);
  const mdFile = join(OUT, `${NAME}.md`);
  writeFileSync(jsonFile, JSON.stringify(run, null, 1));
  let md = markdown(run);
  if (cmpFile) {
    const cmp = compare(readJson(resolve(cmpFile)), run);
    md += `\n## Compared with ${cmpFile}\n\n${cmp}`;
    console.log('\n' + cmp);
  }
  writeFileSync(mdFile, md);
  console.log('\n' + md);
  log(`wrote ${mdFile}\nwrote ${jsonFile}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
