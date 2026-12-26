// Dev aid: opens the sidebar's usage card in a demo copy of the app (off-screen, throwaway profile) and shoots
// it. Usage: npx tsx scripts/perf/probe-limits.ts <outDir>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error('usage: probe-limits.ts <outDir>');
  mkdirSync(out, { recursive: true });
  const app = await launch();
  const page = app.page;
  const ev = async (expr: string) => (await page.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  try {
    await sleep(4500);
    const r = (await ev(`(() => { const b = document.querySelector('.sb-u'); if (!b) return null; const x = b.getBoundingClientRect(); return [x.x + x.width / 2, x.y + x.height / 2]; })()`)) as [number, number] | null;
    console.log('scale:', r);
    if (r) {
      for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 });
      await sleep(900);
      console.log('card:', await ev(`!!document.querySelector('.sb-pop.uc')`));
      const shot = await page.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(out, 'card.png'), Buffer.from(shot.data, 'base64'));
    }
  } finally {
    await app.stop();
  }
}
void main().then(
  () => process.exit(0),
  (e) => (console.error(e), process.exit(1)),
);
