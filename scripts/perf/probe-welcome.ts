// Dev aid: walks the first-launch screens (Welcome.tsx) in a demo copy of the app (off-screen, throwaway profile) and
// saves a screenshot of each: the welcome sheet, every tour stop, All features, the Help menu.
// Usage: npx tsx scripts/perf/probe-welcome.ts <outDir> [appDir]
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error('usage: probe-welcome.ts <outDir> [appDir]');
  mkdirSync(out, { recursive: true });
  const app = await launch(process.argv[3] ? { appPath: resolve(process.argv[3]) } : {});
  const page = app.page;
  const ev = async (expr: string) => (await page.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  const shot = async (name: string) => {
    const r = await page.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `${name}.png`), Buffer.from(r.data, 'base64'));
  };
  const key = async (k: string, code = k, vk = 0) => {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
    await sleep(450);
  };
  const clickText = (sel: string, text: string) => ev(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.trim() === ${JSON.stringify(text)}); if (!b) return false; b.click(); return true; })()`);
  try {
    await sleep(9000);
    await ev(`window.dispatchEvent(new Event('quill:welcome'))`);
    await sleep(1200);
    await shot('welcome');
    console.log('tour', await clickText('.wl-key', 'Take the tour'));
    await sleep(700);
    for (let i = 1; i <= 8; i++) {
      await shot(`tour-${i}`);
      await key('ArrowRight', 'ArrowRight', 39);
    }
    await ev(`window.dispatchEvent(new Event('quill:features'))`);
    await sleep(800);
    await shot('features');
    await page.send('Input.insertText', { text: 'git' });
    await sleep(500);
    await shot('features-filter');
    await key('Escape', 'Escape', 27);
    await ev(`document.querySelector('.rl-menu').click()`);
    await sleep(300);
    console.log('help', await clickText('.mbar-title', 'Help'));
    await sleep(500);
    await shot('menu-help');
    console.log('left open:', await ev(`!!document.querySelector('.modal, .tour')`));
  } finally {
    await app.stop();
  }
}
main().catch((e) => (console.error(e), process.exit(1)));
