// Context meters per AI (ADR 0048), with real key and mouse input in demo runs.
//   npx electron-vite build && npx tsx scripts/perf/probe-meters.ts [--shots <dir>] [--only <n,n>]
// Prints PASS / FAIL per check. Compact and Stop are read as they reach main; nothing is sent to a model.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp';
import { driver } from './driver';
import { launch, type App } from './launch';

const opt = (k: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
const shots = opt('--shots');
/** --only 2: those runs alone, in the order below. */
const only = opt('--only')?.split(',').map(Number);
let nth = 0;
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
};
type D = ReturnType<typeof driver>;
/** What main says of a session, changed on its way to the window (__patch, by id), or kept back (__hold). */
const WIRE = `(() => {
  const wc = __perfElectron.BrowserWindow.getAllWindows()[0].webContents, orig = wc.send;
  globalThis.__patch = {}; globalThis.__hold = false; globalThis.__lanes = null;
  let n = 1e6; const kept = [];
  const edit = (x) => ({ ...x, lanes: x.lanes.map((l) => __patch[l.id] ? { ...l, ...__patch[l.id], v: ++n } : l) });
  const out = (ch, a) => orig.call(wc, ch, ch === 'lanes' ? edit(a[0]) : a[0], ...a.slice(1));
  wc.send = (ch, ...a) => { if (ch === 'lanes') globalThis.__lanes = a[0]; return __hold ? void kept.push([ch, a]) : out(ch, a); };
  globalThis.__again = () => { if (__lanes) out('lanes', [__lanes]); return true; };
  globalThis.__free = () => { __hold = false; for (const [ch, a] of kept.splice(0)) out(ch, a); return true; };
  return true;
})()`;
const main = <T = unknown>(app: App, x: string) => app.main.eval<T>(x, { commandLineAPI: true });
const patch = (app: App, id: string, more: object) => main(app, `(() => { __patch[${JSON.stringify(id)}] = { ...__patch[${JSON.stringify(id)}], ...${JSON.stringify(more)} }; return __again(); })()`);
const until = async (what: string, fn: () => Promise<unknown>, ms = 20_000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(50)) if (await fn()) return;
  throw new Error(`never: ${what}`);
};
const run = async (view: string, size: string, fn: (d: D, app: App) => Promise<void>) => {
  if (only && !only.includes(++nth)) return;
  console.log(`\n== ${view} ${size}`);
  const app = await launch({ env: { QUILL_VIEW: view, QUILL_SNAP_SIZE: size }, seedAccounts: false, openRepo: false });
  try {
    await app.main.eval(WIRE, { commandLineAPI: true });
    // Off-screen the window takes another display's scale: the page would not have the size asked for.
    const [width, height] = size.split('x').map(Number);
    await app.page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await sleep(3000);
    await app.main.eval(`(() => { globalThis.__heard = []; for (const ch of ['send', 'interrupt', 'wrapup']) __perfElectron.ipcMain.on(ch, (_e, ...a) => globalThis.__heard.push([ch, ...a.slice(0, 2)])); return true; })()`, { commandLineAPI: true });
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

  // From the + of the same window: Tab into another window goes on to that one's prompt.
  await d.click(await d.inside(ATLAS, '.wt-add'));
  await sleep(200);
  await d.key('Escape');
  await sleep(100);
  await d.key('Tab');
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

  // Compact, as it reaches main. The windows have just moved.
  await sleep(500);
  await heard(app);
  await d.click(await d.inside(NOTES, '.mt-pill'), 2, 30);
  await sleep(200);
  let got = await heard(app);
  check('the Compact pill of another window, double-clicked: once, to its session', JSON.stringify(got) === JSON.stringify([['wrapup', await idOf(d, NOTES)]]), got);
  await d.click(await own(d, ATLAS), 1, 60);
  await sleep(600);
  await d.click((await inPop(d, 1, 'Compact'))!);
  await sleep(250);
  got = await heard(app);
  check("Compact in the other AI's block: to that tab's session, then the caret is back", got.length === 1 && got[0]![0] === 'wrapup' && got[0]![1] !== (await idOf(d, ATLAS)) && !(await pop(d)) && (await d.focusIn(ATLAS)), got);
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

await run('meters', '1440x900', async (d, app) => {
  const notes = await idOf(d, NOTES);
  const down = async (p: { x: number; y: number }) => { await d.page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y }); await d.mouse('mousePressed', p.x, p.y); };
  const up = (p: { x: number; y: number }) => d.mouse('mouseReleased', p.x, p.y);
  const pill = () => d.inside(NOTES, '.mt-pill');
  await d.click(await d.inside(IMPORT, '.pnx-pad')); // a push, to have one to change
  await until('a push', () => main(app, `!!__lanes`));
  await sleep(600);
  await heard(app);

  await patch(app, notes, { compacting: true });
  await sleep(100);
  await patch(app, notes, { compacting: false });
  await sleep(120);
  await d.click(await pill());
  await sleep(150);
  let got = await heard(app);
  check('a press 120 ms after it could run: nothing', got.length === 0, got);
  await sleep(450);
  await d.click(await pill());
  await sleep(150);
  got = await heard(app);
  check('a press once it stood still: compacts that session', JSON.stringify(got) === JSON.stringify([['wrapup', notes]]), got);

  await patch(app, notes, { compacting: true });
  await sleep(100);
  await patch(app, notes, { compacting: false });
  await sleep(150);
  const p = await pill();
  await down(p);
  await sleep(700);
  await up(p);
  await sleep(150);
  got = await heard(app);
  check('pressed before it was armed, let go after: nothing', got.length === 0, got);

  await patch(app, notes, { ctxPct: 70 });
  await sleep(200);
  const gone = await d.js<boolean>(`!${d.P(NOTES)}.querySelector('.mt-pill')`);
  await down(p);
  await patch(app, notes, { ctxPct: 86 });
  await sleep(700);
  const there = await d.js<boolean>(`!!document.elementFromPoint(${p.x}, ${p.y})?.closest('.mt-pill')`);
  await up(p);
  await sleep(150);
  got = await heard(app);
  check('it appears under a held press: nothing on release', gone && there && got.length === 0, { gone, there, got });

  await d.js(`(() => { ${d.P(NOTES)}.querySelector('.mt-pill').focus(); return 1; })()`);
  await sleep(600);
  await d.js(`(() => { ${d.P(NOTES)}.querySelector('.mt-pill').focus(); return 1; })()`);
  const enter = (autoRepeat: boolean) => d.page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', autoRepeat });
  await enter(false);
  for (let i = 0; i < 8; i++) await enter(true);
  await d.page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await sleep(150);
  got = await heard(app);
  check('a held Enter: once', got.length === 1 && got[0]![1] === notes, got);

  // Two tabs of the other AI in one window; which is the fuller one changes under the press.
  await d.click(await d.inside(ATLAS, '.pnx-pad'));
  await sleep(200);
  const review = await main<string>(app, `__lanes.lanes.find((l) => /Checkout review/.test(l.name)).id`);
  const KB = 'KB layout pass';
  await d.click((await d.at(`[...document.querySelectorAll('.sb-tile')].find((r) => r.getAttribute('aria-label').includes('${KB}'))`))!);
  await sleep(500);
  const kb = await idOf(d, KB);
  await patch(app, kb, { engine: 'codex', status: 'done', ctxPct: 10, ctxTokens: 48_000, ctxMax: 475_000 });
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(500);
  await d.click(await own(d, ATLAS));
  await sleep(700);
  const was = await pop(d);
  const q = (await inPop(d, 1, 'Compact'))!;
  await heard(app);
  await down(q);
  await patch(app, kb, { ctxPct: 67.4 });
  await sleep(700);
  const now = await pop(d);
  const same = await d.js<boolean>(`document.elementFromPoint(${q.x}, ${q.y})?.textContent === 'Compact'`);
  await up(q);
  await sleep(150);
  got = await heard(app);
  check('the target changes under the press: nothing', was?.[1]?.includes('Checkout review') === true && now?.[1]?.includes(KB) === true && same && got.length === 0, { was, now, same, got });
  await d.click(q);
  await sleep(150);
  got = await heard(app);
  check('a fresh press: the session it names now', got.length === 1 && got[0]![1] === kb && kb !== review, got);

  await d.click(await own(d, ATLAS));
  await sleep(200);
  const at = () => d.js<string>(`document.activeElement.matches('.mtp') ? 'popover' : document.activeElement.textContent || document.activeElement.tagName`);
  for (let i = 0; i < 8 && (await at()) !== 'Show tab'; i++) await d.key('Tab');
  const held = await at();
  await patch(app, kb, { ctxPct: 10 });
  await sleep(150);
  const left = await at();
  await d.key('Escape');
  await sleep(200);
  check('its block goes with the keyboard in it: the popover has it, Esc still closes', held === 'Show tab' && left === 'popover' && !(await pop(d)) && (await d.focusIn(ATLAS)), [held, left]);

  await patch(app, notes, { ctxPct: 86, ctxTokens: 860_000 });
  await d.click(await own(d, NOTES), 1, 60);
  await sleep(300);
  const open = !!(await pop(d));
  await patch(app, notes, { ctxPct: 0, ctxTokens: 0 });
  await sleep(300);
  const closed = !(await pop(d)) && (await d.focusIn(NOTES));
  await patch(app, notes, { ctxPct: 86, ctxTokens: 860_000 });
  await sleep(400);
  check('its meters go: closed, the caret in the prompt, and it stays closed when they are back', open && closed && !(await pop(d)) && (await d.js<boolean>(`!!${d.P(NOTES)}.querySelector('.mts')`)), { open, closed });
  await patch(app, notes, { ctxPct: 0, ctxTokens: 900 });
  await sleep(200);
  check('0% with tokens: a meter', (await d.js<string>(`${d.P(NOTES)}.querySelector('.mts > .mt > span:last-child')?.textContent ?? ''`)) === '0%');
});

