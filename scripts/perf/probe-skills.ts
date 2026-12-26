// The '/' sheet and the Skills key (ADR 0050), with real key and mouse input in demo runs.
//   npx electron-vite build && npx tsx scripts/perf/probe-skills.ts
// Prints PASS / FAIL per check. What would be sent is read as it reaches main; nothing is sent to a model.
import { sleep } from './cdp';
import { driver } from './driver';
import { launch, type App } from './launch';

let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === '' ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
};
type D = ReturnType<typeof driver>;
const run = async (view: string, size: string, fn: (d: D, app: App) => Promise<void>) => {
  console.log(`\n== ${view} ${size}`);
  const app = await launch({ env: { QUILL_VIEW: view, QUILL_SNAP_SIZE: size }, seedAccounts: false, openRepo: false });
  try {
    const [width, height] = size.split('x').map(Number);
    await app.page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await sleep(3000);
    await app.main.eval(`(() => { globalThis.__heard = []; __perfElectron.ipcMain.on('send', (_e, ...a) => globalThis.__heard.push(a.slice(0, 2))); return true; })()`, { commandLineAPI: true });
    await fn(driver(app), app);
  } catch (e) {
    check(`${view} ${size} ran to its end`, false, String(e));
  } finally {
    await app.stop();
  }
};
const heard = (app: App) => app.main.eval<string[][]>('globalThis.__heard.splice(0)', { commandLineAPI: true });

const [REACH, ATLAS, NOTES, CHAT] = ['phase 2 copy', 'Atlas checkout flow', 'Release notes', 'renderers demo'];
type Sheet = { browse: boolean; inside: boolean; box: number[]; heads: string[]; tags: number; rows: string[]; picked: string; seen: boolean; caret: boolean } | null;
/** seen: the picked row is whole inside the list. */
const sheet = (d: D) =>
  d.js<Sheet>(`(() => {
    const s = document.querySelector('.sc-sheet'); if (!s) return null;
    const r = s.getBoundingClientRect(), l = s.querySelector('.sc-list').getBoundingClientRect(), p = s.querySelector('.sc-sel'), q = p?.getBoundingClientRect();
    const name = (e) => e.querySelector('.sc-name').firstChild.textContent + [...e.querySelector('.sc-name').childNodes].slice(1).filter((n) => n.className !== 'sc-arg').map((n) => n.textContent).join('');
    return {
      browse: s.classList.contains('sc-browse'), inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.height > 120,
      box: [r.left, r.top, r.width, r.height].map(Math.round), heads: [...s.querySelectorAll('.sc-head')].map((e) => e.textContent), tags: s.querySelectorAll('.sc-src').length,
      rows: [...s.querySelectorAll('.sc-row')].map(name), picked: p ? name(p) : '', seen: !!q && q.top >= l.top - 1 && q.bottom <= l.bottom + 1,
      caret: !!document.activeElement?.closest('.sc-find'),
    };
  })()`);
const skillsKey = async (d: D) => (await d.at(`document.querySelector('.sb-skills')`))!;
const open = async (d: D) => {
  await d.click(await skillsKey(d));
  await sleep(350);
  return sheet(d);
};
const clear = (d: D, name: string) => d.js(`(() => { const t = ${d.P(name)}.querySelector('.composer textarea'); t.focus(); t.select(); document.execCommand('delete'); })()`);

