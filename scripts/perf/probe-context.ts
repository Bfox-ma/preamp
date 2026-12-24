// Dev aid: the Context display and the expensive-step lines in a demo copy of the app (off-screen, throwaway
// profile). Opens "Reach phase 2 copy", shoots the chat, then opens the context panel from Details' CONTEXT readout.
// Usage: npx tsx scripts/perf/probe-context.ts <outDir>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error('usage: probe-context.ts <outDir>');
  mkdirSync(out, { recursive: true });
  const app = await launch();
  const page = app.page;
  const ev = async (expr: string) => (await page.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  const shot = async (name: string) => {
    const r = await page.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `${name}.png`), Buffer.from(r.data, 'base64'));
  };
  try {
    await sleep(4500);
    console.log('opened:', await ev(`(() => { const row = [...document.querySelectorAll('.lane.rl-row, .strip-item')].find((e) => e.textContent.includes('Reach phase 2')); if (!row) return false; row.click(); return true; })()`));
    await sleep(1500);
    console.log('lines:', await ev(`(() => { const l = document.querySelectorAll('.ctx-line'); l[0]?.scrollIntoView({ block: 'center' }); return l.length; })()`));
    await sleep(600);
    await shot('chat');
    console.log('diff sign padding:', await ev(`(() => { const s = document.querySelector('.cdl .sg'); return s ? getComputedStyle(s).padding + ' ' + getComputedStyle(s).backgroundColor : 'none'; })()`));
    console.log('panel:', await ev(`(() => { const b = document.querySelector('.sd-read') || document.querySelector('.df-meter'); if (!b) return 'no readout'; b.click(); return 'clicked'; })()`));
    await sleep(1200);
    console.log('panel open:', await ev(`!!document.querySelector('.cx-panel')`));
    await shot('panel');
    await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await sleep(400);
    // The prompt's context cell shows only when a session has context; fire the opener from where it sits (bottom right).
    await ev(`window.dispatchEvent(new CustomEvent('quill:open-context', { detail: { laneId: 'l1', rect: new DOMRect(1180, 930, 90, 22) } }))`);
    await sleep(1200);
    console.log('panel from prompt position:', await ev(`(() => { const p = document.querySelector('.cx-panel'); if (!p) return false; const r = p.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)].join(','); })()`));
    await shot('panel-prompt');
    await ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await sleep(400);
    // Collapse Details (Ctrl Shift I) and click the rail's display.
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'I', code: 'KeyI', windowsVirtualKeyCode: 73, modifiers: 2 | 8 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'I', code: 'KeyI', windowsVirtualKeyCode: 73, modifiers: 2 | 8 });
    await sleep(900);
    console.log('rail:', await ev(`(() => { const b = document.querySelector('.dr-disp') || [...document.querySelectorAll('.ds-tile')].find((t) => (t.getAttribute('aria-label') || '').startsWith('Context')); if (!b) return 'none'; b.click(); return b.className; })()`));
    await sleep(1200);
    console.log('panel open (rail):', await ev(`!!document.querySelector('.cx-panel')`));
    await shot('panel-rail');
  } finally {
    await app.stop();
  }
}
void main().then(
  () => process.exit(0),
  (e) => (console.error(e), process.exit(1)),
);
