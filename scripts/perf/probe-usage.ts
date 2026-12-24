// Dev aid: the Usage screen in a demo copy. Usage: npx tsx scripts/perf/probe-usage.ts <file.png>
import { writeFileSync } from 'node:fs';
import { launch } from './launch';
import { sleep } from './cdp';
void (async () => {
  const app = await launch();
  try {
    await sleep(4000);
    await app.page.send('Runtime.evaluate', { expression: `window.dispatchEvent(new Event('quill:usage-toggle'))` });
    await sleep(6000);
    writeFileSync(process.argv[2], Buffer.from((await app.page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  } finally {
    await app.stop();
  }
  process.exit(0);
})();