await run('slash-grid', '1440x900', async (d, app) => {
  await clear(d, REACH); // not Esc: '/' dismissed stays dismissed for that very draft

  await d.type('/');
  await sleep(100);
  let s = await sheet(d);
  check("'/' opens the menu: grouped, the caret stays in the prompt", !!s && !s.browse && s.heads.join() === 'Your skills,Project skills,Plugins,Other skills,Workflows,MCP,Preamp,Built-in' && s.tags === 0 && (await d.focusIn(REACH)), s);
  const order = s!.rows;
  await d.key('ArrowDown');
  await d.key('ArrowDown');
  await d.key('ArrowDown');
  s = await sheet(d);
  check('Down goes row by row, over a heading', s!.picked === order[3], [s!.picked, order.slice(0, 5)]);
  for (let i = 0; i < 4; i++) await d.key('ArrowUp');
  s = await sheet(d);
  check('Up from the first row is the last one, in view', s!.picked === order.at(-1) && s!.seen, s);
  await d.type('comp');
  await sleep(60);
  s = await sheet(d);
  check('typing ranks one flat list, with where each comes from on its row', s!.picked === '/compact' && !s!.heads.length && s!.tags === s!.rows.length, s);
  await d.key('Tab');
  await sleep(60);
  check('Tab completes', (await d.value(REACH)) === '/compact ' && !(await sheet(d)), await d.value(REACH));
  await clear(d, REACH);
  await d.type('/comp');
  await d.key('Escape');
  await sleep(60);
  check('Esc closes it, the draft stays', (await d.value(REACH)) === '/comp' && !(await sheet(d)) && (await d.focusIn(REACH)), [await d.value(REACH), await d.active(), await sheet(d), await d.js(`document.activeElement?.outerHTML.slice(0, 160) + document.body.innerText.slice(-300)`)]);
  await clear(d, REACH);
  await heard(app);
  await d.type('/simplify');
  await d.key('Enter');
  await sleep(100);
  const sent = await heard(app);
  check('Enter runs it', sent.length === 1 && sent[0][1] === '/simplify' && (await d.value(REACH)) === '', sent);

  s = await open(d);
  check('the Skills key: the taller sheet, the caret in its search, the run command under Recent', !!s?.browse && s.caret && s.inside && s.heads[0] === 'Recent in this session' && s.picked === '/simplify' && s.box[3] > 600, s);
  await d.type('chart');
  await sleep(60);
  s = await sheet(d);
  check('typing filters there', s!.rows.slice(0, 2).join() === '/charts:sketch,/charts:palette' && (await d.value(REACH)) === '', s);
  await d.key('ArrowDown');
  await d.key('Enter');
  await sleep(80);
  check('Down, Enter: the command is in the prompt with the caret, nothing is sent', (await d.value(REACH)) === '/charts:palette ' && (await d.focusIn(REACH)) && !(await sheet(d)) && !(await heard(app)).length, await d.value(REACH));
  await d.type('sales data');
  check('and typing goes on behind it', (await d.value(REACH)) === '/charts:palette sales data', await d.value(REACH));
  await open(d);
  await d.type('meeting');
  await d.key('Enter');
  await sleep(80);
  check('another pick takes the place of the command, the words stay', (await d.value(REACH)) === '/meeting-notes sales data', await d.value(REACH));
  await clear(d, REACH);
  await d.type('fix the header');
  await open(d);
  await d.key('Escape');
  await sleep(80);
  await d.type('s');
  check('Esc: the caret is back in the prompt, the draft as it was', (await d.value(REACH)) === 'fix the headers' && !(await sheet(d)), await d.value(REACH));
  await open(d);
  await d.type('zzzz');
  await d.key('ArrowDown');
  await d.key('Enter');
  s = await sheet(d);
  check('no match: it says so, and Enter does nothing', !!s?.browse && !s.rows.length && (await d.js<string>(`document.querySelector('.sc-none').textContent`)) === 'Nothing matches "zzzz".', s);
  await d.click(await skillsKey(d));
  await sleep(200);
  check('the key again closes it', !(await sheet(d)) && (await d.focusIn(REACH)));
  await open(d);
  await d.type('meeting');
  await d.click((await d.at(`document.querySelector('.sc-row')`))!);
  await sleep(80);
  check('a click on a row: in front of a draft that has no command', (await d.value(REACH)) === '/meeting-notes fix the headers' && !(await heard(app)).length, await d.value(REACH));
  await clear(d, REACH);
  await open(d);
  await d.click(await d.inside(CHAT, '.lane-head'));
  await sleep(400);
  check('another window takes the focus: it closes', !(await sheet(d)) && (await d.active()).includes(CHAT), await d.active());
  s = await open(d);
  check("the key goes with the focus: that session's own list, without the other's skills", !!s?.browse && s.caret && !s.rows.includes('/meeting-notes') && s.rows.includes('/clear'), s?.rows);
  await d.key('Escape');

  // A window without the keyboard, by name.
  const id = await d.js<string>(`${d.P(REACH)}.dataset.pane`);
  await d.js(`window.dispatchEvent(new CustomEvent('quill:browse-commands', { detail: ${JSON.stringify(id)} }))`);
  await sleep(700);
  s = await sheet(d);
  check('asked of a window without the keyboard: it gets the focus first', (await d.active()).includes(REACH) && !!s?.browse && s.caret && s.inside, [await d.active(), s]);
  await d.type('seed');
  await d.key('Enter');
  await sleep(80);
  check('and the pick lands in its prompt', (await d.value(REACH)) === '/seed-store ' && (await d.focusIn(REACH)), await d.value(REACH));
  await clear(d, REACH);

  // From the palette and from More, which give the keyboard back as they close.
  await d.key('ctrl+k');
  await sleep(250);
  await d.type('skills and');
  await d.key('Enter');
  await sleep(500);
  s = await sheet(d);
  check('from the command palette', !!s?.browse && s.caret, s);
  await d.key('Escape');
  await d.click((await d.at(`document.querySelector('.rl-menu')`))!);
  await sleep(250);
  await d.click((await d.at(`[...document.querySelectorAll('.mbar-title')].find((e) => e.textContent.startsWith('Skills'))`))!);
  await sleep(500);
  s = await sheet(d);
  check('from More', !!s?.browse && s.caret, s);
  await d.key('Escape');
});

