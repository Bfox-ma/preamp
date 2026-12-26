// Focus mode and windows without the keyboard (ADR 0047), with real key and mouse input in demo runs.
//   npx electron-vite build && npx tsx scripts/perf/probe-windows.ts [--motion <outDir>] [--app <dir>] [--only <n,n>]
// Prints PASS / FAIL per check; --motion also writes frames of the two transitions as PNGs.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp';
import { launch, type App } from './launch';

const args = process.argv.slice(2);
const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const motionDir = opt('--motion');
/** --app <dir>: another build, to see what a check says of it. */
const appPath = opt('--app');
let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
};

const KEYS: Record<string, [string, number]> = { ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40], Tab: ['Tab', 9], Escape: ['Escape', 27], Enter: ['Enter', 13], Delete: ['Delete', 46], ' ': ['Space', 32] };
const MOD = { alt: 1, ctrl: 2, shift: 8 } as const;

/** A session's name without the emoji it may open with. */
const NAME = `(e) => (e?.getAttribute('aria-label') ?? '').replace(/^[^\\w]+ /, '')`;

function driver(app: App) {
  const { page } = app;
  const js = <T = any>(x: string) => page.eval<T>(x);
  /** 'ctrl+shift+m', 'Escape', 'a'. */
  const key = async (combo: string) => {
    const parts = combo.length === 1 ? [combo] : combo.split('+');
    const k = parts.pop()!;
    const modifiers = parts.reduce((n, m) => n | MOD[m as keyof typeof MOD], 0);
    const [code, vk] = KEYS[k] ?? [/\d/.test(k) ? `Digit${k}` : /[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : k === '`' ? 'Backquote' : k, k === '`' ? 192 : k.toUpperCase().charCodeAt(0)];
    const base = { modifiers, key: modifiers & 8 && k.length === 1 ? k.toUpperCase() : k, code, windowsVirtualKeyCode: vk };
    const text = modifiers & 3 ? undefined : k === 'Enter' ? '\r' : k.length === 1 ? k : undefined;
    if (modifiers & 2) await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, modifiers: 2 });
    await page.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text && { text }) });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    if (modifiers & 2) await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17 });
  };
  const type = async (t: string) => { for (const c of t) await key(c); };
  const mouse = (t: string, x: number, y: number, more: object = {}) => page.send('Input.dispatchMouseEvent', { type: t, x, y, button: 'left', buttons: t === 'mouseReleased' ? 0 : 1, clickCount: 1, ...more });
  /** hold: how long a hand keeps the button down. */
  const click = async (p: { x: number; y: number }, n = 1, hold = 0, modifiers = 0) => {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
    for (let i = 1; i <= n; i++) {
      await mouse('mousePressed', p.x, p.y, { clickCount: i, modifiers });
      if (hold) await sleep(hold);
      await mouse('mouseReleased', p.x, p.y, { clickCount: i, modifiers });
    }
  };
  const P = (name: string) => `[...document.querySelectorAll('.pane[data-pane]:not([inert])')].find((p) => p.getAttribute('aria-label').includes(${JSON.stringify(name)}))`;
  const at = (expr: string) => js<{ x: number; y: number } | null>(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const inside = async (name: string, sel: string, text?: string) => {
    const p = await at(`[...${P(name)}.querySelectorAll(${JSON.stringify(sel)})].find((e) => { const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return hit && e.contains(hit) ${text ? `&& e.textContent.includes(${JSON.stringify(text)})` : ''}; })`);
    if (!p) throw new Error(`${await js(`(() => { const e = ${P(name)}?.querySelector(${JSON.stringify(sel)}); if (!e) return 'absent'; const r = e.getBoundingClientRect(); return JSON.stringify(r) + ' under ' + document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.outerHTML.slice(0, 200); })()`)}: nothing at ${name} ${sel} ${text ?? ''}`);
    return p;
  };
  const value = (name: string) => js<string>(`${P(name)}.querySelector('.composer textarea')?.value ?? null`);
  const active = () => js<string>(`(${NAME})(document.querySelector('.pane.active'))`);
  const focusIn = (name: string) => js<boolean>(`(() => { const a = document.activeElement; return a?.matches('.composer textarea') && ${P(name)}.contains(a); })()`);
  /** The Ctrl number of a session. */
  const nth = (name: string) => js<number>(`[...document.querySelectorAll('.sb-tile, .rl-row')].findIndex((r) => r.getAttribute('aria-label').includes(${JSON.stringify(name)})) + 1`);
  const boxes = () => js<Record<string, number[]>>(`(() => { const g = document.querySelector('.pnx-grid').getBoundingClientRect(); return Object.fromEntries([...document.querySelectorAll('.pane[data-pane]:not([inert])')].map((p) => { const r = p.getBoundingClientRect(); return [(${NAME})(p), [r.left - g.left, r.top - g.top, r.width, r.height].map((v) => +v.toFixed(1))]; })); })()`);
  const share = async (name: string) => {
    const [x, y, w, h] = (await boxes())[name]!;
    const g = await js<number[]>(`(() => { const r = document.querySelector('.pnx-grid').getBoundingClientRect(); return [r.width, r.height]; })()`);
    return { left: x < 5, top: y < 5, w: +((w + 4) / g[0]).toFixed(3), h: +((h + 4) / g[1]).toFixed(3) };
  };
  return { page, js, key, type, mouse, click, P, at, inside, value, active, focusIn, nth, boxes, share };
}

/** --only 1,3: those runs alone, in the order below. */
const only = opt('--only')?.split(',').map(Number);
let nthRun = 0;
const run = async (view: string, fn: (d: ReturnType<typeof driver>, app: App) => Promise<void>, size = '1440x900') => {
  if (only && !only.includes(++nthRun)) return;
  console.log(`\n== ${view} ${size}`);
  const app = await launch({ appPath, env: { QUILL_VIEW: view, QUILL_SNAP_SIZE: size }, seedAccounts: false, openRepo: false });
  try {
    await sleep(3000);
    // Answers a demo ignores: counted as they reach main.
    await app.main.eval(`(() => { globalThis.__answers = []; __perfElectron.ipcMain.on('respond', (_e, ...a) => globalThis.__answers.push(a)); return true; })()`, { commandLineAPI: true });
    await fn(driver(app), app);
  } catch (e) {
    check(`${view} ran to its end`, false, String(e));
  } finally {
    await app.stop();
  }
};
const answers = (app: App) => app.main.eval<unknown[][]>('globalThis.__answers', { commandLineAPI: true });

const NOTES = 'Release notes';
const ATLAS = 'Atlas checkout flow';
const REACH = 'Reach phase 2 copy';
const LONG = 'Chat renderers demo';

