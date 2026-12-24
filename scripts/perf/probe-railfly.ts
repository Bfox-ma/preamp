// Dev aid: a folded project's hover flyout in the rail, in a demo copy of the app (off-screen, throwaway profile).
// Usage: npx tsx scripts/perf/probe-railfly.ts <outDir>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error('usage: probe-railfly.ts <outDir>');
  mkdirSync(out, { recursive: true });
  const app = await launch();
  const page = app.page;
  const ev = async (expr: string) => (await page.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  try {
    await sleep(4500);
    // Fold every project, then hover the first one with more than one session.
    await ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'fold all'); b && b.click(); })()`);
    await sleep(500);
    const r = (await ev(`(() => { const u = document.querySelector('.rl-unit.folded:not(.quick)'); if (!u) return null; const b = u.getBoundingClientRect(); return [b.x + 60, b.y + b.height / 2]; })()`)) as [number, number] | null;
    console.log('folded unit:', r);
    if (r) {
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r[0], y: r[1] });
      await sleep(700);
      console.log('flyout rows:', await ev(`document.querySelectorAll('.rl-fly-row').length`));
      writeFileSync(join(out, 'fly.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
  } finally {
    await app.stop();
  }
}
void main().then(
  () => process.exit(0),
  (e) => (console.error(e), process.exit(1)),
);
