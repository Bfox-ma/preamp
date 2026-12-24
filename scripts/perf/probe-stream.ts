// Streaming load (docs/perf-audit-2026-12.md): demo mode never streams, so this feeds fake SDK stream events
// (text deltas, every 30 ms, like a fast reply) into demo sessions and measures what a real turn costs: main's
// event-loop delay and CPU, wire pushes per second and their size, the renderer's long frames, and keystroke latency
// in the prompt while it streams. No Claude is started and no tokens are spent: the events go straight into
// Session.handle. Needs the unminified build (function names): it reaches main's lanes through a breakpoint.
//
//   npx tsx scripts/perf/probe-stream.ts [--app scripts/perf/.build] [--secs 10]
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launch, REPO } from './launch';
import { sleep, type Cdp } from './cdp';
import { PAGE_HELPER } from './page';

const argv = process.argv.slice(2);
const opt = (n: string, d?: string) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : d;
};
const APP = resolve(opt('app', join(REPO, 'scripts', 'perf', '.build'))!);
const SECS = +(opt('secs', '10') ?? 10);
const PROMPT = `document.querySelector('section.pane.active textarea')`;

/** Reach main's module-scope lanes and push: pause once inside lanesWire (it runs on every flush). */
async function grabLanes(main: Cdp) {
  const src = readFileSync(join(APP, 'main', 'index.js'), 'utf8').split('\n');
  const line = src.findIndex((l) => l.startsWith('function lanesWire()'));
  if (line < 0) throw new Error('lanesWire not found: use the unminified build (scripts/perf/.build)');
  await main.send('Debugger.enable');
  const paused = new Promise<string>((res) => {
    const off = main.on('Debugger.paused', (p: any) => (off(), res(p.callFrames[0].callFrameId)));
  });
  const { breakpointId } = (await main.send('Debugger.setBreakpointByUrl', { urlRegex: 'main[\\\\/]index\\.js$', lineNumber: line + 1 })) as any;
  // Any flush will do: a focus change pushes at once.
  void main.eval(`(() => { const w = __perfElectron.BrowserWindow.getAllWindows()[0]; w.webContents.send('__noop'); return 1; })()`).catch(() => {});
  const frame = await Promise.race([paused, sleep(15000).then(() => '')]);
  if (!frame) throw new Error('no flush within 15 s');
  await main.send('Debugger.evaluateOnCallFrame', { callFrameId: frame, expression: 'globalThis.__q = { lanes, push }; 1' });
  await main.send('Debugger.removeBreakpoint', { breakpointId });
  await main.send('Debugger.resume');
  await main.send('Debugger.disable');
}

const STREAM = String.raw`((ids, everyMs) => {
  const words = 'the quick change keeps the rail fast while sessions stream long replies with code and lists '.split(' ');
  const lanes = globalThis.__q.lanes.filter((l) => ids.includes(l.id));
  let n = 0;
  const begin = (s) => {
    s.handle({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: {} } });
    s.handle({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } });
  };
  for (const l of lanes) { l.__txt = ''; begin(l.session); }
  globalThis.__streamTimer = setInterval(() => {
    n++;
    for (const l of lanes) {
      const t = ' ' + words[(n + l.id.length) % words.length] + ' ' + words[(n * 7) % words.length] + (n % 40 === 0 ? '\n\n' : '');
      l.__txt += t;
      l.session.handle({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } } });
      // Every ~3 s the block ends (a full assistant message) and a new one starts, as tool calls would.
      if (n % 100 === 0) {
        l.session.handle({ type: 'assistant', parent_tool_use_id: null, uuid: 'perf-' + n, message: { id: 'perf-msg-' + n, content: [{ type: 'text', text: l.__txt }], usage: { input_tokens: 1000, output_tokens: n } } });
        l.__txt = '';
        begin(l.session);
      }
    }
  }, everyMs);
  return lanes.length;
})`;