await run('quiet', async (d, app) => {
  const folded = () => d.js<Record<string, number>>(`Object.fromEntries([...document.querySelectorAll('.pane[data-pane]:not([inert])')].map((p) => [(${NAME})(p), Math.round(p.querySelector('.dock-fold')?.getBoundingClientRect().height ?? -1)]))`);
  const f0 = await folded();
  check('only the focused window has a prompt', f0[ATLAS]! > 60 && [NOTES, REACH, LONG].every((n) => f0[n] === 0), f0);

  // 1. The first character after one click, with a hand's press and without.
  await d.click(await d.inside(NOTES, '.reply .md p'));
  await d.type('hi');
  check('1 click, then type at once', (await d.value(NOTES)) === 'hi', await d.value(NOTES));
  await d.click(await d.at(`document.querySelector('.pane.active .plate')`));
  await d.click(await d.inside(LONG, '.transcript.tx-rows'), 1, 90);
  await d.type('go');
  check('1 click held 90 ms, then type at once', (await d.value(LONG)) === 'go', await d.value(LONG));

  // 2. Keys.
  await d.key('alt+ArrowUp');
  await d.type('a');
  check('2 Alt+Up, then type', (await d.value(ATLAS)) === 'a' && (await d.active()) === ATLAS, await d.active());
  await d.key(`ctrl+${await d.nth(NOTES)}`);
  await d.type('j');
  check('2 Ctrl+number, then type', (await d.value(NOTES)) === 'hij', await d.value(NOTES));
  const before = await d.active();
  await d.key('ctrl+Tab');
  await sleep(400);
  const now = await d.active();
  await d.type('t');
  check('2 Ctrl+Tab, then type', now !== before && (await d.value(now))?.endsWith('t') === true, { now, value: await d.value(now) });
  check('2 a new tab from Ctrl+Tab keeps the four windows', Object.keys(await d.boxes()).length === 4);

  // 3. A draft, its caret and its mark.
  await d.key(`ctrl+${await d.nth(NOTES)}`);
  for (let i = 0; i < 2; i++) await d.key('ArrowLeft');
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(300);
  const mark = await d.js(`(() => { const p = ${d.P(NOTES)}, m = p.querySelector('.qw-mark'), r = m?.getBoundingClientRect(), q = p.getBoundingClientRect(); return m && { title: m.title, w: r.width, h: r.height, right: q.right - r.right, bottom: q.bottom - r.bottom, n: document.querySelectorAll('.qw-mark').length }; })()`);
  check('3 the pencil while unfocused', mark?.title === 'Draft: hij' && Math.abs(mark.right - 12) < 1 && Math.abs(mark.bottom - 12) < 1, mark);
  await d.click(await d.inside(NOTES, '.qw-mark'));
  await sleep(300);
  const back = await d.js(`(() => { const t = ${d.P(NOTES)}.querySelector('.composer textarea'); return [t.value, t.selectionStart, document.activeElement === t]; })()`);
  check('3 the mark focuses it; text and caret as left', JSON.stringify(back) === '["hij",1,true]', back);
  await d.type('X');
  check('3 typing goes on at the caret', (await d.value(NOTES)) === 'hXij', await d.value(NOTES));

  // 5. Reading position. The long one at its end, then scrolled up.
  const LINE = (n: string) => `(() => { const el = ${d.P(n)}.querySelector('.transcript.tx-rows'), r = el.getBoundingClientRect(), last = [...el.children].filter((c) => c.getBoundingClientRect().height && c.className !== 'cols-probe').at(-1).getBoundingClientRect(); return { gap: +(r.bottom - last.bottom).toFixed(1), end: +(el.scrollHeight - el.scrollTop - el.clientHeight).toFixed(1), top: +(el.scrollTop).toFixed(1), h: +r.height.toFixed(1) }; })()`;
  // Read by a ResizeObserver made after the app's own: what that frame paints, with the end put back in view. Outside a
  // frame Chrome moves the animation clock on, so a read there is of no frame at all.
  const track = async (n: string, act: () => Promise<void>) => {
    await d.js(`(() => { window.__t = []; const el = ${d.P(n)}.querySelector('.transcript.tx-rows'); window.__ro?.disconnect(); (window.__ro = new ResizeObserver(() => window.__t.push(${LINE(n)}))).observe(el); return 1; })()`);
    await act();
    await sleep(600);
    return d.js<{ gap: number; end: number; top: number; h: number }[]>('window.__t');
  };
  const spread = (v: number[]) => +(Math.max(...v) - Math.min(...v)).toFixed(1);
  for (const [word, go] of [['focus', LONG], ['blur', ATLAS]] as const) {
    const n = await d.nth(go);
    const t = await track(LONG, () => d.key(`ctrl+${n}`));
    check(`5 at the end, ${word}: the last line keeps its place over the foot`, spread(t.map((x) => x.gap)) <= 1 && t.every((x) => x.end <= 1), { gap: spread(t.map((x) => x.gap)), heights: t.map((x) => `${x.h}/${x.gap}/${x.end}`).join(' ') });
  }
  await d.js(`(() => { const el = ${d.P(LONG)}.querySelector('.transcript.tx-rows'); el.scrollTop = 300; return 1; })()`);
  await sleep(200);
  for (const [word, go] of [['focus', LONG], ['blur', ATLAS]] as const) {
    const n = await d.nth(go);
    const t = await track(LONG, () => d.key(`ctrl+${n}`));
    check(`5 scrolled up, ${word}: the top line stays`, spread(t.map((x) => x.top)) === 0, { scrollTop: spread(t.map((x) => x.top)), at: t[0]!.top });
  }
  // The dock must not be left scrolled by typing while it rose.
  await d.key(`ctrl+${await d.nth(LONG)}`);
  await d.type('quick');
  await sleep(350);
  const drift = await d.js<number[]>(`(() => { const out = []; for (let e = document.activeElement; e; e = e.parentElement) if (e.scrollTop) out.push(e.className + ' ' + e.scrollTop); return out; })()`);
  check('5 typing while it rises leaves nothing scrolled', drift.length === 0 && (await d.value(LONG)).endsWith('quick'), drift);

  // 4. The click that focuses still does its thing.
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await d.js(`(() => { const el = ${d.P(LONG)}.querySelector('.transcript.tx-rows'); el.scrollTop = el.scrollHeight; return 1; })()`);
  await sleep(300);
  const pick = await d.inside(LONG, 'button', 'Timeline');
  const cls = `[...${d.P(LONG)}.querySelectorAll('button')].find((b) => b.textContent.includes('Timeline')).outerHTML`;
  const was = await d.js<string>(cls);
  await d.click(pick, 1, 90);
  await sleep(300);
  check('4 a button in an unfocused window, held 90 ms', (await d.js<string>(cls)) !== was && (await d.active()) === LONG);
  check('4 and the caret is in that prompt', await d.focusIn(LONG));
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(250);
  const link = await d.js<string>(`(() => { const a = [...${d.P(LONG)}.querySelectorAll('.transcript *')].findLast((x) => /^\\S*App\\.tsx:120$/.test(x.textContent)); a?.scrollIntoView({ block: 'center' }); return a?.outerHTML.slice(0, 120) ?? ''; })()`);
  await sleep(200);
  if (link) {
    await d.click((await d.at(`[...${d.P(LONG)}.querySelectorAll('.transcript *')].findLast((x) => /^\\S*App\\.tsx:120$/.test(x.textContent))`))!, 1, 90, MOD.ctrl);
    await sleep(500);
    // The demo's file is not on disk: the answer to the click is a title that says so.
    check('4 Ctrl+click on a file name in an unfocused window is heard', await d.js<boolean>(`[...${d.P(LONG)}.querySelectorAll('.path-code')].some((e) => e.title === 'No such file')`));
  } else check('4 a file link was found', false);
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(300);
  check('6 the box of an unfocused window is shown, with its hint', await d.js<boolean>(`!!${d.P(REACH)}.querySelector('.pcard')?.checkVisibility() && /to answer here/.test(${d.P(REACH)}.querySelector('.pnx-wait-hint')?.textContent)`));
  await d.js(`(() => { const el = ${d.P(REACH)}.querySelector('.transcript.tx-rows'); el.scrollTop = el.scrollHeight; return 1; })()`); // the demo opens it at its recap
  await sleep(200);
  await d.click(await d.inside(REACH, '.pcard .cmenu-row', 'Yes'), 1, 90);
  await sleep(200);
  let got = await answers(app);
  check('4 / 6 an approval option in an unfocused window, by mouse', got.length === 1 && (got[0]![2] as any).behavior === 'allow', got);
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(200);
  await d.key('alt+ArrowLeft'); // past Ctrl+9 in the demo's order
  await sleep(600);
  await d.key('1');
  await sleep(200);
  got = await answers(app);
  check('6 and by keyboard: Alt+Left, 1', got.length === 2, got.length);

  // 10. Tab.
  await d.key(`ctrl+${await d.nth(NOTES)}`);
  await sleep(250);
  const seen: string[] = [];
  let bad = 0;
  for (let i = 0; i < 90; i++) {
    await d.key('Tab');
    const x = await d.js<[string, boolean]>(`(() => { const a = document.activeElement; const f = a.closest('.dock-fold'); return [(a.closest('.pane')?.getAttribute('aria-label') ?? '-') + ' ' + a.tagName + '.' + a.className.toString().slice(0, 20), !!a.closest('[inert]') || !a.checkVisibility() || (!!f && f.classList.contains('folded') && !a.closest('.pane').classList.contains('active'))]; })()`);
    seen.push(x[0]);
    if (x[1]) bad++;
  }
  check('10 Tab, 90 times: never in a hidden prompt or pane', bad === 0, `${new Set(seen).size} stops`);

  // From the sidebar.
  await d.key(`ctrl+${await d.nth(LONG)}`);
  await d.click((await d.at(`[...document.querySelectorAll('.sb-tile')].find((r) => r.getAttribute('aria-label').includes(${JSON.stringify(NOTES)}))`))!);
  await sleep(300);
  check('a click in the sidebar puts the caret in that prompt', await d.focusIn(NOTES));

  // 11. Ten changes in a second, by keys and by clicks.
  const four = [ATLAS, NOTES, LONG, REACH];
  const ns = await Promise.all(four.map((n) => d.nth(n)));
  // Through the waiting one too: its box takes the keyboard a frame late.
  for (const k of [`ctrl+${ns[0]}`, 'alt+ArrowLeft', `ctrl+${ns[2]}`, `ctrl+${ns[1]}`, `ctrl+${ns[0]}`, 'alt+ArrowLeft', 'alt+ArrowDown', 'alt+ArrowRight', `ctrl+${ns[0]}`, 'alt+ArrowLeft']) { await d.key(k); await sleep(60); }
  await d.key(`ctrl+${ns[1]}`);
  await sleep(500);
  const state = () => d.js(`(() => { const ps = [...document.querySelectorAll('.pane[data-pane]:not([inert])')]; return { active: ps.filter((p) => p.classList.contains('active')).map(${NAME}), open: ps.filter((p) => p.querySelector('.dock-fold').getBoundingClientRect().height > 20).map(${NAME}), still: ps.filter((p) => p.classList.contains('still')).length, keys: document.activeElement.className || document.activeElement.tagName, moving: document.querySelectorAll('[data-moving]').length }; })()`);
  let st = await state();
  check('11 eleven in a second by key: one prompt, in the last one', st.active.join() === NOTES && st.open.join() === NOTES && st.still === 3 && !st.moving && (await d.focusIn(NOTES)), st);
  for (let i = 0; i < 10; i++) await d.click(await d.inside(four[(i * 3) % 3]!, '.pnx-pad'), 1, 30);
  await d.click(await d.inside(ATLAS, '.pnx-pad'));
  await sleep(500);
  st = await state();
  check('11 the same by clicks', st.active.length === 1 && st.open.join() === st.active.join() && st.still === 3 && !st.moving, st);
});

