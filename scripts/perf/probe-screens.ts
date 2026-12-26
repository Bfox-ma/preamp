// Dev aid: a screenshot of every full screen and dialog in a demo copy of the app (off-screen, throwaway profile),
// to check them against the theme. Usage: npx tsx scripts/perf/probe-screens.ts <outDir>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launch';
import { sleep } from './cdp';

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error('usage: probe-screens.ts <outDir>');
  mkdirSync(out, { recursive: true });
  const app = await launch();
  const page = app.page;
  const ev = async (expr: string) => (await page.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  const shot = async (name: string) => writeFileSync(join(out, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const key = async (key: string, code: string, vk: number, modifiers = 0) => {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const fire = (name: string, detail?: string) => ev(`window.dispatchEvent(${detail ? `new CustomEvent('${name}', { detail: ${JSON.stringify(detail)} })` : `new Event('${name}')`})`);
  const esc = () => key('Escape', 'Escape', 27);
  try {
    await sleep(4500);
    // Full screens toggled by their events (each toggled again to close).
    for (const [name, evName] of [
      ['usage', 'quill:usage-toggle'],
      ['servers', 'quill:servers-toggle'],
    ] as const) {
      await fire(evName);
      await sleep(1600);
      await shot(name);
      await fire(evName);
      await sleep(500);
    }
    // The project page.
    const root = (await ev(`(() => { const u = document.querySelector('[data-project]'); return u ? (u.getAttribute('title') || '').split('\\n').at(-2) ?? '' : ''; })()`)) as string;
    if (root) {
      await fire('quill:project-open', root);
      await sleep(1800);
      await shot('project');
      for (const tab of ['Board', 'Index', 'Settings', 'Health']) {
        const ok = await ev(`(() => { const b = [...document.querySelectorAll('button,[role=tab]')].find((x) => x.textContent.trim() === '${tab}'); if (!b) return false; b.click(); return true; })()`);
        if (ok) {
          await sleep(900);
          await shot(`project-${tab.toLowerCase()}`);
        }
      }
      await fire('quill:project-open', root);
      await esc();
      await sleep(600);
    }
    // Settings, every tab.
    await ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }))`);
    await sleep(1000);
    await shot('settings-accounts');
    const tabs = (await ev(`[...document.querySelectorAll('.modal [role=tab], .settings-tabs button, .st-tabs button')].map((b) => b.textContent.trim()).filter(Boolean)`)) as string[];
    console.log('settings tabs:', tabs);
    for (const t of tabs ?? []) {
      await ev(`(() => { const b = [...document.querySelectorAll('.modal [role=tab], .settings-tabs button, .st-tabs button')].find((x) => x.textContent.trim() === ${JSON.stringify(t)}); b && b.click(); })()`);
      await sleep(700);
      await shot(`settings-${t.toLowerCase().replace(/[^a-z]+/g, '-')}`);
    }
    await esc();
    await sleep(500);
    // Changes and Terminal tabs, the files overlay, a slash dialog.
    await ev(`document.querySelector('[data-tab="changes"]')?.click()`);
    await sleep(1200);
    await shot('changes');
    await ev(`document.querySelector('[data-tab="chat"]')?.click()`);
    await sleep(600);
    for (const cmd of ['/stats', '/mcp', '/model', '/permissions', '/hooks', '/memory', '/agents']) {
      await ev(`(() => { const t = document.querySelector('.pane textarea, .composer textarea, textarea'); t && t.focus(); })()`);
      await page.send('Input.insertText', { text: cmd });
      await key('Enter', 'Enter', 13);
      await sleep(1300);
      await shot(`cmd-${cmd.slice(1)}`);
      await esc();
      await sleep(400);
      await esc();
      await sleep(300);
    }
    await ev(`(() => { const b = [...document.querySelectorAll('.pk-k')].find((x) => x.textContent.includes('Files')); b && b.click(); })()`);
    await sleep(1000);
    await shot('files');
    console.log('done');
  } finally {
    await app.stop();
  }
}
void main().then(
  () => process.exit(0),
  (e) => (console.error(e), process.exit(1)),
);
