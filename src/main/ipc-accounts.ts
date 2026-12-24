/** IPC: accounts, new projects, setup tokens, Later prompts, session colour and duplicate. */
import { addLane, byId, DEV, isDir, lanes, push, save, setLaneAccount, win } from './index';
import type { Push } from '../shared/ipc';
import { accountLabel, addAccount, openSetupTokenTerminal, removeAccount, renameAccount, setAccountColor, setDefaultAccount } from './accounts';
import { app, dialog } from 'electron';
import { claudeExecutable } from '../core/session';
import { handle, on, push as pushTo } from './ipc';
import { spawn as ptySpawn } from '@lydell/node-pty';

on('setLaneAccount', (laneId: string, accountId: string) => setLaneAccount(laneId, accountId));
handle('addAccount', async (token: string, label?: string) => {
  const r = await addAccount(token, label);
  push();
  return r;
});
on('removeAccount', (id: string) => {
  removeAccount(id);
  for (const l of lanes) if (l.meta.accountId === id) setLaneAccount(l.id, 'default');
  push();
});
/** New project's folder field: a folder picked in the system dialog (nothing is opened). */
handle('chooseFolder', async (from?: string) => {
  if (!win) return undefined;
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: typeof from === 'string' && isDir(from) ? from : DEV });
  return r.canceled ? undefined : r.filePaths[0];
});
on('renameAccount', (id: string, label: string) => {
  renameAccount(id, label);
  for (const l of lanes) l.meta.accountLabel = accountLabel(l.meta.accountId);
  push();
});
on('setAccountColor', (id: string, hex: string) => {
  setAccountColor(id, hex);
  push();
});
on('setDefaultAccount', (id: string) => {
  setDefaultAccount(id);
  push();
});
on('openSetupToken', () => openSetupTokenTerminal());
/** Add an account in one go (Settings > Accounts, 2026-12-17): `claude setup-token` on a pseudo console, its output in
 *  the dialog's small terminal; the one-year token it prints is spotted, checked and saved (addAccount), and becomes
 *  the default for new sessions while that is still the Claude Code login. */
let tokenPty: import('@lydell/node-pty').IPty | undefined;
on('setupTokenStart', (cols: number, rows: number) => {
  tokenPty?.kill();
  const send = <K extends keyof Push>(ch: K, ...a: Push[K]) => pushTo(win, ch, ...a);
  let seen = '';
  let done = false;
  try {
    const vars: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (typeof v === 'string' && k && !k.startsWith('=') && k !== 'CLAUDE_CODE_OAUTH_TOKEN') vars[k] = v;
    const p = (tokenPty = ptySpawn(claudeExecutable() ?? 'claude.exe', ['setup-token'], { name: 'xterm-256color', cols: 320, rows: Math.max(8, rows | 0 || 14), cwd: app.getPath('home'), env: vars }));
    p.onData((d) => {
      send('setupTokenData', d);
      if (done) return;
      // The console is 320 columns wide, so the token never wraps; look for it with colour escapes taken out.
      seen = (seen + d).slice(-20_000);
      const flat = seen.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
      // Only once something follows it, so a token still arriving is never cut short.
      const m = /sk-ant-oat\d+-[A-Za-z0-9_-]{40,}(?=[^A-Za-z0-9_-])/.exec(flat);
      if (!m) return;
      done = true;
      void addAccount(m[0]).then((r) => {
        push();
        send('setupTokenDone', r.ok ? { ok: true, label: r.account.label } : { ok: false, error: r.error });
        if (tokenPty === p) tokenPty = undefined;
        setTimeout(() => p.kill(), 1500);
      });
    });
    p.onExit(() => {
      if (tokenPty === p) tokenPty = undefined;
      if (!done) send('setupTokenDone', { ok: false, error: 'Sign-in ended before a token came back. Try again, or paste one below.' });
    });
  } catch (err) {
    send('setupTokenDone', { ok: false, error: `Could not run claude setup-token: ${err instanceof Error ? err.message : String(err)}` });
  }
});
on('setupTokenInput', (data: string) => typeof data === 'string' && tokenPty?.write(data));
export function killSetupTokenPty() {
  const p = tokenPty;
  tokenPty = undefined;
  try {
    p?.kill();
  } catch {
    /* already gone */
  }
}
on('setupTokenStop', () => killSetupTokenPty());
// ---- Later: prompts saved in one session without sending (the prompt's Later tier, Alt+L), kept with the session.
const LATER_MAX = 50;
on('laterAdd', (id: string, text: string) => {
  const l = byId(id);
  const t = typeof text === 'string' ? text.trim() : '';
  if (!l || !t) return;
  l.later = [{ id: `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, text: t.slice(0, 20_000), at: Date.now() }, ...l.later].slice(0, LATER_MAX);
  save();
  push();
});
on('laterRemove', (id: string, itemId: string) => {
  const l = byId(id);
  if (!l) return;
  l.later = l.later.filter((x) => x.id !== itemId);
  save();
  push();
});
/** Moves a saved prompt to position 	o (0 = top), as the drag handle drops it. */
on('laterMove', (id: string, itemId: string, to: number) => {
  const l = byId(id);
  const i = l ? l.later.findIndex((x) => x.id === itemId) : -1;
  if (!l || i < 0 || !Number.isInteger(to)) return;
  const next = [...l.later];
  const [it] = next.splice(i, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, it);
  l.later = next;
  save();
  push();
});
/** A session's tab colour (#rrggbb), or none. */
on('setLaneColor', (id: string, color: string | null) => {
  const l = byId(id);
  if (!l) return;
  l.color = typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : undefined;
  save();
  push();
});
/**
 * Duplicate tab (right-click a session): a new session in the same folder with the same account, colour,
 * mark, model and effort, a fresh conversation, placed right after the source and focused.
 */
on('duplicateLane', (id: string) => {
  const src = byId(id);
  if (!src || !isDir(src.meta.cwd)) return;
  const copy = addLane(src.meta.cwd, { accountId: src.meta.accountId, color: src.color, seed: src.meta.seed, at: lanes.indexOf(src) + 1 });
  const was = src.session.state;
  if (was.modelChoice !== 'default') copy.session.setModel(was.modelChoice);
  if (was.effort !== 'default') copy.session.setEffort(was.effort);
  if (was.thinking === false) copy.session.setThinking(false);
});
