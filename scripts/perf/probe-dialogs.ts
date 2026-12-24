// Dev aid: the slash-command dialogs in a demo copy. Usage: npx tsx scripts/perf/probe-dialogs.ts <outDir>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';
void (async () => {
  const out = process.argv[2];
  mkdirSync(out, { recursive: true });
  const app = await launch();
  const page = app.page;
  const ev = async (e: string) => (await page.send('Runtime.evaluate', { expression: e, returnByValue: true })).result?.value;
  const shot = async (n: string) => writeFileSync(join(out, `${n}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const key = async (k: string, code: string, vk: number, m = 0) => {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: m });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: m });
  };
  try {
    await sleep(4500);
    for (const cmd of ['/stats', '/mcp', '/model', '/permissions', '/hooks', '/memory', '/agents', '/resume', '/config', '/status']) {
      await ev(`(() => { const t = document.querySelector('.pane textarea, textarea'); t && t.focus(); })()`);
      await page.send('Input.insertText', { text: cmd });
      await sleep(300);
      await key('Enter', 'Enter', 13);
      await sleep(1500);
      await shot(`cmd-${cmd.slice(1)}`);
      await key('Escape', 'Escape', 27);
      await sleep(400);
      await key('Escape', 'Escape', 27);
      await sleep(300);
      await ev(`(() => { const t = document.querySelector('.pane textarea, textarea'); if (t) { t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
    }
  } finally {
    await app.stop();
  }
  process.exit(0);
})();