await run('meters-focus', '1440x900', async (d, app) => {
  check('a card has the meters at its foot, none in its header', await d.js<boolean>(`(() => { const p = ${d.P(IMPORT)}; return p.querySelectorAll('.pcd-foot > .mt').length === 2 && !p.querySelector('.mts')?.checkVisibility(); })()`));
  await d.click(await d.inside(NOTES, '.pcd-foot > .mt-pill'), 1, 60);
  await sleep(300);
  const got = await heard(app);
  check("a card's Compact: to its session, and nothing switches", JSON.stringify(got) === JSON.stringify([['wrapup', await idOf(d, NOTES)]]) && (await d.active()) === ATLAS && (await d.focusIn(ATLAS)), got);
});

// No agent runs in a demo, so a wrap-up pressed here stays queued (ADR 0049).
await run('meters', '1440x900', async (d, app) => {
  const atlas = await idOf(d, ATLAS);
  const rows = () => d.js<{ line: string; rows: string[] }>(`(() => { const p = ${d.P(ATLAS)}; return { line: p.querySelector('.working-line .verb')?.textContent ?? '', rows: [...p.querySelectorAll('.pc-queue')].map((e) => [...e.querySelectorAll('.pc-queue-text, button')].map((x) => x.textContent).join('|')) }; })()`);
  const key = (ai: number) => d.js<{ text: string; off: string; busy: string; title: string }>(`(() => { const b = ${POP}.querySelectorAll('.mtp-ai')[${ai}].querySelector('.mtp-key'); return { text: b.textContent, off: b.getAttribute('aria-disabled'), busy: b.getAttribute('aria-busy'), title: b.title }; })()`);
  const QUEUED = 'Compact after this turn|Cancel';
  const press = async (times = 1) => {
    await d.click(await own(d, ATLAS), 1, 60);
    await sleep(700);
    const before = await key(0);
    await heard(app);
    await d.click((await inPop(d, 0, 'Compact'))!, times, 30);
    await sleep(400);
    return before;
  };
  const doing = (await rows()).line;
  const before = await press(2);
  check('a working session: Compact may be pressed, and says it starts after this turn', before.off === 'false' && /after this turn/.test(before.title), before);
  let got = await heard(app);
  let at = await rows();
  check('pressed twice: once to main, one row with Cancel alone; the working line keeps its words', JSON.stringify(got) === JSON.stringify([['wrapup', atlas]]) && JSON.stringify(at.rows) === JSON.stringify([QUEUED]) && !!doing && at.line === doing, { got, at, doing });
  await d.click(await own(d, ATLAS), 1, 60);
  await sleep(700);
  const running = await key(0);
  check('its key reads Queued, off, and says how to cancel; the other AI keeps its own', running.text === 'Queued' && running.off === 'true' && running.busy === 'true' && /Cancel it/.test(running.title) && (await key(1)).text === 'Compact', running);
  check("Details' key says the same", await d.js<boolean>(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Queued' && b.disabled && /Cancel it/.test(b.title))`));
  await d.click((await inPop(d, 0, 'Queued'))!);
  await sleep(200);
  got = await heard(app);
  check('a press while it is on: nothing, and the popover stays', got.length === 0 && !!(await pop(d)), got);
  await d.key('Escape');
  await sleep(200);
  await main(app, `__perfElectron.ipcMain.emit('wrapup', {}, ${JSON.stringify(atlas)})`);
  await sleep(200);
  check('neither Esc on the popover nor a second press that reaches main changes it', JSON.stringify((await rows()).rows) === JSON.stringify([QUEUED]));
  await d.key('ArrowUp');
  await sleep(300);
  check('Up in the empty prompt does not take the note into the draft', !/clean stopping point/.test(await d.value(ATLAS)) && (await rows()).rows.length === 1, await d.value(ATLAS));
  await d.key('ArrowDown');
  await d.key(`ctrl+${await d.nth(NOTES)}`);
  await sleep(300);
  await d.key('ctrl+shift+m');
  await sleep(700);
  const card = await d.js<string>(`${d.P(ATLAS)}.querySelector('.pcd-state')?.textContent ?? ''`);
  check('its card keeps the state and adds that a compact is queued, without a key', /^Working/.test(card) && /Compact queued/.test(card) && (await d.js<boolean>(`!${d.P(ATLAS)}.querySelector('.pcd-foot > .mt-pill')`)), card);
  await d.key('ctrl+shift+m');
  await sleep(500);
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(500);
  await heard(app);
  const SAID = `${d.P(ATLAS)}.textContent.split('Wrap-up stopped: the conversation was not compacted.').length - 1`;
  await d.click((await d.at(`[...${d.P(ATLAS)}.querySelectorAll('.pc-queue-btn')].find((b) => b.textContent === 'Cancel')`))!);
  await sleep(400);
  got = await heard(app);
  at = await rows();
  check('Cancel takes the row away and nothing else: the work goes on', at.rows.length === 0 && at.line === doing && !got.some((x) => x[0] === 'interrupt') && (await d.js<number>(SAID)) === 1, { got, at });
  await press();
  check('it can be pressed again', (await rows()).rows.length === 1);
  await d.key('Escape');
  await sleep(500);
  got = await heard(app);
  at = await rows();
  check('Esc in the prompt stops the turn and the wrap-up with it', got.some((x) => x[0] === 'interrupt') && at.rows.length === 0 && (await d.js<number>(SAID)) === 2, { got, at });

  await main(app, `__perfElectron.ipcMain.emit('setVerify', {}, ${JSON.stringify(atlas)}, true)`);
  await sleep(300);
  await d.click(await own(d, ATLAS), 1, 60);
  await sleep(700);
  const bare = await key(0);
  check('a session under Verify: the bare /compact, between turns', /^(\/compact:|Wait for the turn)/.test(bare.title), bare);
});

type Head = { name: string; w: number; tabs: number; named: boolean; tab: string; pad: number; over: number; pct: string; mark: boolean; bar: boolean; pill: boolean; other: boolean; otherBar: boolean };
const HEADS = `(() => [...document.querySelectorAll('.pane[data-pane]:not([inert], .carded)')].map((p) => {
  const h = p.querySelector('.pnx-head'), s = getComputedStyle(h), m = p.querySelector('.mts'), on = (e) => !!e?.checkVisibility(), wide = (e) => on(e) && e.getBoundingClientRect().width > 0;
  const w = h.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), end = h.getBoundingClientRect().right - parseFloat(s.borderRightWidth);
  const kids = [...h.children].filter((e) => e.checkVisibility() && !e.matches('.pnx-lamp, .pnx-info')).map((e) => e.getBoundingClientRect());
  const tabs = [...p.querySelectorAll('.wt-tab')], pct = m?.querySelector('.mt > span:last-child');
  return { name: p.getAttribute('aria-label').replace(/^[^\\w]+ /, ''), w: Math.round(w), tabs: tabs.length, named: tabs.every((t) => t.matches('.on') || on(t.querySelector('.wt-text'))), tab: on(p.querySelector('.wt-tab.on .wt-text')) ? 'name' : 'letters', pad: Math.round(p.querySelector('.pnx-pad').getBoundingClientRect().width),
    over: Math.round(Math.max(kids.at(-1).right - end, ...kids.slice(1).map((r, i) => kids[i].right - r.left))),
    pct: on(pct) ? pct.textContent : '', mark: on(m?.querySelector('.mt > .acct-mark')), bar: wide(m?.querySelector('.mt:first-child > .mt-bar')), pill: on(m?.querySelector('.mt-pill')), other: on(m?.querySelector('.mt-o')), otherBar: wide(m?.querySelector('.mt-o > .mt-bar')) };
}))()`;
/** The narrowest header, by number of tabs, at which custom/07-focus still wrote the names of the tabs behind: 240px each, shrinking 8 to 1, letters from 88px. */
const NAMED_BEFORE = (tabs: number) => 235 + 221 + 90 * (tabs - 1);
const whole = (h: Head) => /^\d+%$/.test(h.pct) && h.over <= 1 && h.pad >= 28 && (h.named || (!h.bar && !h.otherBar && (h.tabs > 3 || h.w < NAMED_BEFORE(h.tabs)))) && (h.bar || !h.otherBar);
const headsAt = async (d: D, app: App, w: number, height = 700) => {
  await app.page.send('Emulation.setDeviceMetricsOverride', { width: w, height, deviceScaleFactor: 1, mobile: false });
  await sleep(120);
  return (await d.js<Head[]>(HEADS)).filter((h) => h.pct || h.tabs);
};
await run('meters', '1440x900', async (d, app) => {
  for (const [w, h] of [[1440, 900], [1100, 700], [930, 640]] as const) {
    const heads = await headsAt(d, app, w, h);
    check(`four windows at ${w}x${h}: percents whole, no overflow, names as before`, heads.length === 4 && heads.every(whole) && heads.every((x) => x.tab === 'name'), heads.map((x) => `${x.w}px ${x.tabs} tabs ${x.named ? 'names' : 'letters'} ${x.pct}${x.bar ? ' bar' : ''}${x.pill ? ' Compact' : ''}${x.other ? ' other' : ''}`));
    if (w === 1440) check('at 1440 every tab behind has its name', heads.every((x) => x.named));
    await shot(app, `meters-${w}`);
  }
  await d.click(await own(d, ATLAS), 1, 60);
  await sleep(350);
  const r = await d.js<number[]>(`(() => { const r = ${POP}.getBoundingClientRect(); return [r.left, r.top, innerWidth - r.right, innerHeight - r.bottom].map(Math.round); })()`);
  check('at 930 the popover is all in the window, with the AI the header has no room for', r.every((v) => v >= 7) && (await pop(d))?.length === 2, { r, pop: await pop(d) });
  await shot(app, 'pop-930');
});
/** Every header at every width, from where all bars show to the smallest app. */
const sweep = async (d: D, app: App, what: string, wide = false) => {
  const bad: string[] = [];
  let n = 0;
  let bars = false;
  for (let w = wide ? 3300 : 2700; w >= 900; w -= 30) {
    const heads = (await headsAt(d, app, w)).filter((x) => x.pct);
    if (!n) bars = heads.every((h) => h.bar && (h.otherBar || !h.other));
    for (const h of heads) {
      n++;
      if (!whole(h) || (h.bar && h.tab !== 'name')) bad.push(`${w}: ${JSON.stringify(h)}`);
    }
  }
  check(`${what}, down to 900px: no name goes while a bar shows${wide ? '' : ', or sooner than before the meters'}`, bars && !bad.length && n > 55, bad.length ? bad.slice(0, 6) : { headers: n, bars });
};
for (const view of ['meters-split', 'meters', 'tabs-grid', 'wrapup']) await run(view, '1440x900', (d, app) => sweep(d, app, view));
await run('meters-split', '1440x900', async (d, app) => {
  await d.click(await d.inside(NOTES, '.pnx-pad'));
  for (const [i, more] of ['KB layout pass', 'Lunch menu sync', 'QSR demo polish'].entries()) {
    await d.click((await d.at(`[...document.querySelectorAll('.sb-tile')].find((r) => r.getAttribute('aria-label').includes('${more}'))`))!);
    await sleep(400);
    await d.click((await d.at(`[...document.querySelectorAll('.pane.active .wt-name')].find((b) => b.title.includes(${JSON.stringify(NOTES)}))`))!);
    await sleep(400);
    await sweep(d, app, `${i + 4} tabs in one window (${(await stack(d, NOTES)).length})`, true);
    await app.page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
  }
});

await run('meters', '1440x900', async (d, app) => {
  const before = await d.boxes();
  const goOn = async (name: string, on: string) => {
    await d.click(await d.inside(name, '.pc-acct'), 1, 60);
    await sleep(300);
    await d.click((await d.at(`[...document.querySelectorAll('.chip-menu [role="option"]')].find((o) => o.textContent.includes('${on}'))`))!);
  };
  const spot = (id: string) => d.js<string>(`(() => { const r = document.querySelector('.pane[data-pane="${id}"]:not([inert])')?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height].map(Math.round).join() : ''; })()`);
  const made = (id: string) => main<string>(app, `globalThis.__lanes?.lanes.find((l) => l.continues === ${JSON.stringify(id)})?.id ?? ''`);
  await d.click(await d.inside(NOTES, '.pnx-pad'));
  await sleep(300);
  const notes = await idOf(d, NOTES);
  const atlas = await idOf(d, ATLAS);
  const place = await spot(notes);
  await goOn(NOTES, 'Codex');
  await until('the new session', () => made(notes));
  const first = await made(notes);
  await until('it is in view', () => spot(first));
  check('Continue on another agent: the new session is in view in the window of the one it continues, a tab beside it', (await spot(first)) === place && (await d.js<string>(`document.querySelector('.pane.active').dataset.pane`)) === first && (await stack(d, NOTES)).length === 2 && Object.keys(await d.boxes()).length === Object.keys(before).length, { from: notes, made: first, place });
  await shot(app, 'continued');
  // The focus moves on before the window hears of the new session: main's last word is the other window.
  await main(app, `__hold = true`);
  await goOn(NOTES, 'Antigravity');
  await until('the second one', () => made(first));
  const second = await made(first);
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await until('main has the other focus', () => main(app, `globalThis.__lanes.focused === ${JSON.stringify(atlas)}`));
  const unseen = !(await spot(second));
  await main(app, `__free()`);
  await until('it is in view', () => spot(second));
  check('and with another window focused by then: in view there all the same, the focus stays', unseen && (await spot(second)) === place && (await d.active()) === ATLAS && (await stack(d, ATLAS)).length === 2, { made: second, place: await spot(second) });
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
