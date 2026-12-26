// Context meters per AI (ADR 0048), with real key and mouse input in demo runs.
//   npx electron-vite build && npx tsx scripts/perf/probe-meters.ts [shotsDir]
// Prints PASS / FAIL per check. Compact and Stop are read as they reach main; nothing is sent to a model.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp';
import { driver } from './driver';
import { launch, type App } from './launch';

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
};
type D = ReturnType<typeof driver>;
const run = async (view: string, size: string, fn: (d: D, app: App) => Promise<void>) => {
  console.log(`\n== ${view} ${size}`);
  const app = await launch({ env: { QUILL_VIEW: view, QUILL_SNAP_SIZE: size }, seedAccounts: false, openRepo: false });
  try {
    // Off-screen the window takes another display's scale: the page would not have the size asked for.
    const [width, height] = size.split('x').map(Number);
    await app.page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await sleep(3000);
    await app.main.eval(`(() => { globalThis.__heard = []; for (const ch of ['send', 'interrupt']) __perfElectron.ipcMain.on(ch, (_e, ...a) => globalThis.__heard.push([ch, ...a.slice(0, 2)])); return true; })()`, { commandLineAPI: true });
    await fn(driver(app), app);
  } catch (e) {
    check(`${view} ran to its end`, false, String(e));
  } finally {
    await app.stop();
  }
};
/** What main heard since the last look: [channel, session, text]. */
const heard = (app: App) => app.main.eval<string[][]>('globalThis.__heard.splice(0)', { commandLineAPI: true });
const shot = async (app: App, name: string) => {
  if (!shots) return;
  const { data } = await app.page.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(shots, `${name}.png`), Buffer.from(data, 'base64'));
};

const [ATLAS, NOTES, IMPORT, REACH] = ['Atlas checkout flow', 'Release notes', 'Import cleanup', 'Reach phase 2 copy'];
const POP = `document.querySelector('.mtp:not([inert])')`;
const pop = (d: D) => d.js<string[] | null>(`(() => { const p = ${POP}; return p && [...p.querySelectorAll('.mtp-ai')].map((b) => b.querySelector('h3').textContent + ' ' + b.querySelector('.uc-m b').textContent); })()`);
const idOf = (d: D, name: string) => d.js<string>(`${d.P(name)}.dataset.pane`);
const inPop = (d: D, ai: number, text: string) => d.at(`[...${POP}.querySelectorAll('.mtp-ai')[${ai}].querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(text)})`);
const own = (d: D, name: string) => d.inside(name, '.mts > .mt:first-child');
const stack = (d: D, name: string) => d.js<string[]>(`[...${d.P(name)}.querySelectorAll('.wt-tab:not(.wt-gone) > .wt-name')].map((b) => b.title.split('\\n')[0].replace(/^[^\\w]+ /, ''))`);

