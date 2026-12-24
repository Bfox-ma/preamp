// Dev aid: the compact rails in a demo copy of the app (off-screen, throwaway profile). Turns compact on for both
// rails, moves the pointer to each window edge, right-clicks the rail that slid out, and saves a screenshot at
// each step plus what the menu element is. Usage: npx tsx scripts/perf/probe-compact.ts <outDir>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error('usage: probe-compact.ts <outDir>');
  mkdirSync(out, { recursive: true });
  const app = await launch();
  const page = app.page;
  const ev = async (expr: string) => (await page.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  const shot = async (name: string) => {
    const r = await page.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `${name}.png`), Buffer.from(r.data, 'base64'));
  };
  const mouse = (type: string, x: number, y: number, button = 'none') => page.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: button === 'none' ? 0 : 1 });
  try {
    await sleep(4000);
    await ev(`localStorage.setItem('quill.railAutoHide','1'); localStorage.setItem('quill.detailsAutoHide','1'); location.reload(); 1`);
    await sleep(4000);
    const size = await ev(`[innerWidth, innerHeight]`);
    const [w, h] = size as [number, number];
    console.log('size', w, h, 'body', await ev(`document.querySelector('.body')?.className`));
    await shot('1-compact');
    await mouse('mouseMoved', 2, h / 2);
    await sleep(500);
    console.log('after left edge:', await ev(`document.querySelector('.body')?.className`));
    await shot('2-left-peek');
    await mouse('mouseMoved', 120, h / 2);
    await sleep(300);
    console.log('on rail at 120:', await ev(`(document.elementFromPoint(120, ${h / 2})||{}).className`), await ev(`document.querySelector('.body')?.className`));
    await mouse('mousePressed', 120, h - 120, 'right');
    await mouse('mouseReleased', 120, h - 120, 'right');
    await sleep(500);
    console.log('target at click:', await ev(`(document.elementFromPoint(120, ${h - 120})||{}).className`));
    console.log('menu:', await ev(`(() => { const m = document.querySelector('.rf-menu'); if (!m) return 'none'; const r = m.getBoundingClientRect(); return [r.x, r.y, r.width, r.height, getComputedStyle(m).visibility].join(' '); })()`));
    await shot('3-left-menu');
    await mouse('mouseMoved', w / 2, h / 2);
    await sleep(600);
    await mouse('mouseMoved', w - 2, h / 2);
    await sleep(500);
    console.log('after right edge:', await ev(`document.querySelector('.body')?.className`));
    await mouse('mouseMoved', w - 120, h / 2);
    await sleep(300);
    await mouse('mousePressed', w - 120, h / 2, 'right');
    await mouse('mouseReleased', w - 120, h / 2, 'right');
    await sleep(500);
    console.log('right menu:', await ev(`(() => { const m = document.querySelector('.rf-menu'); return m ? m.textContent : 'none'; })()`));
    await shot('4-right-menu');
  } finally {
    await app.stop();
  }
}
void main().then(
  () => process.exit(0),
  (e) => (console.error(e), process.exit(1)),
);
