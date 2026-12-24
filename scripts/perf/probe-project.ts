// Dev aid: the project page's tabs in a demo copy. Usage: npx tsx scripts/perf/probe-project.ts <outDir>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';
void (async () => {
  const out = process.argv[2];
  mkdirSync(out, { recursive: true });
  const app = await launch();
  const ev = async (expr: string) => (await app.page.send('Runtime.evaluate', { expression: expr, returnByValue: true })).result?.value;
  const shot = async (n: string) => writeFileSync(join(out, `${n}.png`), Buffer.from((await app.page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  try {
    await sleep(4500);
    await ev(`(() => { const u = document.querySelector('.rl-uname'); const root = u ? (u.getAttribute('title') || '').split('\\n')[0] : ''; window.dispatchEvent(new CustomEvent('quill:project-open', { detail: root })); })()`);
    await sleep(2500);
    await shot('overview');
    for (const t of ['To do', 'Board', 'Sessions', 'History', 'Index']) {
      await ev(`[...document.querySelectorAll('.pj-tab')].find((b) => b.textContent.startsWith(${JSON.stringify(t)}))?.click()`);
      await sleep(1000);
      await shot(t.toLowerCase().replace(' ', ''));
    }
  } finally {
    await app.stop();
  }
  process.exit(0);
})();