await run('meters', '1440x900', async (d, app) => {
  await d.click(await own(d, ATLAS));
  await sleep(350);
  check('a click on a meter: a block for each AI in the window', JSON.stringify(await pop(d)) === '["Claude 46%","CodexCheckout review 67%"]', await pop(d));
  await shot(app, 'pop-focused');
  await heard(app);
  await d.key('Escape');
  await sleep(200);
  await d.type('a');
  check('Esc closes it, the caret is in the prompt, the running turn goes on', !(await pop(d)) && (await d.focusIn(ATLAS)) && (await d.value(ATLAS)) === 'a' && (await heard(app)).length === 0, await d.value(ATLAS));
  await d.click(await own(d, ATLAS));
  await d.click(await own(d, ATLAS));
  await sleep(200);
  check('a second click closes it', !(await pop(d)));

  for (let i = 0; i < 60 && !(await d.js<boolean>(`document.activeElement.matches('.mts > .mt')`)); i++) await d.key('Tab');
  const on = `document.activeElement.getAttribute('aria-label')`;
  const from = await d.js<string>(on);
  await d.key('Enter');
  await sleep(200);
  const byKey = await pop(d);
  await d.key('Tab');
  const inside = await d.js<boolean>(`${POP}.contains(document.activeElement) && document.activeElement.tagName === 'BUTTON'`);
  await d.key('Escape');
  await sleep(200);
  check('by keyboard: Tab, Enter, Tab into it; Esc back on the meter', !!byKey && inside && !(await pop(d)) && (await d.js<string>(on)) === from, from);

  await d.click(await own(d, NOTES), 1, 60);
  await sleep(350);
  check('in a window without the keyboard: it opens there', JSON.stringify(await pop(d)) === '["Claude 86%"]' && (await d.active()) === NOTES, await pop(d));
  await d.key('Escape');
  await sleep(200);
  check('and Esc leaves the caret in that prompt', !(await pop(d)) && (await d.focusIn(NOTES)));
  await d.click(await own(d, REACH), 1, 60);
  await sleep(700);
  const waits = await pop(d);
  await d.key('Escape');
  await sleep(200);
  check('over a waiting box: it stays open, Esc closes only it', waits?.length === 2 && !(await pop(d)) && (await d.js<boolean>(`!!${d.P(REACH)}.querySelector('.pcard')`)), waits);

  await d.click(await own(d, NOTES), 1, 60);
  await sleep(200);
  await d.click(await own(d, IMPORT), 1, 60);
  await sleep(300);
  check('one at a time', (await d.js<number>(`document.querySelectorAll('.mtp:not([inert])').length`)) === 1 && (await pop(d))?.[0] === 'Codex 21%', await pop(d));
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(300);
  check('the window loses the keyboard: closed, the caret is where you went', !(await pop(d)) && (await d.focusIn(ATLAS)));
  await d.click(await own(d, ATLAS));
  await sleep(200);
  await d.key('ctrl+shift+m');
  await sleep(500);
  check('the windows move: closed, the caret is in the prompt', !(await pop(d)) && (await d.focusIn(ATLAS)) && (await d.js<number>(`document.querySelectorAll('.pcd').length`)) === 3);
  await d.key('ctrl+shift+m');
  await sleep(500);
  await d.click(await own(d, ATLAS));
  await sleep(200);
  await d.key('ctrl+PageDown');
  await sleep(500);
  check('another tab comes to the front: closed', !(await pop(d)) && (await d.active()) === 'Checkout review', await d.active());
  await d.key('ctrl+PageUp');
  await sleep(400);

  // Compact, as it reaches main.
  await heard(app);
  await d.click(await d.inside(NOTES, '.mt-pill'), 2, 30);
  await sleep(200);
  let got = await heard(app);
  check('the Compact pill of another window, double-clicked: once, to its session', JSON.stringify(got) === JSON.stringify([['send', await idOf(d, NOTES), '/compact']]), got);
  await d.click(await own(d, ATLAS), 1, 60);
  await sleep(300);
  await d.click((await inPop(d, 0, 'Compact'))!);
  await sleep(100);
  got = await heard(app);
  check('Compact of a working session: nothing, and it stays open', got.length === 0 && !!(await pop(d)), got);
  await d.click((await inPop(d, 1, 'Compact'))!);
  await sleep(250);
  got = await heard(app);
  check("Compact in the other AI's block: to that tab's session, then the caret is back", got.length === 1 && got[0]![2] === '/compact' && got[0]![1] !== (await idOf(d, ATLAS)) && !(await pop(d)) && (await d.focusIn(ATLAS)), got);
  const sent = got[0]?.[1];
  await d.click(await own(d, ATLAS));
  await sleep(200);
  await d.click((await inPop(d, 0, 'What fills it'))!);
  await sleep(400);
  check('What fills it: the Context display', await d.js<boolean>(`!!document.querySelector('.cx-panel') && !${POP}`));
  await d.key('Escape');
  await d.click(await own(d, ATLAS));
  await sleep(200);
  await d.click((await inPop(d, 1, 'Show tab'))!);
  await sleep(600);
  check('Show tab: that session in front, the caret in its prompt', (await d.active()) === 'Checkout review' && (await d.focusIn('Checkout review')) && (await idOf(d, 'Checkout review')) === sent, await d.active());
});

await run('meters-focus', '1440x900', async (d, app) => {
  check('a card has the meters at its foot, none in its header', await d.js<boolean>(`(() => { const p = ${d.P(IMPORT)}; return p.querySelectorAll('.pcd-foot > .mt').length === 2 && !p.querySelector('.mts')?.checkVisibility(); })()`));
  await d.click(await d.inside(NOTES, '.pcd-foot > .mt-pill'), 1, 60);
  await sleep(300);
  const got = await heard(app);
  check("a card's Compact: to its session, and nothing switches", JSON.stringify(got) === JSON.stringify([['send', await idOf(d, NOTES), '/compact']]) && (await d.active()) === ATLAS && (await d.focusIn(ATLAS)), got);
});