await run('quiet', async (d, app) => {
  // 8. A split of your own, focus mode on each quadrant, and back.
  const drag = async (sel: string, dx: number, dy: number) => {
    const p = (await d.at(`document.querySelector('${sel}')`))!;
    await d.mouse('mousePressed', p.x, p.y);
    for (let i = 1; i <= 5; i++) await d.mouse('mouseMoved', p.x + (dx * i) / 5, p.y + (dy * i) / 5);
    await d.mouse('mouseReleased', p.x + dx, p.y + dy);
  };
  await drag('.pnx-divider.v', -137, 0);
  await drag('.pnx-divider.h', 0, 83);
  await sleep(200);
  const mine = await d.boxes();
  const stored = await d.js<string>(`localStorage.getItem('quill.paneSplit')`);
  // 7. The header.
  for (const [name, w, h] of [[REACH, 0.66, 0.68], [ATLAS, 0.66, 0.68], [NOTES, 0.66, 0.68], [LONG, 0.66, 0.68]] as const) {
    await d.click(await d.inside(name, '.pnx-pad'), 2, 30);
    await sleep(500);
    const s = await d.share(name);
    const cards = await d.js<number>(`document.querySelectorAll('.pane.carded .pcd').length`);
    check(`7 / 8 double-click on ${name}'s header: two thirds, three cards`, Math.abs(s.w - w) < 0.012 && Math.abs(s.h - h) < 0.015 && cards === 3 && (await d.active()) === name, { ...s, cards });
    if (name !== REACH) check('8 the caret is in its prompt', await d.focusIn(name));
    check('8 no dividers', (await d.js<number>(`document.querySelectorAll('.pnx-divider').length`)) === 0);
    await d.click(await d.inside(name, '.pnx-pad'), 2, 30);
    await sleep(500);
    const now = await d.boxes();
    check('8 again: your split to the pixel', JSON.stringify(now) === JSON.stringify(mine) && (await d.js<string>(`localStorage.getItem('quill.paneSplit')`)) === stored, now[REACH]);
  }
  const large = () => d.js<string>(`document.querySelector('.pane.active:not(.carded)') && document.querySelector('.pcd') ? (${NAME})(document.querySelector('.pane.active')) : ''`);
  await d.click(await d.inside(NOTES, '.wt-tab.on .wt-text'), 2, 30);
  await sleep(300);
  check('7 double-click on the tab in view renames, and nothing grows', (await d.js<boolean>(`!!document.querySelector('.head-rename')`)) && !(await large()));
  await d.key('Escape');
  await d.click(await d.inside(NOTES, '.pnx-head .tabs button', 'Changes'), 2, 30);
  await sleep(300);
  check('7 double-click on a view button does only that', !(await large()) && (await d.js<boolean>(`${d.P(NOTES)}.querySelector('[data-tab="changes"]').getAttribute('aria-selected') === 'true'`)));
  await d.key('alt+1');
  await sleep(200);

  // The other ways in and out.
  await d.key('ctrl+shift+m');
  await sleep(400);
  check('Ctrl+Shift+M: on', (await large()) === NOTES);
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(400);
  check('focus moves, and the large place with it', (await large()) === ATLAS);
  await d.click(await d.inside(NOTES, '.pcd-body'), 1, 60);
  await d.type('k');
  await sleep(400);
  check('one click on a card makes it large, and typing lands there', (await large()) === NOTES && (await d.value(NOTES)) === 'k', [await large(), await d.value(NOTES)]);
  await d.key('ctrl+shift+m');
  await sleep(300);
  await d.key('ctrl+shift+m');
  await sleep(300);
  await d.js(`(() => { const t = ${d.P(NOTES)}.querySelector('.composer textarea'); t.focus(); t.select(); return 1; })()`);
  await d.key('Delete');
  await d.key('Escape');
  await sleep(400);
  check('Esc in an empty, idle prompt: back to equal', !(await large()) && JSON.stringify(await d.boxes()) === JSON.stringify(mine));
  await d.click(await d.inside(NOTES, '.pnx-focus'), 1, 60);
  await sleep(400);
  check('the Focus key in the header: on', (await large()) === NOTES);
  await d.click(await d.inside(LONG, '.pnx-pad'), 2, 40);
  await sleep(500);
  check('double-click on a card: it becomes the large one, and stays', (await large()) === LONG);

  // 9. Answers on a card.
  const at0 = (await answers(app)).length;
  await d.click(await d.inside(REACH, '.pcd-btn', 'Allow once'), 1, 60);
  await sleep(200);
  const got = (await answers(app)).slice(at0);
  check('9 Allow once answers that ask and switches nothing', got.length === 1 && (got[0]![2] as any).behavior === 'allow' && (await large()) === LONG && (await d.focusIn(LONG)), { got, large: await large() });
  await d.click(await d.inside(REACH, '.pcd-btn', 'Review'), 1, 60);
  await sleep(700);
  check('9 Review goes to that window, its box has the keyboard', (await large()) === REACH && (await d.js<boolean>(`!!document.activeElement.closest('.pcard')`)));

  // Reading, scrolled up, through a rewrap and behind a card.
  await d.key('ctrl+shift+m');
  await sleep(400);
  const TOP = `(() => { const el = ${d.P(LONG)}.querySelector('.transcript.tx-rows'), r = el.getBoundingClientRect(), pin = el.parentElement.querySelector('.sticky-prompt')?.getBoundingClientRect().bottom ?? 0; for (let y = Math.max(r.top, pin) + 6; y < r.bottom; y += 6) { const c = document.caretPositionFromPoint(r.left + 60, y); if (c?.offsetNode.nodeType === 3 && el.contains(c.offsetNode)) { const g = document.createRange(); g.selectNode(c.offsetNode); return c.offsetNode.data.slice(0, 24) + ' @' + Math.round(g.getBoundingClientRect().top - r.top); } } return ''; })()`;
  await d.js(`(() => { const el = ${d.P(LONG)}.querySelector('.transcript.tx-rows'); el.scrollTop = 330; return 1; })()`);
  await sleep(300);
  const top0 = await d.js<string>(TOP);
  await d.key(`ctrl+${await d.nth(LONG)}`);
  await d.key('ctrl+shift+m');
  await sleep(500);
  const top1 = await d.js<string>(TOP);
  await d.key(`ctrl+${await d.nth(NOTES)}`);
  await sleep(400);
  await d.key(`ctrl+${await d.nth(LONG)}`);
  await sleep(500);
  const top2 = await d.js<string>(TOP);
  await d.key('ctrl+shift+m');
  await sleep(500);
  const top3 = await d.js<string>(TOP);
  check('5 scrolled up, through focus mode, a card and back: the same line on top', !!top0 && new Set([top0, top1, top2, top3].map((t) => t.split(' @')[0])).size === 1 && Math.abs(+top3.split('@')[1]! - +top0.split('@')[1]!) <= 2, [top0, top1, top2, top3]);

  // Turned round in mid-flight: from where the windows are, not from an end.
  const flip = await d.js<number[]>(`await (async () => { const p = ${d.P(LONG)}, w = []; const press = () => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'M', code: 'KeyM', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); const frame = () => new Promise((r) => requestAnimationFrame(r)); press(); for (let i = 0; i < 40; i++) { await frame(); w.push(Math.round(p.getBoundingClientRect().width)); if (i === 2) { press(); await null; await null; await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); w.push(Math.round(p.getBoundingClientRect().width)); } } return w; })()`);
  // [2] and [3]: just before and just after the turn. Between frames the step is as large as the machine is slow.
  check('turned round in mid-flight: from where it was, and back to the start', flip[2]! > flip.at(-1)! + 5 && Math.abs(flip[3]! - flip[2]!) < 40 && flip.at(-1) === Math.round((await d.boxes())[LONG]![2]!), flip.slice(0, 14).join(' '));

  // A tab that comes and goes.
  await d.key(`ctrl+${await d.nth(LONG)}`);
  await sleep(300);
  const watch = (sel: string) => d.js(`(() => { window.__w = []; const t0 = performance.now(); const go = () => { const e = document.querySelector('.pane.active ${sel}'); window.__w.push(e ? Math.round(e.getBoundingClientRect().width) : -1); if (performance.now() - t0 < 450) requestAnimationFrame(go); }; requestAnimationFrame(go); return 1; })()`);
  await watch('.wt-tab.on');
  await d.click((await d.at(`[...document.querySelectorAll('.sb-tile')].find((r) => /Transcript groups/.test(r.getAttribute('aria-label')))`))!);
  await sleep(600);
  const grew = await d.js<number[]>('window.__w');
  const mid = grew.filter((v) => v > 5 && v < grew.at(-1)! - 5).length;
  check('a tab opens by width', (await d.active()) === 'Transcript groups' && mid > 0, grew.join(' '));
  await watch('.wt-gone');
  await d.click(await d.inside('Transcript groups', '.wt-tab.on .wt-x'));
  await sleep(600);
  const shut = (await d.js<number[]>('window.__w')).filter((v) => v >= 0);
  check('and closes by width, then is gone', shut.length > 1 && shut.at(-1)! < shut[0]! && (await d.js<number>(`document.querySelectorAll('.wt-gone').length`)) === 0 && (await d.active()) === LONG, shut.join(' '));

  // The + menu's foot, by its Focus item: on from one window, and off again.
  for (const want of [LONG, '']) {
    await d.click(await d.inside(LONG, '.wt-add'));
    await sleep(200);
    await d.click((await d.at(`[...document.querySelectorAll('.wt-foot .rk-it')].find((b) => /Focus this window|Back to equal/.test(b.textContent))`))!);
    await sleep(500);
    check(`the + menu: ${want ? 'on' : 'off'}, and the caret is in the prompt`, (await large()) === want && (await d.focusIn(LONG)));
  }

  // Layout changes.
  await d.key(`ctrl+${await d.nth(NOTES)}`);
  await d.key('ctrl+shift+m');
  await sleep(400);
  await d.click(await d.inside(NOTES, '.pane-close'));
  await sleep(500);
  check('closing the large window ends focus mode', !(await large()) && Object.keys(await d.boxes()).length === 3, Object.keys(await d.boxes()));

  // Ctrl+backtick there and back.
  const view = () => d.js<string>(`document.querySelector('.pane.active .tabs [aria-selected="true"]').dataset.tab`);
  await d.key('ctrl+`');
  await sleep(300);
  const v1 = await view();
  await d.key('ctrl+`');
  await sleep(300);
  check('Ctrl+backtick: Terminal, and back to Chat', v1 === 'terminal' && (await view()) === 'chat', [v1, await view()]);

  // 12. Reduced motion.
  await app.page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const running = (act: string) => d.js<number>(`await (async () => { ${act}; let n = 0; for (let i = 0; i < 6; i++) { await new Promise((r) => requestAnimationFrame(r)); n = Math.max(n, document.getAnimations().filter((a) => a.playState === 'running').length); } return n; })()`);
  const press = (k: string, code: string, shift = false) => `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, code: ${JSON.stringify(code)}, ctrlKey: true, shiftKey: ${shift}, bubbles: true, cancelable: true }))`;
  const n = await d.nth(ATLAS);
  const r1 = await running(press(String(n), `Digit${n}`));
  const went = await d.active();
  const r2 = await running(press('M', 'KeyM', true));
  const on = await large();
  const r3 = await running(press('M', 'KeyM', true));
  check('12 reduced motion: nothing runs on focus, on focus mode, on the way back', r1 + r2 + r3 === 0 && went === ATLAS && on === ATLAS && !(await large()), [r1, r2, r3, went, on]);
  await app.page.send('Emulation.setEmulatedMedia', { features: [] });
  const r4 = await running(press('M', 'KeyM', true));
  check('12 and the same press without it does move', r4 > 0, r4);
});

