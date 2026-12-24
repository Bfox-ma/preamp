// Dev aid: the Servers screen in a demo copy of the app (off-screen, throwaway profile).
// Usage: npx tsx scripts/perf/probe-servers.ts <outDir>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error('usage: probe-servers.ts <outDir>');
  mkdirSync(out, { recursive: true });
  const app = await launch();
  const page = app.page;
  const ev = async (expr: string) => (await page.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  try {
    await sleep(4500);
    console.log('key:', await ev(`(() => { const b = [...document.querySelectorAll('.pk-k')].find((x) => x.textContent.includes('Servers')); if (!b) return 'none'; b.click(); return 'clicked'; })()`));
    await sleep(1500);
    console.log('racks:', await ev(`document.querySelectorAll('.srv-rack').length`), 'rows:', await ev(`document.querySelectorAll('.srv-row').length`));
    writeFileSync(join(out, 'servers.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  } finally {
    await app.stop();
  }
}
void main().then(
  () => process.exit(0),
  (e) => (console.error(e), process.exit(1)),
);
