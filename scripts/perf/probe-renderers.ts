// Dev aid: opens the demo's "Chat renderers demo" session in a demo copy of the app (off-screen, throwaway profile)
// and saves screenshots of its reply. Usage: npx tsx scripts/perf/probe-renderers.ts <outDir>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error('usage: probe-renderers.ts <outDir>');
  mkdirSync(out, { recursive: true });
  const app = await launch();
  const page = app.page;
  const ev = async (expr: string) => (await page.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  const shot = async (name: string, clip?: { x: number; y: number; width: number; height: number }) => {
    const r = await page.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
    writeFileSync(join(out, `${name}.png`), Buffer.from(r.data, 'base64'));
  };
  try {
    await sleep(4500);
    const ok = await ev(`(() => { const row = [...document.querySelectorAll('.lane.rl-row, .strip-item')].find((e) => e.textContent.includes('Chat renderers')); if (!row) return false; row.click(); return true; })()`);
    console.log('opened:', ok);
    await sleep(1500);
    await ev(`(() => { const t = document.querySelector('.transcript'); if (t) t.scrollTop = t.scrollHeight; })()`);
    await sleep(500);
    await ev(`(() => { const f = document.querySelector('.ba-pair') || document.querySelector('.rr-live'); f && f.scrollIntoView({ block: 'center' }); })()`);
    await sleep(2500);
    await shot('renderers');
    const n = (await ev(`document.querySelectorAll('.rr-rack').length`)) as number;
    console.log('racks:', n);
    console.log('table:', await ev(`(() => { const r = document.querySelector('.rr-tablerack'); if (!r) return 'none'; const d = r.querySelector('.doc-table'), t = r.querySelector('table'), b = r.querySelector('.rr-body'); const cs = getComputedStyle(t); return JSON.stringify({ rack: r.getBoundingClientRect().width, body: b.getBoundingClientRect().width, div: [d.getBoundingClientRect().height, getComputedStyle(d).padding, getComputedStyle(d).borderWidth, getComputedStyle(t).margin, d.children.length, [...d.children].map((c) => c.tagName + ':' + c.getBoundingClientRect().height).join(' ')], table: [t.getBoundingClientRect().width, t.getBoundingClientRect().height, cs.width, cs.display, cs.tableLayout] }); })()`));
    // Alt+click the file:line path to fold its lines open (7B), then shoot again.
    const r = (await ev(`(() => { const e = document.querySelector('.path-code'); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return [b.x + 10, b.y + b.height / 2]; })()`)) as [number, number] | null;
    if (r) {
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r[0], y: r[1], button: 'left', clickCount: 1, modifiers: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r[0], y: r[1], button: 'left', clickCount: 1, modifiers: 1 });
      await sleep(800);
      console.log('fold:', await ev(`(() => { const t = document.querySelector('.rr-fold'); if (!t) return 'none'; t.scrollIntoView({ block: 'center' }); return t.textContent.slice(0, 80); })()`));
      await sleep(300);
      await shot('fold');
    }
    console.log('commits by lane:', await ev(`(async () => { const r = {}; for (let i = 1; i < 14; i++) { const t0 = Date.now(); const x = await Promise.race([window.quill.commitsInfo('l' + i, ['acb920b']), new Promise((res) => setTimeout(() => res('timeout'), 3000))]); r['l' + i] = x === 'timeout' ? 'TIMEOUT' : x.length ? x[0].hash : '-'; } return JSON.stringify(r); })()`));
  } finally {
    await app.stop();
  }
}
void main().then(
  () => process.exit(0),
  (e) => (console.error(e), process.exit(1)),
);