await run('quiet', async (d, app) => {
  // What main says of the waiting session, changed on its way to the window: the demo has only one request.
  await app.main.eval(`(() => {
    const wc = __perfElectron.BrowserWindow.getAllWindows()[0].webContents, orig = wc.send;
    const last = {}; let n = 1e6;
    const edit = (ch, x) => {
      const e = globalThis.__ask;
      if (!e) return x;
      if (ch === 'state' && x.laneId === 'l1') return { ...x, pending: e.pending, waiting: e.pending.queued?.length ?? 0 };
      if (ch === 'lanes') return { ...x, lanes: x.lanes.map((l) => l.id === 'l1' ? { ...l, v: ++n, waitingId: e.pending.id, waitingTool: e.pending.tool, ask: e.ask } : l) };
      return x;
    };
    wc.send = (ch, ...a) => { if (ch === 'lanes' || (ch === 'state' && a[0].laneId === 'l1')) last[ch] = a[0]; return orig.call(wc, ch, edit(ch, a[0]), ...a.slice(1)); };
    globalThis.__setAsk = (e) => { globalThis.__ask = e; for (const ch of ['state', 'lanes']) if (last[ch]) orig.call(wc, ch, edit(ch, last[ch])); return Object.keys(last).join(); };
    return true;
  })()`, { commandLineAPI: true });
  // A push of the session's state to have one to change: focusing it makes one.
  await d.key('alt+ArrowLeft');
  await sleep(500);
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(400);
  type Ask = { label?: string; arg?: string; body?: string; hunks?: unknown[]; cut?: number; question?: string; editsMode?: boolean };
  const setAsk = async (id: number, tool: string, input: object, ask?: Ask, queued?: object[]) => {
    const e = { pending: { id, tool, summary: tool, input, since: Date.now(), ...(queued && { queued }) }, ask: ask && { label: tool, arg: '', cut: 0, question: 'Do you want to proceed?', editsMode: false, ...ask } };
    const got = await app.main.eval<string>(`globalThis.__setAsk(${JSON.stringify(e)})`);
    if (got !== 'state,lanes' && got !== 'lanes,state') throw new Error(`no push to change: ${got}`);
  };
  const bash = (id: number, command: string) => setAsk(id, 'Bash', { command }, { arg: command, body: command.slice(0, 600) });
  const n = async () => (await answers(app)).length;
  const down = async (p: { x: number; y: number }, count = 1) => { await d.page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y }); await d.mouse('mousePressed', p.x, p.y, { clickCount: count }); };
  const up = (p: { x: number; y: number }, count = 1) => d.mouse('mouseReleased', p.x, p.y, { clickCount: count });
  const end = `(() => { const el = ${d.P(REACH)}.querySelector('.transcript.tx-rows'); el.scrollTop = el.scrollHeight; return 1; })()`;
  const option = (text: string) => d.inside(REACH, '.pcard .cmenu-row', text);

  // --- the box in the window
  await bash(11, 'npm test');
  await d.js(end);
  await sleep(80);
  let p = await option('Yes');
  let was = await n();
  await down(p);
  await sleep(700);
  await up(p);
  await sleep(100);
  check('A1 a press from before the box is armed, let go after: no answer', (await n()) === was);
  await bash(12, 'npm test -- a');
  await sleep(600);
  await d.js(end);
  p = await option('Yes');
  await down(p);
  await bash(13, 'npm test -- b');
  await sleep(700);
  await up(p);
  await sleep(100);
  check('A1 pressed on one request, let go on the next: no answer', (await n()) === was);
  await d.click(p);
  await sleep(100);
  check('A1 a fresh click answers it', (await n()) === was + 1 && (await answers(app)).at(-1)![1] === 13, (await answers(app)).at(-1));
  await bash(14, 'npm test -- c');
  await sleep(150);
  await d.click(await option('Yes'));
  await sleep(100);
  check('A3 a click 150 ms after the request changed: no answer', (await n()) === was + 1);

  const ask = (i: number, more: object = {}) => ({ id: i, tool: 'Read', summary: 'Read', input: { file_path: `C:\\Dev\\acme-reach\\f${i}.ts` }, since: Date.now(), ...more });
  const batch = (first: number, ids: number[]) => setAsk(first, 'Read', ask(first).input, { arg: `f${first}.ts` }, ids.map((i) => ask(i)));
  await batch(21, [22, 23]);
  await sleep(700);
  await d.js(end);
  await sleep(100);
  was = await n();
  p = await d.inside(REACH, '.dlg-batch-row .dlg-btn', 'Yes');
  await down(p);
  await batch(21, [22, 23, 24]);
  await sleep(700);
  await up(p);
  await sleep(100);
  check('A1 a batch gains a request under the press: no answer', (await n()) === was);

  const two = { questions: [{ question: 'First?', header: 'One', options: [{ label: 'Aye' }, { label: 'Nay' }] }, { question: 'Second?', header: 'Two', options: [{ label: 'Aye' }, { label: 'Nay' }] }] };
  await setAsk(31, 'AskUserQuestion', two);
  await sleep(700);
  await d.js(end);
  await sleep(100);
  p = await option('Aye');
  await d.click(p, 2, 20);
  await sleep(700);
  const tabs = () => d.js<string>(`[...${d.P(REACH)}.querySelectorAll('.qtab')].map((t) => (t.classList.contains('done') ? 'x' : '-') + (t.classList.contains('on') ? '*' : '')).join(' ')`);
  check('A2 a double-click answers one page of a question, not two', (await tabs()) === 'x -* -', await tabs());

  // Page one, armed; to page two and back inside the wait.
  await setAsk(32, 'AskUserQuestion', two);
  await sleep(700);
  await d.js(end);
  await sleep(100);
  p = await option('Aye');
  for (const t of ['Two', 'One']) await d.click(await d.inside(REACH, '.qtab', t));
  await d.click(p);
  await sleep(100);
  const early = await tabs();
  await sleep(600);
  await d.click(p);
  await sleep(100);
  check('1 back on an armed page inside 450 ms: not armed, then it is', early === '-* - -' && (await tabs()) === 'x -* -', [early, await tabs()]);

  // The divider, let go, and at once a click.
  await bash(33, 'npm test -- d');
  await sleep(700);
  await d.js(end);
  const bar = (await d.at(`document.querySelector('.pnx-divider.v')`))!;
  was = await n();
  await d.mouse('mousePressed', bar.x, bar.y);
  await d.mouse('mouseMoved', bar.x + 40, bar.y);
  await d.mouse('mouseReleased', bar.x + 40, bar.y);
  p = await option('Yes');
  await d.click(p);
  await sleep(100);
  const soon = await n();
  await sleep(600);
  await d.click(await option('Yes'));
  await sleep(100);
  check('3 a click right after a divider was dragged: no answer, a later one: an answer', soon === was && (await n()) === was + 1, [soon - was, (await n()) - was]);

  // A batch, its ticks changed under the press.
  const root = await d.js<string>(`${d.P(REACH)}.querySelector('.wt-tab.on .wt-name').title.split('\\n').at(-3)`);
  const safe = (i: number) => ask(i, { input: { file_path: `${root}\\f${i}.ts` } });
  await setAsk(34, 'Read', safe(34).input, { arg: 'f34.ts' }, [safe(35), safe(36)]);
  await sleep(700);
  await d.js(end);
  await sleep(100);
  was = await n();
  p = await d.inside(REACH, '.dlg-batch-foot .dlg-btn', 'Approve 3');
  await down(p);
  await d.key(' ');
  await sleep(700);
  const label = await d.js<string>(`${d.P(REACH)}.querySelector('.dlg-batch-foot .dlg-btn').textContent`);
  await up(p);
  await sleep(100);
  check('4 Approve pressed, a tick changed, let go: no answer', (await n()) === was && /Approve 2/.test(label), label);
  await d.click(p);
  await sleep(100);
  check('4 a fresh click approves the ticked ones', (await n()) === was + 2, (await n()) - was);

  // --- keys
  await bash(41, 'npm run lint');
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await d.key('alt+ArrowLeft');
  await sleep(700);
  was = await n();
  const raw = (type: string, more: object) => d.page.send('Input.dispatchKeyEvent', { type, key: '1', code: 'Digit1', windowsVirtualKeyCode: 49, ...more });
  await raw('rawKeyDown', { autoRepeat: true });
  await sleep(80);
  check('A6 a repeating key: no answer', (await n()) === was);
  await raw('keyUp', {});
  await d.key('1');
  await sleep(100);
  check('A6 a pressed one: an answer', (await n()) === was + 1);

  // --- the card
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(300);
  await bash(51, 'npm test -- card');
  await sleep(700);
  was = await n();
  await d.key('ctrl+shift+m');
  await sleep(120);
  const frame0 = await d.js(`(() => { const e = ${d.P(REACH)}.querySelector('.pcd-main'); let o = 1; for (let x = e; x; x = x.parentElement) o *= +getComputedStyle(x).opacity; return [o, e.getBoundingClientRect().height > 0]; })()`);
  await d.click(await d.inside(REACH, '.pcd-btn', 'Allow once'));
  await sleep(100);
  check('A3 a click on a card while the windows move: no answer', (await n()) === was, frame0);
  await d.key('ctrl+shift+m');
  await sleep(600);
  await d.key('ctrl+shift+m');
  await sleep(400);
  p = await d.inside(REACH, '.pcd-btn', 'Allow once');
  await d.key('ctrl+shift+m');
  await sleep(700);
  await d.key('ctrl+shift+m');
  await sleep(290);
  await down(p);
  await sleep(700);
  await up(p);
  await sleep(100);
  check('A1 a press on a card before it is armed, held past it: no answer', (await n()) === was);
  await d.click(p, 2, 20);
  await sleep(150);
  check('A2 a double-click on Allow once is one answer', (await n()) === was + 1, (await n()) - was);
  await bash(52, 'npm test -- two');
  await sleep(700);
  await down(p);
  await bash(53, 'npm test -- three');
  await sleep(700);
  await up(p);
  await sleep(100);
  check('A1 a card: pressed on one request, let go on the next: no answer', (await n()) === was + 1);
  await d.js(`(() => { const b = [...${d.P(REACH)}.querySelectorAll('.pcd-btn')].find((x) => /Allow/.test(x.textContent)); b.focus(); return 1; })()`);
  await d.key('Enter');
  await sleep(100);
  check('A1 Enter on Allow once, armed: an answer', (await n()) === was + 2);

  // Space, down before the card is armed; a Shift tap must not hide that.
  await bash(54, 'npm test -- four');
  await sleep(50);
  await d.js(`(() => { [...${d.P(REACH)}.querySelectorAll('.pcd-btn')].find((x) => /Allow/.test(x.textContent)).focus(); return 1; })()`);
  was = await n();
  const space = (type: string) => d.page.send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32, ...(type === 'keyDown' && { text: ' ' }) });
  await space('keyDown');
  for (const type of ['rawKeyDown', 'keyUp']) await d.page.send('Input.dispatchKeyEvent', { type, key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
  await sleep(700);
  await space('keyUp');
  await sleep(100);
  const heldOn = await n();
  await space('keyDown');
  await space('keyUp');
  await sleep(100);
  check('2 a Space held from before arming, Shift tapped: no answer; a fresh one: an answer', heldOn === was && (await n()) === was + 1, [heldOn - was, (await n()) - was]);

  const card = () => d.js<{ allow: boolean; text: string; note: boolean; path: string }>(`(() => { const c = ${d.P(REACH)}.querySelector('.pcd'); return { path: c.querySelector('.pcd-path')?.textContent ?? '', allow: /Allow once/.test(c.querySelector('.pcd-acts').textContent), text: (c.querySelector('.pcd-code')?.textContent ?? ''), note: /Review to see all of it/.test(c.textContent) }; })()`);
  const long = `echo ${'abcdefghi '.repeat(80)}`;
  await bash(61, long);
  await sleep(300);
  let c = await card();
  check('A5 600 characters or more: cut with an ellipsis, a line that says so, Review only', !c.allow && c.note && c.text.endsWith('\u2026'), { ...c, text: c.text.slice(-12) });
  const hunk = (k: number) => [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: k, lines: ['-old', ...Array.from({ length: k }, (_, i) => `+line ${i}`)] }];
  await setAsk(62, 'Edit', { file_path: 'a.ts', old_string: 'old', new_string: 'x' }, { arg: 'src/a.ts', hunks: hunk(3) });
  await sleep(300);
  c = await card();
  check('A4 an edit shown whole: its lines, and Allow once', c.allow && !c.note && c.text.includes('line 2'), c);
  await setAsk(63, 'Edit', { file_path: 'a.ts', old_string: 'old', new_string: 'x' }, { arg: 'src/a.ts', hunks: hunk(3), cut: 9 });
  await sleep(300);
  c = await card();
  check('A4 an edit cut short: Review only', !c.allow && c.note && c.text.includes('9 more lines'), c);
  await setAsk(64, 'Write', { file_path: `${root}\\src\\a.ts`, content: 'one\ntwo' }, { arg: 'src/a.ts', body: 'one\ntwo' });
  await sleep(300);
  c = await card();
  check('A4 / 5 a short new file: its path in the folder, and Allow once', c.allow && c.path === 'src/a.ts', c);
  await setAsk(67, 'Write', { file_path: 'C:\\Elsewhere\\deep\\a.ts', content: 'one' }, { arg: 'a.ts', body: 'one' });
  await sleep(300);
  c = await card();
  check('5 one outside it: the full path', c.allow && c.path === 'C:\\Elsewhere\\deep\\a.ts', c.path);
  await setAsk(68, 'WebFetch', { url: 'https://a.example/x', prompt: 'Sum it up' }, { arg: 'https://a.example/x', body: 'https://a.example/x' });
  await sleep(300);
  c = await card();
  check('5 a fetch: Review only', !c.allow && c.note && c.text === 'https://a.example/x', c);
  await setAsk(65, 'NotebookEdit', { notebook_path: 'a.ipynb', new_source: 'x' }, { arg: 'a.ipynb' });
  await sleep(300);
  check('A4 a notebook edit: Review only', !(await card()).allow);
  await setAsk(66, 'EnterPlanMode', {}, { arg: '' });
  await sleep(300);
  check('A4 plan mode: Review only', !(await card()).allow);
  const pcd = () => d.js<boolean>(`!!document.activeElement.closest('.pcd')`);
  await d.key('ctrl+shift+m');
  await sleep(400);
  const f1 = [await pcd(), await d.focusIn(ATLAS)];
  await d.key('ctrl+shift+m');
  await sleep(400);
  const f2 = [await pcd(), await d.focusIn(ATLAS)];
  await d.click(await d.inside(NOTES, '.pane-close'));
  await sleep(500);
  const f3 = [await pcd(), await d.focusIn(ATLAS)];
  check('A6 the keyboard is in the prompt, never on a card, after leaving, entering and a layout change', [f1, f2, f3].every(([x, y]) => !x && y), [f1, f2, f3]);
});

