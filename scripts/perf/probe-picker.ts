// Dev aid: the prompt's account picker open in a demo copy. Usage: npx tsx scripts/perf/probe-picker.ts <file.png>
import { writeFileSync } from 'node:fs';
import { launch } from './launch';
import { sleep } from './cdp';
void (async () => {
  const app = await launch();
  try {
    await sleep(5000);
    const r = await app.page.send('Runtime.evaluate', {
      expression: `(() => { const b = [...document.querySelectorAll('button')].find((x) => /Account for this session/.test(x.getAttribute('aria-label') || x.title || '') && x.getBoundingClientRect().width > 0); if (!b) return 'none'; b.click(); return 'ok'; })()`,
      returnByValue: true,
    });
    console.log(r.result?.value);
    await sleep(1500);
    writeFileSync(process.argv[2], Buffer.from((await app.page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  } finally {
    await app.stop();
  }
  process.exit(0);
})();