async function typing(page: Cdp, n = 15): Promise<number[]> {
  const p = await page.eval<{ x: number; y: number } | null>(`(() => { const e = ${PROMPT}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
  if (!p) return [];
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(200);
  const out: number[] = [];
  const base = await page.eval<number>(`${PROMPT}.value.length`);
  for (let k = 1; k <= n; k++) {
    const id = await page.eval<number>(`__perf.arm(${JSON.stringify({ start: ['keydown'], pred: `${PROMPT}?.value.length >= ${base + k}`, timeout: 5000 })})`);
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88, text: 'x', unmodifiedText: 'x' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88 });
    const r = await page.eval<any>(`__perf.result(${id})`, { timeoutMs: 15000 });
    if (r.ok) out.push(r.ms);
    await sleep(70);
  }
  for (let k = 0; k < n; k++) {
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  }
  return out;
}

const stat = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? `median ${s[s.length >> 1].toFixed(1)} p90 ${s[Math.floor(s.length * 0.9)].toFixed(1)} max ${s[s.length - 1].toFixed(1)}` : 'n/a';
};

async function window_(app: Awaited<ReturnType<typeof launch>>, label: string) {
  const { page, main } = app;
  await main.eval('__perfMain.resetSends(); __perfMain.sizing(true); __perfMain.eldReset(); true');
  const m0 = await main.eval<any[]>('__perfMain.metrics()');
  const idleP = page.eval<any>(`__perf.idle(${SECS * 1000})`, { timeoutMs: SECS * 1000 + 20000 });
  await sleep(1000);
  const keys = await typing(page);
  const idle = await idleP;
  const m1 = await main.eval<any[]>('__perfMain.metrics()');
  const sends = await main.eval<any>('__perfMain.sends()');
  const eld = await main.eval<any>('__perfMain.eld()');
  await main.eval('__perfMain.sizing(false); true');
  const secs = idle.ms / 1000;
  const cpu: string[] = [];
  for (const a of m1) {
    const b = m0.find((x) => x.pid === a.pid);
    if (b) cpu.push(`${a.type === 'Browser' ? 'main' : a.type === 'Tab' ? 'renderer' : a.type.toLowerCase()} ${(((a.cum - b.cum) / secs) * 100).toFixed(0)}%`);
  }
  const pushes = Object.entries(sends).map(([k, v]: [string, any]) => `${k} ${(v.n / secs).toFixed(1)}/s ${(v.bytes / secs / 1024).toFixed(1)} KB/s`).join(', ');
  console.log(`\n== ${label}`);
  console.log(`  cpu: ${cpu.join(', ')}`);
  console.log(`  pushes: ${pushes || 'none'}`);
  console.log(`  main loop: max ${eld.maxMs.toFixed(0)} ms, p99 ${eld.p99Ms.toFixed(0)} ms, mean ${eld.meanMs.toFixed(1)} ms`);
  console.log(`  renderer: long frames ${idle.loafs} (${idle.loafMs.toFixed(0)} ms), long tasks ${idle.longTasks} (${idle.longTaskMs.toFixed(0)} ms), DOM mutation batches ${(idle.mutationBatches / secs).toFixed(1)}/s`);
  console.log(`  keystroke in prompt while streaming: ${stat(keys)}`);
}

async function main() {
  const app = await launch({ appPath: APP });
  try {
    await app.page.eval(PAGE_HELPER);
    await sleep(2500);
    await grabLanes(app.main);
    const ids = await app.main.eval<{ id: string; name: string; on: boolean }[]>(`globalThis.__q.lanes.map((l) => ({ id: l.id, busy: l.session.state.busy }))`);
    const focused = await app.page.eval<string>(`document.querySelector('.rl-row.on')?.dataset.lane`);
    const others = ids.map((x) => x.id).filter((id) => id !== focused);
    await window_(app, 'baseline: no streaming');
    const start = async (list: string[]) => app.main.eval<number>(`${STREAM}(${JSON.stringify(list)}, 30)`);
    const stop = () => app.main.eval(`clearInterval(globalThis.__streamTimer); 1`);
    console.log(`\nstreaming in ${await start([focused])} session (focused)`);
    await window_(app, 'focused session streaming');
    await stop();
    console.log(`\nstreaming in ${await start(others.slice(0, 4))} background sessions`);
    await window_(app, '4 background sessions streaming');
    await stop();
    console.log(`\nstreaming in ${await start([focused, ...others.slice(0, 4)])} sessions`);
    await window_(app, 'focused + 4 background streaming');
    await stop();
  } finally {
    await app.stop();
  }
}
void main().then(
  () => process.exit(0),
  (e) => (console.error(e), process.exit(1)),
);
