// Dev aid: Settings > Words, Appearance and Chat in a demo copy, one PNG each. Usage: npx tsx scripts/perf/probe-settabs.ts <outDir>
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';
void (async () => {
  const app = await launch();
  const ev = (expression: string) => app.page.send('Runtime.evaluate', { expression, returnByValue: true });
  try {
    await sleep(4500);
    await ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }))`);
    await sleep(1200);
    for (const t of ['Words', 'Appearance', 'Chat']) {
      await ev(`(() => { const b = [...document.querySelectorAll('.modal [role=tab], .settings-tabs button, .st-tabs button, .set-nav button')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(t)}) || x.textContent.includes(${JSON.stringify(t)})); b && b.click(); })()`);
      await sleep(900);
      writeFileSync(join(process.argv[2], `settab-${t.toLowerCase()}.png`), Buffer.from((await app.page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
  } finally {
    await app.stop();
  }
  process.exit(0);
})();
