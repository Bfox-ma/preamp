/** IPC: the Usage screen and limit pace, the context report, GitHub accounts and logins, terminals, session records. */
import { AGY_MISSING, findAgy } from '../core/agy';
import type { ContextReport } from '../core/session';
import { repoRootOf, byId, DEMO, laneEnv, laneName, lanes, limitsSeen, push, SNAPSHOT, win } from './index';
import { ghExecutable, type GithubWire, githubWire, loadGithub, reloadGithub, setGithubPick } from './github';
import { demoUsage, type LimitPace, limitPace, usageIn, type UsageWire } from './usage';
import type { Push } from '../shared/ipc';
import { reading, readWholeRecord, type RecordWire } from './agenttools';
import { app } from 'electron';
import { findCodex } from '../core/codex';
import { handle, on, push as pushTo } from './ipc';
import { killTerminal, resizeTerminal, shellInfos, startTerminal, writeTerminal } from './terminals';
import { listAccounts } from './accounts';
import { pollAgy, pollCodex } from './limits';
import { spawn as ptySpawn } from '@lydell/node-pty';
import { recordOf } from './record';

/** The Usage screen (usage.ts): today (5-minute slots), the last 7 days (hourly) or 30 days (6-hourly). */
export type { UsageWire, UsageRow } from './usage';
/** The limits hover card: where each account's 5-hour window is heading (usage.ts samples). */
handle('limitPace', (): Record<string, LimitPace> => (DEMO || SNAPSHOT ? demoPace() : limitPace()));
function demoPace(): Record<string, LimitPace> {
  const pace: Record<string, LimitPace> = {};
  for (const [id, lim] of Object.entries(limitsSeen)) {
    const f = lim.five_hour?.pct;
    if (f !== undefined) pace[id] = f > 60 ? { pace: 112, outAt: Date.now() + 48 * 60_000 } : { pace: Math.round(f * 1.7) };
  }
  return pace;
}
handle('usage', (range: string): UsageWire => {
  const now = Date.now();
  if (DEMO || SNAPSHOT) demoUsage(lanes.map(laneName));
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  if (range === '7d') return usageIn(now - 7 * 86_400_000, now, 3_600_000);
  if (range === '30d') return usageIn(now - 30 * 86_400_000, now, 6 * 3_600_000);
  return usageIn(day.getTime(), now, 300_000);
});
/** Demo data for the Context display: a long session that read one big file twice and carries unused MCP servers. */
function demoContext(used: number, max: number): ContextReport {
  const total = used || 380_000;
  const now = Date.now();
  const steps = Array.from({ length: 41 }, (_, i) => {
    const jump = i >= 33 ? 81_000 : i >= 27 ? 75_000 : i >= 19 ? 60_000 : i >= 7 ? 31_000 : 0;
    return { at: now - (41 - i) * 90_000, tokens: Math.round(80_000 + i * 5_200 + jump), label: i === 7 ? 'Read index.ts' : i === 19 ? 'Read index.ts' : i === 27 ? 'Bash output' : i === 33 ? 'Read strip-after.png' : undefined };
  });
  steps[40].tokens = total;
  return {
    model: 'claude-opus-5-5',
    used: total,
    max: max || 1_000_000,
    compactAt: Math.round((max || 1_000_000) * 0.953),
    cats: [
      { id: 'system_prompt', name: 'System prompt', tokens: 6_200 },
      { id: 'system_tools', name: 'System tools', tokens: 18_400 },
      { id: 'mcp_tools', name: 'MCP tools', tokens: 41_000 },
      { id: 'memory_files', name: 'Memory files', tokens: 9_800 },
      { id: 'skills', name: 'Skills', tokens: 3_100 },
      { id: 'messages', name: 'Messages', tokens: total - 78_500 },
    ],
    mcp: [
      { server: 'outlook', tokens: 24_300, used: false },
      { server: 'playwright', tokens: 12_100, used: false },
      { server: 'sessions', tokens: 4_600, used: true },
    ],
    memory: [
      { path: 'C:/Users/me/.claude/projects/C--Dev/memory/MEMORY.md', tokens: 6_800 },
      { path: 'C:/Dev/preamp/CLAUDE.md', tokens: 2_100 },
      { path: 'C:/Users/me/.claude/CLAUDE.md', tokens: 900 },
    ],
    messages: { toolResults: 214_000, toolCalls: 9_500, attachments: 18_200, assistant: 41_800, user: 18_000 },
    items: [
      { kind: 'tool', name: 'Bash', tokens: 3_900 },
      { kind: 'skill', name: 'mockups', tokens: 1_200 },
      { kind: 'tool', name: 'Workflow', tokens: 2_600 },
    ],
    totals: [
      { label: 'Read index.ts', tokens: 88_300, count: 3, rereads: 1 },
      { label: 'Bash output', tokens: 31_600, count: 14, rereads: 0 },
      { label: 'Read styles.css', tokens: 19_400, count: 2, rereads: 0 },
      { label: 'Read strip-after.png', tokens: 12_200, count: 2, rereads: 0 },
      { label: 'Read Details.tsx', tokens: 8_100, count: 2, rereads: 0 },
    ],
    steps,
    costs: [
      { id: 'c1', label: 'Read index.ts', tokens: 31_200, step: 7 },
      { id: 'c2', label: 'Read index.ts', tokens: 28_900, step: 19, reread: 12 },
      { id: 'c3', label: 'Bash output', tokens: 14_800, step: 27 },
      { id: 'c4', label: 'Read strip-after.png', tokens: 6_100, step: 33 },
    ],
  };
}

