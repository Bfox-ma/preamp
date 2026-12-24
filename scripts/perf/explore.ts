// Dev aid: launch the demo, run steps, stop. Not used by perf.ts.
//   npx tsx scripts/perf/explore.ts "<page expr>" "main:<main expr>" "type:<text>" "key:Enter" "sleep:500"
import { launch } from './launch';
import { sleep } from './cdp';
const app = await launch({ log: console.log, env: process.env.PERF_CFG ? { CLAUDE_CONFIG_DIR: process.env.PERF_CFG } : {} });
const codes: Record<string, [string, number]> = { a: ['a', 65], Enter: ['Enter', 13], Escape: ['Escape', 27], ArrowDown: ['ArrowDown', 40], Space: [' ', 32] };
try {
  for (const a of process.argv.slice(2)) {
    if (a.startsWith('type:')) { for (const ch of a.slice(5)) { await app.page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch }); await app.page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch }); } continue; }
    if (a.startsWith('key:')) { const ctrl = a.startsWith('key:ctrl+'); const nm = ctrl ? a.slice(9) : a.slice(4); const [key, code] = codes[nm] ?? [nm, 0]; await app.page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, windowsVirtualKeyCode: code, code: key, modifiers: ctrl ? 2 : 0 }); await app.page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: code, code: key }); continue; }
    if (a.startsWith('sleep:')) { await sleep(+a.slice(6)); continue; }
    const t = Date.now();
    const r = a.startsWith('main:') ? await app.main.eval(a.slice(5), { commandLineAPI: true }) : await app.page.eval(a, { timeoutMs: 180000 });
    console.log(`[${Date.now() - t}ms]`, typeof r === 'string' ? r : JSON.stringify(r, null, 1));
  }
} catch (e) { console.error(String(e)); }
await app.stop();