for (const size of ['1440x900', '1100x700', '930x640'])
  await run('slash-grid', size, async (d) => {
    for (const name of [REACH, ATLAS, NOTES, CHAT]) {
      await d.key(`ctrl+${await d.nth(name)}`);
      await sleep(400);
      await clear(d, name);
      await d.type('/');
      await sleep(100);
      let s = await sheet(d);
      check(`${name}: the menu is inside the app window and clear of the prompt`, !!s?.inside && (await d.js<boolean>(`(() => { const a = document.querySelector('.sc-sheet').getBoundingClientRect(), b = document.querySelector('.sc-sheet').parentElement.getBoundingClientRect(); return a.bottom <= b.top || a.top >= b.bottom; })()`)), s);
      let lost = 0;
      for (let i = 0; i < 14; i++) {
        await d.key('ArrowDown');
        if (!(await sheet(d))!.seen) lost++;
      }
      check(`${name}: the picked row stays in view on the way down`, !lost, lost);
      await clear(d, name);
      s = await open(d);
      check(`${name}: browsing too`, !!s?.browse && s.inside && s.caret, s);
      await d.key('Escape');
    }
    // Focus mode: the window of the last one is the large one.
    await d.key('ctrl+shift+m');
    await sleep(500);
    await d.type('/');
    await sleep(100);
    let s = await sheet(d);
    check("focus mode's large window", !!s?.inside, s);
    await clear(d, CHAT);
    s = await open(d);
    check('and browsing there; Esc leaves the mode on', !!s?.inside && s.caret, s);
    await d.key('Escape');
    await sleep(100);
    check('Esc closed the sheet only', !(await sheet(d)) && (await d.js<boolean>(`!!document.querySelector('.pane.carded')`)));
  });

for (const size of ['1440x900', '930x640'])
  await run('blank', size, async (d) => {
    const s = await open(d);
    check('the start screen has a prompt: the sheet opens there', !!s?.browse && s.inside && s.caret, s);
    await d.type('memory');
    await d.key('Enter');
    await sleep(100);
    check('and fills it', (await d.js<string>(`document.querySelector('.pane.active .composer textarea').value`)) === '/memory ');
  });

await run('codex', '1440x900', async (d) => {
  const s = await open(d);
  check("a Codex session: its skills and what the app can run there, no Claude-only command", !!s?.browse && s.heads.join() === 'Skills,Preamp,Built-in' && s.rows.includes('/copywriting') && !s.rows.includes('/permissions') && !s.rows.includes('/fast'), s);
});

await run('main', '1440x900', async (d) => {
  await d.click(await skillsKey(d));
  await sleep(300);
  check('a session with a box up: no sheet, and it says why', !(await sheet(d)) && (await d.js<string>(`document.body.innerText`)).includes('Answer the box in the chat first'));
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
