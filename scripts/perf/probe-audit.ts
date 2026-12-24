// Audit probe (docs/perf-audit-2026-12.md): what scripts/perf.ts does not cover. One demo launch (throwaway profile,
// off-screen): Ctrl+1-9 session switches, Alt+1/2/3 tab switches (Chat / Changes / Terminal), then memory and DOM
// counters before and after 40 switches (leaks: xterm instances, listeners, detached nodes).
//
//   npx tsx scripts/perf/probe-audit.ts [--app <dir>] [--rounds 3]
import { resolve } from 'node:path';
import { launch } from './launch';
import { sleep, type Cdp } from './cdp';
import { PAGE_HELPER } from './page';

const argv = process.argv.slice(2);
const opt = (n: string, d?: string) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : d;
};
const APP = opt('app') ? resolve(opt('app')!) : '.';
const ROUNDS = +(opt('rounds', '3') ?? 3);
/** --leak <tab>: stay in one session and go Chat -> <tab> -> Chat 10 times per round (changes | terminal | session). */
const LEAK = opt('leak');
const PANE_LABEL = `document.querySelector('section.pane.active')?.getAttribute('aria-label')`;
const TAB = `document.querySelector('section.pane.active [data-tab][aria-selected="true"]')?.dataset.tab`;

async function key(page: Cdp, key: string, code: string, vk: number, modifiers: number) {
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
}
const results = new Map<string, number[]>();
async function measure(page: Cdp, name: string, pred: string, snap: string | undefined, act: () => Promise<void>) {
  const id = await page.eval<number>(`__perf.arm(${JSON.stringify({ start: ['keydown'], pred, snap, timeout: 5000 })})`);
  await act();
  const r = await page.eval<any>(`__perf.result(${id})`, { timeoutMs: 20_000 });
  if (r.preSatisfied || !r.ok) return void console.log(`  ${name}: ${r.ok ? 'pre-satisfied' : r.error}`);
  (results.get(name) ?? results.set(name, []).get(name)!).push(r.ms);
}
async function mem(page: Cdp, label: string, mainEval: Cdp) {
  await page.send('HeapProfiler.collectGarbage');
  await sleep(300);
  const h = ((await page.send('Runtime.getHeapUsage')) as any).usedSize as number;
  const d = (await page.send('Memory.getDOMCounters')) as any;
  const xt = await page.eval<number>(`document.querySelectorAll('.xterm').length`);
  const m = await mainEval.eval<any[]>('__perfMain.metrics()');
  const mb = (x: number) => (x / 1048576).toFixed(1);
  console.log(`  [${label}] renderer heap ${mb(h)} MB, DOM nodes ${d.nodes}, listeners ${d.jsEventListeners}, xterm in DOM ${xt}; working sets: ${m.map((x) => `${x.type} ${(x.mem / 1024).toFixed(0)}MB`).join(', ')}`);
}

async function main() {
  const app = await launch({ appPath: APP });
  const { page, main: mainCdp } = app;
  try {
    await page.eval(PAGE_HELPER);
    await sleep(2500);
    const n = await page.eval<number>(`document.querySelectorAll('.rl-row[data-lane]').length`);
    console.log(`sessions in rail: ${n}`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 420 });
    await mem(page, 'start', mainCdp);
    for (let r = 0; LEAK && r < ROUNDS; r++) {
      for (let j = 0; j < 10; j++) {
        if (LEAK === 'session') {
          await key(page, '2', 'Digit2', 50, 2);
          await sleep(300);
          await key(page, '1', 'Digit1', 49, 2);
        } else {
          await key(page, LEAK === 'terminal' ? '3' : '2', LEAK === 'terminal' ? 'Digit3' : 'Digit2', LEAK === 'terminal' ? 51 : 50, 1);
          await sleep(300);
          await key(page, '1', 'Digit1', 49, 1);
        }
        await sleep(300);
      }
      await mem(page, `${LEAK} x10 #${r + 1}`, mainCdp);
    }
    for (let r = 0; !LEAK && r < ROUNDS; r++) {
      for (let i = 1; i <= Math.min(9, n); i++) {
        await measure(page, 'Ctrl+N session switch', `${PANE_LABEL} !== init`, PANE_LABEL, () => key(page, String(i), `Digit${i}`, 48 + i, 2));
        await sleep(350);
        // Alt+2 (Changes) and Alt+3 (Terminal), back to Alt+1 (Chat).
        for (const [k, t] of [['2', 'changes'], ['3', 'terminal'], ['1', 'chat']] as const) {
          const before = await page.eval<string>(TAB);
          if (before === t) continue;
          await measure(page, `Alt+${k} tab -> ${t}`, `${TAB} === ${JSON.stringify(t)}`, undefined, () => key(page, k, `Digit${k}`, 48 + +k, 1));
          await sleep(350);
        }
      }
      await mem(page, `after round ${r + 1}`, mainCdp);
    }
    console.log('\nmedians (ms):');
    for (const [k, v] of results) {
      const s = [...v].sort((a, b) => a - b);
      console.log(`  ${k.padEnd(28)} median ${s[s.length >> 1].toFixed(1)}  p90 ${s[Math.floor(s.length * 0.9)].toFixed(1)}  max ${s[s.length - 1].toFixed(1)}  (n=${s.length})`);
    }
  } finally {
    await app.stop();
  }
}
void main().then(
  () => process.exit(0),
  (e) => (console.error(e), process.exit(1)),
);