type Head = { name: string; w: number; tabs: number; tab: number; pad: number; over: number; own: boolean; bar: boolean; pill: boolean; other: boolean; otherBar: boolean; pct: string };
const HEADS = `(() => [...document.querySelectorAll('.pane[data-pane]:not([inert], .carded)')].map((p) => {
  const h = p.querySelector('.pnx-head'), s = getComputedStyle(h), m = p.querySelector('.mts'), on = (e) => !!e?.checkVisibility();
  const w = h.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), end = h.getBoundingClientRect().right - parseFloat(s.borderRightWidth);
  const kids = [...h.children].filter((e) => e.checkVisibility() && !e.matches('.pnx-lamp, .pnx-info')).map((e) => e.getBoundingClientRect());
  return { name: p.getAttribute('aria-label').replace(/^[^\\w]+ /, ''), w: Math.round(w), tabs: p.querySelectorAll('.wt-tab').length, tab: Math.round(p.querySelector('.wt-tab.on').getBoundingClientRect().width), pad: Math.round(p.querySelector('.pnx-pad').getBoundingClientRect().width),
    over: Math.round(Math.max(kids.at(-1).right - end, ...kids.slice(1).map((r, i) => kids[i].right - r.left))),
    own: on(m.querySelector('.mt:first-child > span:last-child')), bar: on(m.querySelector('.mt:first-child > .mt-bar')), pill: on(m.querySelector('.mt-pill:not(.mt-o)')), other: on(m.querySelector('.mt.mt-o')), otherBar: on(m.querySelector('.mt.mt-o > .mt-bar')), pct: m.querySelector('.mt > span:last-child').textContent };
}))()`;
const seen: Head[] = [];
for (const [view, size] of [['meters', '1440x900'], ['meters', '1100x700'], ['meters', '930x640'], ['meters', '780x640'], ['meters-split', '1440x900'], ['meters-focus', '1100x700'], ['meters-focus', '930x640']] as const)
  await run(view, size, async (d, app) => {
    const heads = await d.js<Head[]>(HEADS);
    for (const h of heads) {
      seen.push(h);
      // over: 1px of rounding. 46: a tab in view as two letters.
      check(`${h.name}, ${h.w}px and ${h.tabs} tabs: its percent shows, tabs and free header keep their room`, h.own && /^\d+%$/.test(h.pct) && h.over <= 1 && h.tab >= 46 && h.pad >= 28, h);
    }
    await shot(app, `${view}-${size}`);
    if (size !== '930x640') return;
    await d.click((await d.at(`document.querySelector('.pane:not(.carded) .mts > .mt')`))!, 1, 60);
    await sleep(350);
    const r = await d.js<number[]>(`(() => { const r = ${POP}.getBoundingClientRect(); return [r.left, r.top, innerWidth - r.right, innerHeight - r.bottom].map(Math.round); })()`);
    check('the popover is all in the window, with the AI the header has no room for', r.every((v) => v >= 7) && (await pop(d))?.length === 2, { r, pop: await pop(d) });
    await shot(app, `${view}-${size}-pop`);
  });
check('the priority: no bar of the own meter without its percent, no other AI once the own bar is gone', seen.every((h) => (!h.bar || h.own) && (h.bar || h.tabs > 2 || !h.other) && (h.other || !h.otherBar)), seen.length);

await run('meters', '1440x900', async (d, app) => {
  const before = await d.boxes();
  const goOn = async (name: string) => {
    await d.click(await d.inside(name, '.pc-acct'), 1, 60);
    await sleep(300);
    await d.click((await d.at(`[...document.querySelectorAll('.chip-menu [role="option"]')].find((o) => /Codex/.test(o.textContent))`))!);
  };
  await d.click(await d.inside(NOTES, '.pnx-pad'));
  await sleep(300);
  await goOn(NOTES);
  await sleep(1500);
  let tabs = await stack(d, NOTES);
  check('Continue on another agent: a tab in front, in the same window', tabs.length === 2 && Object.keys(await d.boxes()).length === Object.keys(before).length && (await d.js<string>(`${d.P(NOTES)}.querySelector('.mts > .mt')?.getAttribute('aria-label')`)).startsWith('Claude: Context 86%'), tabs);
  await shot(app, 'continued');
  // Away before main has opened it.
  await d.key('ctrl+PageUp');
  await sleep(400);
  await goOn(NOTES);
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(1500);
  tabs = await stack(d, NOTES);
  check('and with another window focused meanwhile: still in the window it came from', tabs.length === 3 && (await stack(d, ATLAS)).length === 2, { notes: tabs, atlas: await stack(d, ATLAS) });
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