/** GitHub account per project (src/main/github.ts): pick one for a project (null: gh's active account), add one. A
 *  pick restarts that project's sessions' Claude processes with the account's token and commit identity. */
on('setGithubAccount', (root: string, login: string | null) => {
  if (typeof root !== 'string' || !root) return;
  setGithubPick(root, typeof login === 'string' ? login : null, !DEMO && !SNAPSHOT);
  const k = root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  for (const l of lanes) {
    const r = repoRootOf(l) ?? l.meta.root;
    if (r && r.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === k) l.session.setEnv(laneEnv(l));
  }
  push();
});
/** The Terminal tab (src/main/terminals.ts): a session's shells, keyed '<session id>#<n>', in its folder with its
 *  environment. termStart returns what it printed so far (to redraw); output streams as termData, the end as termExit. */
const termLane = (key: unknown) => (typeof key === 'string' ? byId(key.split('#')[0]) : undefined);
handle('termShells', () => shellInfos());
handle('termStart', (key: string, shellId: string | undefined, cols: number, rows: number): string => {
  const l = termLane(key);
  if (!l) return '';
  return startTerminal(key, shellId, l.meta.cwd, laneEnv(l), cols, rows, (ch, ...a) => pushTo(win, ch, ...a));
});
on('termInput', (key: string, data: string) => {
  if (termLane(key) && typeof data === 'string') writeTerminal(key, data);
});
on('termResize', (key: string, cols: number, rows: number) => {
  if (termLane(key)) resizeTerminal(key, cols, rows);
});
on('termKill', (key: string) => {
  if (termLane(key)) killTerminal(key);
});
on('reloadGithub', () => {
  if (!DEMO && !SNAPSHOT) reloadGithub();
});
/** Add a GitHub account in the app (2026-12-17): `gh auth login --web` on a pseudo console, drawn in a small terminal in
 *  a dialog (GhLogin.tsx). gh keeps the token in its own store; nothing here reads gh's output for it. When gh exits the
 *  accounts are read again, and the login that was not there before (or gh's active one after a clean exit) comes back. */
