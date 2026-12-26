// Dev aid: Settings > Accounts scrolled to the bottom in a demo copy. Usage: npx tsx scripts/perf/probe-settings.ts <file.png>
import { writeFileSync } from 'node:fs';
import { launch } from './launch';
import { sleep } from './cdp';
void (async () => {
  const app = await launch();
  try {
    await sleep(4500);
    await app.page.send('Runtime.evaluate', { expression: `window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }))` });
    await sleep(1200);
    await app.page.send('Runtime.evaluate', { expression: `(() => { const b = document.querySelector('.set-page-body'); if (b) b.scrollTop = 99999; })()` });
    await sleep(500);
    writeFileSync(process.argv[2], Buffer.from((await app.page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  } finally {
    await app.stop();
  }
  process.exit(0);
})();
