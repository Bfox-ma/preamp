// Dev aid: the GitHub account per project in a demo copy of the app (off-screen, throwaway profile): the rail's
// avatars, Details' GitHub row and the wrong-account card on "Reach phase 2 copy", then the project menu's picker.
// Usage: npx tsx scripts/perf/probe-github.ts <outDir>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error('usage: probe-github.ts <outDir>');
  mkdirSync(out, { recursive: true });
  const app = await launch();
  const page = app.page;
  const ev = async (expr: string) => (await page.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  const shot = async (name: string) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  try {
    await sleep(4500);
    await ev(`(() => { const row = [...document.querySelectorAll('.lane.rl-row, .strip-item')].find((e) => e.textContent.includes('Reach phase 2')); row && row.click(); })()`);
    await sleep(1500);
    console.log('rail avatars:', await ev(`document.querySelectorAll('.rl-ugh').length`), 'details row:', await ev(`!!document.querySelector('.gh-val')`), 'card:', await ev(`(() => { const d = [...document.querySelectorAll('.sg-pages button')].find((b) => b.title === 'GitHub'); d && d.click(); return !!d || [...document.querySelectorAll('.sg-card')].some((c) => c.textContent.includes('WRONG ACCOUNT')); })()`));
    console.log('units:', await ev(`[...document.querySelectorAll('.rl-unit')].map((u) => u.getAttribute('aria-label') + ':' + !!u.querySelector('.rl-ugh')).join(' | ')`));
    console.log('gh in page:', await ev(`(async () => { const w = await new Promise((res) => { const off = window.quill.onLanes ? window.quill.onLanes((x) => { off && off(); res(x); }) : res(null); setTimeout(() => res('no event'), 3000); }); return typeof w === 'string' ? w : JSON.stringify(w && w.github).slice(0, 300); })()`));
    await shot('window');
    const r = (await ev(`(() => { const u = [...document.querySelectorAll('.rl-unit')].find((e) => e.getAttribute('aria-label')?.toLowerCase().includes('reach')); if (!u) return null; const b = u.getBoundingClientRect(); u.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.x + 60, clientY: b.y + 30 })); return [b.x, b.y]; })()`)) as [number, number] | null;
    if (r) {
      await sleep(700);
      console.log('menu github rows:', await ev(`document.querySelectorAll('.gh-row').length`));
      await shot('menu');
    }
  } finally {
    await app.stop();
  }
}
void main().then(
  () => process.exit(0),
  (e) => (console.error(e), process.exit(1)),
);
