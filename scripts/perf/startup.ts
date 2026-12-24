// Startup timing: launches the built app in demo mode N times (throwaway profile, off-screen) and reports, from the
// moment main's first line runs: app 'ready', window created, renderer DOM ready, first 'lanes' push, first paint,
// and the rail interactive (first [data-lane] row in the DOM). Also main RSS and renderer heap once settled.
//
//   npx tsx scripts/perf/startup.ts [--app <dir>] [--runs 5]
import { resolve } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';
import { writeFileSync } from 'node:fs';
import { summarizeCpuProfile, top } from './trace';

const argv = process.argv.slice(2);
const opt = (n: string, d?: string) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : d;
};
const APP = opt('app') ? resolve(opt('app')!) : '.';
const RUNS = +(opt('runs', '5') ?? 5);
/** --profile <file.cpuprofile>: one run with main's CPU profiler on from its first line; prints the top functions. */
const PROFILE = opt('profile');

/** Hooks installed before the app's first line. Times are Date.now() epochs; t0 is when the app's code starts. */
const HOOKS = String.raw`(() => {
  const { app } = require('electron');
  const T = (globalThis.__startup = { t0: Date.now() });
  app.once('ready', () => (T.ready = Date.now()));
  app.on('browser-window-created', (_e, w) => {
    T.window ??= Date.now();
    const wc = w.webContents;
    wc.once('dom-ready', () => {
      T.domReady = Date.now();
      wc.executeJavaScript("(() => { const f = () => { if (document.querySelector('[data-lane]')) window.__railAt = performance.timeOrigin + performance.now(); else requestAnimationFrame(f); }; f(); })()").catch(() => {});
    });
    wc.once('did-finish-load', () => (T.load = Date.now()));
    w.once('ready-to-show', () => (T.readyToShow = Date.now()));
    const send = wc.send.bind(wc);
    wc.send = (ch, ...a) => {
      if (ch === 'lanes' && !T.lanes) T.lanes = Date.now();
      if (ch === 'entries' && !T.entries) T.entries = Date.now();
      return send(ch, ...a);
    };
  });
  return true;
})()`;

type Row = Record<string, number>;
async function once(): Promise<Row> {
  const app = await launch({ appPath: APP, preRun: HOOKS, profileMain: !!PROFILE });
  try {
    await sleep(6000);
    if (PROFILE) {
      const { profile } = (await app.main.send('Profiler.stop')) as any;
      writeFileSync(PROFILE, JSON.stringify(profile));
      const t0 = (await app.main.eval<number>('globalThis.__startup.t0'));
      const win = (await app.main.eval<number>('globalThis.__startup.window')) - t0;
      const s = summarizeCpuProfile(profile);
      console.log(`main profile: ${s.totalMs.toFixed(0)} ms sampled; window at ${win} ms`);
      for (const r of top(s.rows, 'selfMs', 25)) console.log(`  self ${r.selfMs.toFixed(0).padStart(5)}  total ${r.totalMs.toFixed(0).padStart(5)}  ${r.fn}`);
      for (const r of top(s.rows, 'totalMs', 40)) console.log(`  TOTAL ${r.totalMs.toFixed(0).padStart(5)}  ${r.fn}`);
    }
    const T = await app.main.eval<Record<string, number>>('globalThis.__startup');
    const p = await app.page.eval<any>(`(() => { const n = performance.getEntriesByType('navigation')[0]; const o = performance.timeOrigin; const scripts = performance.getEntriesByType('resource').filter((r) => /\.js$/.test(r.name)); const js = scripts.reduce((a, r) => Math.max(a, r.responseEnd), 0); return ({ nav: o, navResponse: o + n.responseEnd, jsFetched: o + js, domInteractive: o + n.domInteractive, dcl: o + n.domContentLoadedEventEnd, rail: window.__railAt, fcp: (performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0) + performance.timeOrigin, heap: performance.memory?.usedJSHeapSize }); })()`);
    const m = await app.main.eval<any[]>('__perfMain.metrics()');
    const rel = (x?: number) => (x ? x - T.t0 : NaN);
    return {
      ready: rel(T.ready),
      window: rel(T.window),
      domReady: rel(T.domReady),
      navStart: rel(p.nav),
      htmlLoaded: rel(p.navResponse),
      jsFetched: rel(p.jsFetched),
      domInteractive: rel(p.domInteractive),
      dclEnd: rel(p.dcl),
      firstPaint: rel(p.fcp),
      lanesPush: rel(T.lanes),
      railInteractive: rel(p.rail),
      load: rel(T.load),
      navToRail: p.rail && p.nav ? p.rail - p.nav : NaN,
      navToDcl: p.dcl - p.nav,
      mainRssMB: (m.find((x) => x.type === 'Browser')?.mem ?? 0) / 1024,
      rendererWsMB: (m.find((x) => x.type === 'Tab')?.mem ?? 0) / 1024,
      totalWsMB: m.reduce((s, x) => s + x.mem, 0) / 1024,
      heapMB: (p.heap ?? 0) / 1048576,
    };
  } finally {
    await app.stop();
  }
}

async function main() {
  const rows: Row[] = [];
  for (let i = 0; i < (PROFILE ? 1 : RUNS); i++) {
    const r = await once();
    rows.push(r);
    console.log(Object.entries(r).map(([k, v]) => `${k} ${Math.round(v)}`).join('  '));
  }
  const med = (k: string) => {
    const s = rows.map((r) => r[k]).filter((x) => !isNaN(x)).sort((a, b) => a - b);
    return s[s.length >> 1];
  };
  console.log('\nmedian:');
  for (const k of Object.keys(rows[0])) console.log(`  ${k.padEnd(16)} ${Math.round(med(k))}`);
}
void main().then(
  () => process.exit(0),
  (e) => (console.error(e), process.exit(1)),
);
