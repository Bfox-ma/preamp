// Dev aid: the Terminal tab in a demo copy of the app (off-screen, throwaway profile): opens it on the focused
// session, types a command, checks the shell answered, and shoots it. Usage: npx tsx scripts/perf/probe-terminal.ts <outDir>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error('usage: probe-terminal.ts <outDir>');
  mkdirSync(out, { recursive: true });
  const app = await launch();
  const page = app.page;
  const ev = async (expr: string) => (await page.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  try {
    await sleep(4500);
    console.log('tab:', await ev(`(() => { const t = document.querySelector('[data-tab="terminal"]'); if (!t) return 'none'; t.click(); return 'clicked'; })()`));
    await sleep(3500);
    console.log('xterm:', await ev(`!!document.querySelector('.term-host .xterm')`));
    await ev(`document.querySelector('.term-host textarea')?.focus()`);
    await page.send('Input.insertText', { text: 'echo quill-term-$((6*7))' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await sleep(2500);
    console.log('text:', await ev(`(document.querySelector('.term-host .xterm-rows')?.textContent ?? '').slice(0, 300)`));
    console.log('answered:', await ev(`/quill-term-42/.test(document.querySelector('.term-host .xterm-rows')?.textContent ?? '')`));
    writeFileSync(join(out, 'terminal.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  } finally {
    await app.stop();
  }
}
void main().then(
  () => process.exit(0),
  (e) => (console.error(e), process.exit(1)),
);
