// Dev aid: opens each right-click menu in a demo copy of the app (off-screen, throwaway profile) and saves a screenshot
// of it: a session row, a project's gutter, the session rail's foot, Details. Usage: npx tsx scripts/perf/probe-menus.ts <outDir>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error('usage: probe-menus.ts <outDir>');
  mkdirSync(out, { recursive: true });
  const app = await launch();
  const page = app.page;
  const ev = async (expr: string) => (await page.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  const shot = async (name: string) => {
    const r = await page.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `${name}.png`), Buffer.from(r.data, 'base64'));
  };
  const mouse = (type: string, x: number, y: number, button = 'none') => page.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: button === 'none' ? 0 : 1 });
  const rightClick = async (sel: string, dx = 0.5, dy = 0.5) => {
    const r = (await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return [b.x + b.width * ${dx}, b.y + b.height * ${dy}]; })()`)) as [number, number] | null;
    if (!r) return console.log('missing', sel);
    await mouse('mouseMoved', r[0], r[1]);
    await mouse('mousePressed', r[0], r[1], 'right');
    await mouse('mouseReleased', r[0], r[1], 'right');
    await sleep(500);
  };
  const escape = async () => {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(300);
  };
  try {
    await sleep(4500);
    await rightClick('.lane.rl-row');
    await shot('1-session');
    await escape();
    await rightClick('.rl-unit .rl-ugut');
    await shot('2-project');
    await escape();
    await rightClick('.rail-foot', 0.5, 0.2);
    await shot('3-rail');
    await escape();
    await rightClick('.df-foot', 0.6, 0.5);
    await shot('4-details');
    console.log('menus seen:', await ev(`document.querySelectorAll('.rk-menu, .smenu-panel').length`));
  } finally {
    await app.stop();
  }
}
void main().then(
  () => process.exit(0),
  (e) => (console.error(e), process.exit(1)),
);