await run('quiet', async (d, app) => {
  const foc = () => d.js<string>(`(() => { const a = document.activeElement; return (a.closest('.xterm') ? 'terminal' : a.closest('.rc-files') ? 'files' : a.matches('.tabs button') ? 'tab ' + a.dataset.tab : a.matches('.composer textarea') ? 'prompt' : a.tagName) + ' in ' + (${NAME})(a.closest('.pane')); })()`);
  // B9.
  await d.key(`ctrl+${await d.nth(NOTES)}`);
  await d.type('wait');
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(300);
  for (const k of ['Enter', ' ']) {
    await d.js(`(() => { ${d.P(NOTES)}.querySelector('.qw-mark').focus(); return 1; })()`);
    await sleep(100);
    const on = await d.js<boolean>(`document.activeElement.matches('.qw-mark')`);
    await d.key(k);
    await sleep(300);
    check(`B9 the mark by keyboard, ${k === ' ' ? 'Space' : k}: it keeps the focus until pressed, then the prompt has it`, on && (await foc()) === `prompt in ${NOTES}` && (await d.value(NOTES)) === 'wait', [on, await foc(), await d.value(NOTES)]);
    await d.key(`ctrl+${await d.nth(ATLAS)}`);
    await sleep(300);
  }
  // Enter held on the mark repeats into the prompt it leads to.
  await d.js(`(() => { ${d.P(NOTES)}.querySelector('.qw-mark').focus(); return 1; })()`);
  const enter = (type: string, more: object = {}) => d.page.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' && { text: '\r' }), ...more });
  await enter('keyDown');
  await sleep(200);
  for (let i = 0; i < 4; i++) await enter('keyDown', { autoRepeat: true });
  await enter('keyUp');
  await sleep(200);
  check('6 Enter held on the mark: the draft is not sent', (await d.value(NOTES)) === 'wait' && (await foc()) === `prompt in ${NOTES}`, await d.value(NOTES));
  for (const autoRepeat of [false, true]) await enter('keyDown', { modifiers: MOD.shift, autoRepeat });
  await enter('keyUp');
  check('6 Shift+Enter still repeats', (await d.value(NOTES)) === 'wait\n\n', await d.value(NOTES));
  await d.js(`(() => { const t = document.activeElement; t.setSelectionRange(4, 6); document.execCommand('delete'); return 1; })()`);
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(300);
  // B8.
  const at: Record<string, string> = {};
  await d.key('alt+2');
  await sleep(500);
  at['Alt+2'] = await foc();
  await d.key('alt+1');
  await sleep(300);
  await d.click(await d.inside(ATLAS, '.pnx-head [data-tab="changes"]'));
  await sleep(500);
  at['a click on Changes'] = await foc();
  await d.key(`ctrl+${await d.nth(NOTES)}`);
  await sleep(300);
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(400);
  at['back to a window on Changes'] = await foc();
  await d.key('alt+3');
  await sleep(1500);
  at['Alt+3'] = await foc();
  await d.key('ctrl+shift+m');
  await sleep(500);
  const big = await d.js<number>(`document.querySelectorAll('.pcd').length`);
  check('B7 Ctrl+Shift+M from inside a terminal', at['Alt+3'] === `terminal in ${ATLAS}` && big === 3, big);
  await d.key('ctrl+shift+m');
  await sleep(400);
  await d.key('alt+1');
  await sleep(300);
  await d.click(await d.inside(ATLAS, '.pnx-head [data-tab="terminal"]'));
  await sleep(1200);
  at['a click on Terminal'] = await foc();
  check('B8 a view takes the keyboard, it is never on the body', !Object.values(at).some((x) => x.startsWith('BODY')), at);
  await d.key('alt+1');
  await sleep(300);
  check('B8 and Chat gives it to the prompt', (await foc()) === `prompt in ${ATLAS}`, await foc());

  // C10. Files, dragged in.
  const file = join(process.cwd(), 'package.json');
  const drop = async (name: string) => {
    const r = (await d.at(d.P(name)))!;
    for (const type of ['dragEnter', 'dragOver', 'drop']) await d.page.send('Input.dispatchDragEvent', { type, x: r.x, y: r.y, data: { items: [], files: [file], dragOperationsMask: 1 } });
    await sleep(400);
  };
  const errors: string[] = [];
  app.page.on('Runtime.exceptionThrown', (e) => errors.push(e.exceptionDetails.exception?.description ?? e.exceptionDetails.text));
  await drop(LONG);
  check('C10 a file on an unfocused window: in its prompt, and it has the focus', /package\.json/.test(await d.value(LONG)) && (await d.focusIn(LONG)), await d.value(LONG));
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await d.key('ctrl+shift+m');
  await sleep(500);
  await drop(NOTES);
  check('C10 a file on a card: the same', /package\.json/.test(await d.value(NOTES)) && (await d.focusIn(NOTES)), await d.value(NOTES));
  await d.key(`ctrl+${await d.nth(ATLAS)}`);
  await sleep(500);
  await drop(REACH);
  const toast = await d.js<string>(`document.querySelector('.toast')?.textContent ?? ''`);
  check('C10 a file on one that waits for an answer: refused in words, no error', /Answer the box first/.test(toast) && !errors.length && !/package/.test(await d.value(ATLAS)), { toast, errors });

  // C11. Toggles faster than a frame, scrolled up.
  await d.key('ctrl+shift+m');
  await sleep(500);
  await d.key(`ctrl+${await d.nth(LONG)}`);
  await d.js(`(() => { ${d.P(LONG)}.querySelector('.transcript.tx-rows').scrollTop = 330; return 1; })()`);
  await sleep(300);
  const top = () => d.js<number>(`Math.round(${d.P(LONG)}.querySelector('.transcript.tx-rows').scrollTop)`);
  const t0 = await top();
  await d.js(`await (async () => { for (let i = 0; i < 6; i++) { document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'M', code: 'KeyM', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); window.__on = (window.__on ?? 0) + (document.querySelectorAll('.pcd').length ? 1 : 0); } return 1; })()`);
  await sleep(700);
  check('C11 six toggles at once, scrolled up: where it was', (await d.js<number>('window.__on')) === 3 && Math.abs((await top()) - t0) <= 2, [t0, await top(), await d.js('window.__on')]);

  // A session dragged from the sidebar onto a card.
  await d.key('ctrl+shift+m');
  await sleep(500);
  await d.page.send('Input.setInterceptDrags', { enabled: true });
  const data = new Promise<any>((r) => { const off = d.page.on('Input.dragIntercepted', (e) => (off(), r(e.data))); });
  const tile = (await d.at(`[...document.querySelectorAll('.sb-tile')].find((r) => /QSR demo/.test(r.getAttribute('aria-label')))`))!;
  await d.mouse('mousePressed', tile.x, tile.y);
  for (let i = 1; i <= 4; i++) await d.mouse('mouseMoved', tile.x + i * 6, tile.y + i * 2);
  const got = await Promise.race([data, sleep(2000)]);
  if (got) {
    const r = (await d.at(`${d.P(NOTES)}.querySelector('.pcd-main, .pcd-said')`))!;
    for (const type of ['dragEnter', 'dragOver', 'drop']) await d.page.send('Input.dispatchDragEvent', { type, x: r.x, y: r.y, data: got });
    await d.mouse('mouseReleased', r.x, r.y);
    await sleep(700);
    const cards = await d.js<number>(`document.querySelectorAll('.pcd').length`);
    check('a session dropped on a card: a tab there, and that window is the large one', (await d.active()) === 'QSR demo polish' && cards === 3 && Object.keys(await d.boxes()).length === 4, [await d.active(), cards]);
  } else check('the sidebar drag started', false);
});

