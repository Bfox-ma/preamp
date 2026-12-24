// Dev aid: a demo view (QUILL_VIEW) screenshotted after it settles; QUILL_CLICK=<text> first clicks the element with that
// text (a|b: each in turn). Usage: QUILL_VIEW=<view> npx tsx scripts/perf/probe-view.ts <file.png>
import { writeFileSync } from 'node:fs';
import { launch } from './launch';
import { sleep } from './cdp';
void (async () => {
  const app = await launch();
  try {
    await sleep(5000);
    // QUILL_CLICK=a|b clicks each in turn (a second apart).
    for (const click of (process.env.QUILL_CLICK ?? '').split('|').filter(Boolean)) {
      await app.page.send('Runtime.evaluate', {
        expression: `(() => { const t = ${JSON.stringify(click)}; const el = [...document.querySelectorAll('*')].find((x) => x.children.length === 0 && (x.textContent || '').includes(t) && x.getBoundingClientRect().width > 0); el?.click(); })()`,
      });
      await sleep(1000);
    }
    await sleep(2000);
    writeFileSync(process.argv[2], Buffer.from((await app.page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  } finally {
    await app.stop();
  }
  process.exit(0);
})();
