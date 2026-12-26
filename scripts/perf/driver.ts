// Real key and mouse input on the demo's windows, for the probes (probe-windows.ts, probe-meters.ts, probe-skills.ts) and audit-motion.ts.
import { sleep } from './cdp';
import type { App } from './launch';

const KEYS: Record<string, [string, number]> = { ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40], Tab: ['Tab', 9], Escape: ['Escape', 27], Enter: ['Enter', 13], Delete: ['Delete', 46], ' ': ['Space', 32] };
export const MOD = { alt: 1, ctrl: 2, shift: 8 } as const;

/** A session's name without the emoji it may open with. */
export const NAME = `(e) => (e?.getAttribute('aria-label') ?? '').replace(/^[^\\w]+ /, '')`;

/** What main says of a session, changed on its way to the window (__patch, by id), or kept back (__hold). */
export const WIRE = `(() => {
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
export const mainOf = <T = unknown>(app: App, x: string) => app.main.eval<T>(x, { commandLineAPI: true });
export const patch = (app: App, id: string, more: object) => mainOf(app, `(() => { __patch[${JSON.stringify(id)}] = { ...__patch[${JSON.stringify(id)}], ...${JSON.stringify(more)} }; return __again(); })()`);

export function driver(app: App) {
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
