import type { Push } from '../shared/ipc';
// The Terminal tab's shells (docs/systems/sessions-and-panes.md, Terminal tab; like VS Code's terminal, 2026-12-11):
// each session can have several, each a shell (PowerShell, Command Prompt, Git Bash: whichever are installed) in the
// session's folder with the session's environment (its Claude account, its project's GitHub account), on a pseudo
// console (node-pty's prebuilt Windows binaries) so interactive programs work. Keyed '<session id>#<n>'. They keep
// running across tab and session switches (their last output is kept to redraw), end with the session and on quit.
// node-pty reads the console's output on a worker thread, so a shell cannot start under the demo probes'
// --inspect-brk (paused workers).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawn as spawnPty, type IPty } from '@lydell/node-pty';
import { TermBusy } from '../core/termbusy';
import { push as pushLanes } from './index';

export type ShellInfo = { id: string; name: string };
type Shell = ShellInfo & { path: string; args: string[] };
type Term = { pty: IPty; buf: string; run: TermBusy; shown?: boolean; timer?: ReturnType<typeof setTimeout> };
const terms = new Map<string, Term>();
/** Output kept to redraw a terminal when its view mounts again. */
const KEEP = 400_000;

/** A command that runs for a moment lights the Terminal tab's lamp; the quick ones never flash it. */
const LAMP_AFTER = 500;
function lamp(t: Term) {
  if (t.run.busy) {
    if (!t.shown) t.timer ??= setTimeout(() => ((t.timer = undefined), (t.shown = true), pushLanes()), LAMP_AFTER);
    return;
  }
  clearTimeout(t.timer);
  t.timer = undefined;
  if (t.shown) (t.shown = false), pushLanes();
}
/** One of this session's terminals is running a command (the Terminal tab's lamp). */
export const termRunning = (laneId: string): boolean => [...terms].some(([k, t]) => !!t.shown && k.startsWith(`${laneId}#`));

function onPath(exe: string): string | undefined {
  try {
    return execFileSync('where.exe', [exe], { encoding: 'utf8', windowsHide: true, timeout: 3000 }).split(/\r?\n/).find((l) => l.trim())?.trim();
  } catch {
    return undefined;
  }
}

let shellList: Shell[] | undefined;
/** The shells this machine has, the default first: PowerShell 7 (else Windows PowerShell), Command Prompt, Git Bash. */
function shells(): Shell[] {
  if (shellList) return shellList;
  const pf = process.env.ProgramFiles ?? 'C:\\Program Files';
  const seven = [join(pf, 'PowerShell', '7', 'pwsh.exe')].find(existsSync) ?? onPath('pwsh.exe');
  const list: Shell[] = [seven ? { id: 'pwsh', name: 'PowerShell', path: seven, args: ['-NoLogo'] } : { id: 'powershell', name: 'Windows PowerShell', path: 'powershell.exe', args: ['-NoLogo'] }];
  list.push({ id: 'cmd', name: 'Command Prompt', path: process.env.ComSpec ?? 'cmd.exe', args: [] });
  const local = process.env.LOCALAPPDATA ?? '';
  const bash = [join(pf, 'Git', 'bin', 'bash.exe'), join(local, 'Programs', 'Git', 'bin', 'bash.exe')].find(existsSync);
  if (bash) list.push({ id: 'bash', name: 'Git Bash', path: bash, args: ['--login', '-i'] });
  shellList = list;
  return list;
}
export const shellInfos = (): ShellInfo[] => shells().map(({ id, name }) => ({ id, name }));

/** A terminal: started if it is not running yet. Returns what it printed so far, to redraw. */
export function startTerminal(key: string, shellId: string | undefined, cwd: string, env: Record<string, string>, cols: number, rows: number, send: <K extends 'termData' | 'termExit'>(ch: K, ...a: Push[K]) => void): string {
  const had = terms.get(key);
  if (had) {
    resizeTerminal(key, cols, rows);
    return had.buf;
  }
  const sh = shells().find((s) => s.id === shellId) ?? shells()[0];
  // Only text values (an unset variable must not reach the pseudo console as 'undefined').
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, ...env, TERM_PROGRAM: 'quill' })) if (typeof v === 'string' && k && !k.startsWith('=')) vars[k] = v;
  let pty: IPty;
  try {
    pty = spawnPty(sh.path, sh.args, {
      name: 'xterm-256color',
      cols: Math.max(20, cols | 0 || 80),
      rows: Math.max(5, rows | 0 || 24),
      cwd: existsSync(cwd) ? cwd : process.env.USERPROFILE,
      env: vars,
    });
  } catch (err) {
    return `\x1b[31mCould not start ${sh.name}: ${err instanceof Error ? err.message : String(err)}\x1b[0m\r\n`;
  }
  const t: Term = { pty, buf: '', run: new TermBusy() };
  terms.set(key, t);
  pty.onData((d) => {
    t.buf = (t.buf + d).slice(-KEEP);
    t.run.output(t.buf);
    lamp(t);
    send('termData', key, d);
  });
  pty.onExit(({ exitCode }) => {
    if (terms.get(key) === t) terms.delete(key);
    t.run.busy = false;
    lamp(t);
    send('termExit', key, exitCode);
  });
  return '';
}

export function writeTerminal(key: string, data: string) {
  const t = terms.get(key);
  if (!t) return;
  t.run.input(data, t.buf);
  lamp(t);
  t.pty.write(data);
}

export function resizeTerminal(key: string, cols: number, rows: number) {
  const t = terms.get(key);
  if (t && cols > 0 && rows > 0)
    try {
      t.pty.resize(Math.max(20, cols | 0), Math.max(5, rows | 0));
    } catch {
      /* it just exited */
    }
}

export function killTerminal(key: string) {
  const t = terms.get(key);
  if (!t) return;
  terms.delete(key);
  t.run.busy = false;
  lamp(t);
  try {
    t.pty.kill();
  } catch {
    /* already gone */
  }
}

/** Every terminal of a session (it closed). */
export function killSessionTerminals(laneId: string) {
  for (const k of [...terms.keys()]) if (k.startsWith(`${laneId}#`)) killTerminal(k);
}

export function killAllTerminals() {
  for (const k of [...terms.keys()]) killTerminal(k);
}
