// Dev aid: one screenshot of the demo main view. Usage: npx tsx scripts/perf/probe-main.ts <file.png>
import { writeFileSync } from 'node:fs';
import { launch } from './launch';
import { sleep } from './cdp';
void (async () => {
  const app = await launch();
  try {
    await sleep(5000);
    writeFileSync(process.argv[2], Buffer.from((await app.page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  } finally {
    await app.stop();
  }
  process.exit(0);
})();