let ghPty: import('@lydell/node-pty').IPty | undefined;
on('ghLoginStart', (cols: number, rows: number, kind?: string) => {
  const send = <K extends keyof Push>(ch: K, ...a: Push[K]) => pushTo(win, ch, ...a);
  if (DEMO || SNAPSHOT) return void send('ghLoginDone', { ok: false, error: 'Demo runs do not sign in.' });
  ghPty?.kill();
  // The same dialog signs in to Codex (`codex login`) and Antigravity (`agy login`): each CLI keeps its own login.
  if (kind === 'codex' || kind === 'antigravity') return agentLogin(kind, cols, rows, send);
  const before = new Set(githubWire().accounts.map((a) => a.login));
  try {
    const vars: Record<string, string> = {};
    // A token in the environment makes gh refuse to log in; the session's own GitHub env is not used here.
    const drop = new Set(['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']);
    for (const [k, v] of Object.entries(process.env)) if (typeof v === 'string' && k && !k.startsWith('=') && !drop.has(k)) vars[k] = v;
    const args = ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'];
    const p = (ghPty = ptySpawn(ghExecutable(), args, { name: 'xterm-256color', cols: Math.max(40, cols | 0 || 96), rows: Math.max(8, rows | 0 || 12), cwd: app.getPath('home'), env: vars }));
    p.onData((d) => send('ghLoginData', d));
    p.onExit(({ exitCode }) => {
      const mine = ghPty === p;
      if (mine) ghPty = undefined;
      void loadGithub().then(() => {
        push();
        if (!mine) return;
        const now = githubWire().accounts;
        const added = now.find((a) => !before.has(a.login));
        const login = added?.login ?? (exitCode === 0 ? now.find((a) => a.active)?.login : undefined);
        send('ghLoginDone', login ? { ok: true, login, added: !!added } : { ok: false, error: exitCode === 0 ? 'gh finished, but no new account showed up.' : 'Sign-in ended before it finished. Try again.' });
      });
    });
  } catch (err) {
    send('ghLoginDone', { ok: false, error: `Could not run gh: ${err instanceof Error ? err.message : String(err)}. Is the GitHub CLI installed?` });
  }
});
on('ghLoginInput', (data: string) => typeof data === 'string' && ghPty?.write(data));
export function killGhLoginPty() {
  const p = ghPty;
  ghPty = undefined;
  try {
    p?.kill();
  } catch {
    /* already gone */
  }
}
on('ghLoginStop', () => killGhLoginPty());
function agentLogin(kind: 'codex' | 'antigravity', cols: number, rows: number, send: <K extends keyof Push>(ch: K, ...a: Push[K]) => void) {
  const name = kind === 'codex' ? 'Codex' : 'Antigravity';
  const exe = kind === 'codex' ? findCodex() : findAgy();
  if (!exe) return void send('ghLoginDone', { ok: false, error: kind === 'codex' ? 'Codex is not installed (npm i -g @openai/codex).' : AGY_MISSING });
  try {
    const vars: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (typeof v === 'string' && k && !k.startsWith('=') && k !== 'CLAUDE_CODE_OAUTH_TOKEN') vars[k] = v;
    // npm's codex.cmd shim runs through cmd.exe; agy.exe directly.
    const [file, args] = exe.shell ? ['cmd.exe', ['/d', '/s', '/c', `"${exe.file}" login`]] : [exe.file, ['login']];
    const p = (ghPty = ptySpawn(file, args, { name: 'xterm-256color', cols: Math.max(40, cols | 0 || 96), rows: Math.max(8, rows | 0 || 12), cwd: app.getPath('home'), env: vars }));
    p.onData((d) => send('ghLoginData', d));
    p.onExit(async ({ exitCode }) => {
      const mine = ghPty === p;
      if (mine) ghPty = undefined;
      if (kind === 'codex') await pollCodex();
      else await pollAgy(true);
      push();
      if (!mine) return;
      const ok = kind === 'codex' ? !!listAccounts().codex : !!listAccounts().agy;
      send('ghLoginDone', ok ? { ok: true, login: name } : { ok: false, error: exitCode === 0 ? `${name} finished, but is not signed in yet.` : 'Sign-in ended before it finished. Try again.' });
    });
  } catch (err) {
    send('ghLoginDone', { ok: false, error: `Could not run ${name}: ${err instanceof Error ? err.message : String(err)}` });
  }
}
/** Demo GitHub accounts: a work login in an organisation and a personal one; the demo projects split between them. */
export type { GithubWire } from './github';
export function demoGithub(keys: string[]): GithubWire {
  const reach = keys.find((k) => k.includes('reach')) ?? 'c:/dev/acme-reach';
  const preamp = keys.find((k) => k.endsWith('/preamp')) ?? 'c:/dev/preamp';
  return {
    accounts: [
      { login: 'alex-work', name: 'Alex Rivera', id: 1, kind: 'work', org: 'acme-eng', active: true },
      { login: 'alex-dev', name: 'Alex', id: 2, kind: 'personal', active: false },
    ],
    byProject: { [preamp]: 'alex-dev', [reach]: 'alex-dev' },
    owners: { [reach]: 'acme-eng', [preamp]: 'alex-dev' },
  };
}

/** The Context display (Details' CONTEXT readout): the session's breakdown and measured steps. */
handle('contextReport', async (laneId: string): Promise<ContextReport | null> => {
  const l = byId(laneId);
  if (!l) return null;
  if (DEMO || SNAPSHOT) return demoContext(l.session.state.ctxTokens, l.session.state.ctxMax);
  return l.session.contextReport();
});
/** A session's record (record.ts) for the Changes tab. */
handle('sessionRecord', (laneId: string): RecordWire | null => {
  const l = byId(laneId);
  const sid = l?.session.state.sessionId;
  if (!l || !sid) return null;
  return { ...recordOf(sid), reading: reading.has(sid) };
});
handle('readRecord', (laneId: string) => {
  const l = byId(laneId);
  return l ? readWholeRecord(l) : { ok: false, error: 'No such session.' };
});