await run('', async (d, app) => {
  // The sidebar's preview card: a click as it opens, then one it has stood still for.
  if (!(await d.js<number>(`document.querySelectorAll('.rl-row').length`))) await d.key('ctrl+shift+l'); // a display under STRIP_BELOW
  await sleep(500);
  const row = (await d.at(`[...document.querySelectorAll('.rl-row')].find((r) => /phase 2 copy/.test(r.getAttribute('aria-label')))`))!;
  await d.page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: row.x, y: row.y });
  const yes = () => d.at(`[...document.querySelectorAll('.peek .peek-btn')].find((b) => /^Yes\\b(?!,)/.test(b.textContent))`);
  let p = await yes();
  for (let i = 0; !p && i < 40; i++) (await sleep(30), (p = await yes()));
  if (!p) return check('8 the preview card opened', false);
  await d.click(p);
  await sleep(100);
  const soon = (await answers(app)).length;
  await sleep(600);
  await d.click((await yes())!);
  await sleep(100);
  check('8 the preview card: a click as it opens answers nothing, a later one does', soon === 0 && (await answers(app)).length === 1, [soon, (await answers(app)).length]);
});

if (motionDir) {
  mkdirSync(motionDir, { recursive: true });
  const film = (view: string, name: string, act: (d: ReturnType<typeof driver>) => Promise<string>, seek: number[]) =>
    run(view, async (d, app) => {
      await act(d);
      // Frames at fixed times: the running animations are held and wound to each.
      for (const [i, t] of seek.entries()) {
        await d.js(`(() => { for (const a of document.getAnimations()) if (a.effect.getComputedTiming().endTime < 1000) { a.pause(); a.currentTime = ${t}; } return 1; })()`);
        await sleep(60);
        const { data } = await app.page.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(motionDir, `${name}-${i + 1}-${t}ms.png`), Buffer.from(data, 'base64'));
      }
    });
  const go = (combo: { key: string; code: string; shift?: boolean }) => `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '${combo.key}', code: '${combo.code}', ctrlKey: true, shiftKey: ${!!combo.shift}, bubbles: true, cancelable: true }));`;
  const hold = `await new Promise((r) => requestAnimationFrame(r)); for (const a of document.getAnimations()) if (a.effect.getComputedTiming().endTime < 1000) a.pause();`;
  await film('quiet', 'focus', (d) => d.js(`await (async () => { ${go({ key: 'M', code: 'KeyM', shift: true })} ${hold} return ''; })()`), [0, 50, 110, 180, 261]);
  await film('quiet', 'rise', async (d) => { const n = await d.nth(NOTES); return d.js(`await (async () => { ${go({ key: String(n), code: `Digit${n}` })} ${hold} return ''; })()`); }, [0, 25, 60, 100, 149]);
  await run('quiet', async (d) => {
    const pace = async (act: string) => d.js<number[]>(`await (async () => { const out = []; let last = performance.now(); ${act} const t0 = performance.now(); while (performance.now() - t0 < 300) { await new Promise((r) => requestAnimationFrame(r)); const n = performance.now(); out.push(+(n - last).toFixed(1)); last = n; } return out; })()`);
    const n = await d.nth(NOTES);
    const log = { focusOn: await pace(go({ key: 'M', code: 'KeyM', shift: true })), focusOff: (await sleep(400), await pace(go({ key: 'M', code: 'KeyM', shift: true }))), rise: (await sleep(400), await pace(go({ key: String(n), code: `Digit${n}` }))) };
    writeFileSync(join(motionDir, 'frames.json'), JSON.stringify(log, null, 2));
    for (const [k, v] of Object.entries(log)) console.log(`${k}: ${v.length} frames, first ${v[0]} ms, longest after it ${Math.max(...v.slice(1))} ms`);
  });
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exitCode = failed ? 1 : 0;
