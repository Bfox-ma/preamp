/** IPC: the Servers screen and server rows, renaming, archiving, listing and previewing conversations. */
import { AcpEngine } from '../core/acpEngine';
import { CodexEngine } from '../core/codexEngine';
import { addLane, byId, DEMO, DEV, engineFor, focusLane, isDir, type Lane, laneName, laneOr, lanes, OWN_PROFILE, projectsDir, push, pushNow, save, SNAPSHOT, win } from './index';
import { allServers, type DevServer, restartServer, serverLog, serverLogFile } from './devservers';
import { closedMissing, closedName, dropClosedName, named, pruneClosedNames } from './closednames';
import { demoConversations, reopenDemo } from './demo';
import { conversations, invalidateConversations, type ResumeScope, type SessionSummary, transcriptIds } from './conversations';
import { watchConversations } from './convwatch';
import type { ReopenReply } from '../core/pastlist';
import { cleanPrompt, locateTranscript, transcriptFile } from '../core/session';
import { dirname, join } from 'node:path';
import { getSessionMessages, renameSession } from '@anthropic-ai/claude-agent-sdk';
import { handle, on, push as pushTo } from './ipc';
import { httpAsk } from './httpask';
import type { HttpAsk } from '../core/renderers';
import { listAgyConversations } from './agyAccount';
import { listCodexConversations } from './codexAccount';
import { listeners, processTable } from './ports';
import { mkdir, writeFile } from 'node:fs/promises';
import { shell } from 'electron';

// ---- the Servers screen and the server rows in Details (src/main/devservers.ts, docs/systems/dev-servers.md)

/** One server as the Servers screen and Details show it. */
export type ServerRow = DevServer & { laneName: string };
/** A listener on a dev port the app did not start: its session when its process runs under one, else its process. */
export type FoundServer = { port: number; pid: number; process: string; laneId?: string; laneName?: string };
export type ServersOverview = {
  servers: ServerRow[];
  found: FoundServer[];
  /** Sessions by id: name, folder and branch, for the group headers. */
  lanes: Record<string, { name: string; root: string; branch?: string }>;
};
/** Process names for listeners outside every session (processTable() takes ~1.6 s), kept a short while. */
let procNames: { at: number; map: Map<number, { ppid: number; name: string }> } | undefined;
/** Demo runs: two sessions' servers, one crashed, and a listener the app did not start (the Servers screen's shots). */
function demoServers(): ServersOverview {
  const a = lanes[0];
  const b = lanes[1] ?? lanes[0];
  if (!a) return { servers: [], found: [], lanes: {} };
  const t = Date.now();
  const row = (l: Lane, id: string, name: string, port: number, command: string, status: DevServer['status'], mins: number, code?: number): ServerRow => ({
    id, laneId: l.id, name, folder: l.meta.cwd, command, port, url: `http://localhost:${port}`, status, code, startedAt: t - mins * 60_000, logFile: '', laneName: laneName(l),
  });
  const servers = [
    row(a, 'demo-s1', 'backend', 8020, 'uvicorn app.main:app --port 8020', 'exited', 9, 1),
    row(a, 'demo-s2', 'frontend', 5199, 'npx vite --port 5199 --strictPort', 'running', 41),
    row(b, 'demo-s3', 'backend', 8000, 'uvicorn app.main:app --reload --port 8000', 'running', 134),
    row(b, 'demo-s4', 'frontend', 5170, 'npx vite --port 5170 --strictPort', 'starting', 0),
  ];
  const info: ServersOverview['lanes'] = {};
  for (const l of [a, b]) info[l.id] = { name: laneName(l), root: l.meta.worktree?.repo ?? l.meta.root, branch: l.meta.branch };
  return { servers, found: [{ port: 8080, pid: 22104, process: 'node' }], lanes: info };
}
handle('serversOverview', async (): Promise<ServersOverview> => {
  if (DEMO || SNAPSHOT) return demoServers();
  const servers = allServers().map((s) => ({ ...s, laneName: (byId(s.laneId) && laneName(byId(s.laneId)!)) || 'Closed session' }));
  const own = new Set(servers.filter((s) => s.status !== 'exited').map((s) => s.port));
  let found: FoundServer[] = [];
  if (!DEMO && !SNAPSHOT) {
    try {
      const ports = [...(await listeners())].filter(([port]) => !own.has(port));
      if (ports.some(([port]) => !lanes.some((l) => l.ports.some((p) => p.port === port))) && (!procNames || Date.now() - procNames.at > 15_000))
        procNames = { at: Date.now(), map: await processTable() };
      found = ports.map(([port, pid]) => {
        const l = lanes.find((x) => x.ports.some((p) => p.port === port));
        const name = l?.ports.find((p) => p.port === port)?.name ?? procNames?.map.get(pid)?.name.replace(/\.exe$/i, '') ?? 'unknown';
        return { port, pid, process: name, laneId: l?.id, laneName: l ? laneName(l) : undefined };
      });
    } catch {
      /* netstat failed: only the app's own servers */
    }
  }
  const ids = new Set([...servers.map((s) => s.laneId), ...found.flatMap((f) => (f.laneId ? [f.laneId] : []))]);
  const info: ServersOverview['lanes'] = {};
  for (const id of ids) {
    const l = byId(id);
    if (l) info[id] = { name: laneName(l), root: l.meta.worktree?.repo ?? l.meta.root, branch: l.meta.branch };
  }
  return { servers: servers.sort((a, b) => a.port - b.port), found: found.sort((a, b) => a.port - b.port), lanes: info };
});
/** A server's last output lines, for the open row's log. */
handle('serverLog', (serverId: string): string[] =>
  typeof serverId !== 'string'
    ? []
    : (DEMO || SNAPSHOT) && serverId === 'demo-s1'
      ? ['INFO:     Started server process [41288]', 'INFO:     Waiting for application startup.', "ERROR:    [Errno 10048] error while attempting to bind on address ('127.0.0.1', 8020): only one usage of each socket address is normally permitted", 'ERROR:    Application startup failed. Exiting.']
      : serverLog(serverId, 200),
);
/** Restart with its own command; the error text when it fails. */
handle('restartServer', async (serverId: string): Promise<string | undefined> => {
  if (typeof serverId !== 'string') return;
  const r = await restartServer(serverId);
  if (!r.ok) notice(r.text.split('\n')[0]);
  return r.ok ? undefined : r.text;
});
/** Full log: the log file in the user's editor (it lives in the app's data folder, outside every project). */
on('openServerLog', (serverId: string) => {
  const f = typeof serverId === 'string' ? serverLogFile(serverId) : undefined;
  if (f) void shell.openPath(f);
});

on('renameLane', (id: string, name: string) => {
  const l = lanes.find((x) => x.id === id);
  if (!l) return;
  l.name = name.trim() || undefined;
  save();
  push();
});
/** /resume's ctrl+e: archive or unarchive a conversation, writing the record the CLI writes. Demo runs write nothing. */
handle('archiveSession', async (laneId: string, sessionId: string, archived: boolean, dir?: string): Promise<boolean> => {
  if (!byId(laneId) || typeof sessionId !== 'string' || !/^[\w-]+$/.test(sessionId) || typeof archived !== 'boolean') return false;
  if (DEMO || SNAPSHOT) return true;
  const codexLane = byId(laneId)?.session;
  if (codexLane instanceof CodexEngine) return codexLane.archiveThread(sessionId, archived).finally(() => pastChanged({ others: true }));
  const file = transcriptFile(sessionId, typeof dir === 'string' ? dir : undefined);
  if (!file) return false;
  try {
    const folder = join(dirname(file), sessionId);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(join(folder, 'archived.json'), JSON.stringify({ archived, at: new Date().toISOString(), by: 'cli' }), { mode: 0o600 });
    pastChanged();
    return true;
  } catch {
    return false;
  }
});
/**
 * Saved conversations, read from the same ~/.claude/projects files as the CLI's /resume: this folder only,
 * this repo (the folder plus its git worktrees, the CLI's Ctrl+W), or every project (Ctrl+A).
 */
handle('listSessions', (laneId?: string, scope: ResumeScope = 'folder'): Promise<SessionSummary[]> => {
  const l = laneOr(laneId);
  // Demo and screenshot runs never read this PC's conversations.
  if (DEMO || SNAPSHOT) return Promise.resolve(DEMO ? demoConversations(scope === 'all' ? undefined : l.meta.cwd) : []);
  // A Codex session lists Codex's threads in its folder (thread/list), not Claude Code's conversations.
  if (l.session instanceof CodexEngine || l.session instanceof AcpEngine) return l.session.listThreads();
  const claude = conversations(projectsDir(), l.meta.cwd, scope === 'repo' || scope === 'all' ? scope : 'folder', true);
  // Every project (Home): Codex's threads and Antigravity's conversations with Claude Code's, newest first.
  if (scope !== 'all') return claude;
  return Promise.all([claude, otherConversations()]).then(([a, b]) => [...a, ...b].sort((x, y) => y.modified - x.modified));
});
/** What the sidebar was last sent, by id: reopenConversation takes the folder and the agent from here, not from the window. */
const known = new Map<string, SessionSummary>();
let pastRev = 0;
let watcher: { close(): void } | undefined;
/** On quit: its handle and its timers. */
export const stopWatching = () => watcher?.close();
/** The saved conversations changed: the window reads them again. others: one of Codex's or Antigravity's did. */
export function pastChanged({ closedLane, others }: { closedLane?: string; others?: boolean } = {}) {
  invalidateConversations();
  if (others) otherConvs = undefined;
  pushTo(win, 'pastChanged', ++pastRev, closedLane);
}
handle('pastConversations', async (others: boolean) => {
  const rev = pastRev;
  const send = (list: SessionSummary[]) => {
    if (others) known.clear();
    for (const x of list) known.set(x.id, x);
    return { list, defaultFolder: DEV, rev };
  };
  if (DEMO || SNAPSHOT) return send(DEMO ? named(demoConversations()) : []);
  const root = projectsDir();
  watcher ??= watchConversations(root, () => pastChanged());
  const claude = await conversations(root, DEV, 'all', true).catch(() => [] as SessionSummary[]);
  if (!others) return send(named(claude));
  if (closedMissing(claude)) pruneClosedNames(await transcriptIds(root));
  return send(named([...claude, ...(await otherConversations(600_000))]));
});
/** Codex's and Antigravity's homes are not under CLAUDE_CONFIG_DIR: a named profile asks them only when theirs is named too. */
const asksCodex = () => !OWN_PROFILE || !!process.env.CODEX_HOME;
const asksAgy = () => !OWN_PROFILE;
/** Codex threads and Antigravity conversations, read at most once a minute (each list starts or asks an agent). */
let otherConvs: { at: number; list: Promise<SessionSummary[]> } | undefined;
function otherConversations(maxAge = 60_000): Promise<SessionSummary[]> {
  if (otherConvs && Date.now() - otherConvs.at < maxAge) return otherConvs.list;
  const tag = (engine: 'codex' | 'antigravity') => (xs: { id: string; title: string; modified: number; cwd?: string }[]) => xs.map((x) => ({ ...x, engine }));
  const list = Promise.all([
    asksCodex() ? listCodexConversations().then(tag('codex'), () => []) : [],
    asksAgy() ? listAgyConversations().then(tag('antigravity'), () => []) : [],
  ]).then((xs) => xs.flat() as SessionSummary[]);
  otherConvs = { at: Date.now(), list };
  return list;
}
/** /resume's Ctrl+R: the conversation's title, written the way the CLI writes it (a custom-title line). Demo runs write nothing. */
handle('renameSession', async (laneId: string, sessionId: string, title: string, dir?: string): Promise<boolean> => {
  if (!byId(laneId) || typeof sessionId !== 'string' || !/^[\w-]+$/.test(sessionId) || typeof title !== 'string' || !title.trim()) return false;
  if (DEMO || SNAPSHOT) return true;
  const codexLane = byId(laneId)?.session;
  if (codexLane instanceof CodexEngine) return codexLane.renameThread(sessionId, title.trim().slice(0, 200)).finally(() => (dropClosedName(sessionId), pastChanged({ others: true })));
  try {
    await renameSession(sessionId, title.trim().slice(0, 200), typeof dir === 'string' && dir ? { dir } : undefined);
    dropClosedName(sessionId);
    pastChanged();
    return true;
  } catch {
    return false;
  }
});
/** /resume's Space: the conversation read back for the preview (your prompts, Claude's text, its tool calls by name). */
export type PreviewRow = { role: 'user' | 'assistant' | 'tool'; text: string };
handle('sessionPreview', async (laneId: string, sessionId: string, dir?: string): Promise<{ rows: PreviewRow[]; count: number } | null> => {
  if (!byId(laneId) || typeof sessionId !== 'string' || !/^[\w-]+$/.test(sessionId)) return null;
  const codexLane = byId(laneId)?.session;
  if (codexLane instanceof CodexEngine) return codexLane.previewThread(sessionId);
  try {
    const msgs = await getSessionMessages(sessionId, typeof dir === 'string' && dir ? { dir } : undefined);
    const rows: PreviewRow[] = [];
    for (const m of msgs) {
      if (m.parent_tool_use_id) continue;
      const content = (m.message as { content?: unknown } | undefined)?.content;
      const blocks: { type?: string; text?: string; name?: string }[] = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
      for (const b of blocks) {
        if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
          const text = m.type === 'user' ? cleanPrompt(b.text) : b.text.trim();
          if (text && !(m.type === 'user' && text.startsWith('<'))) rows.push({ role: m.type === 'user' ? 'user' : 'assistant', text: text.slice(0, 4000) });
        } else if (b.type === 'tool_use' && typeof b.name === 'string') rows.push({ role: 'tool', text: b.name });
      }
    }
    return { rows: rows.slice(-400), count: msgs.filter((m) => m.type !== 'system' && !m.parent_tool_use_id).length };
  } catch {
    return null;
  }
});
/** A conversation from another folder: a new session there (the CLI needs a cd for it too). fork: a copy that goes
 *  its own way from the next prompt, the original left as it is (every engine's load() takes the plan). */
handle('openSessionIn', (cwd: string, id: string, accountFrom?: string, engine?: string, fork?: boolean) => {
  if (!cwd || !isDir(cwd)) return false;
  // A Codex thread or an Antigravity conversation opens on its own engine.
  const other = engine === 'codex' || engine === 'antigravity' ? engine : undefined;
  const from = fork === true ? { plan: { sessionId: id, fork: true } } : other ? { sessionId: id } : { sessionId: id, follow: 'pick' as const };
  const { name, autoName } = fork === true ? {} : closedName(id);
  addLane(cwd, { ...from, name, autoName, ...agentOf(other, byId(accountFrom)), focus: true });
  pushNow();
  return true;
});
/**
 * A conversation runs on its own agent: addLane() would take the agent from the account, so the asking session's is
 * passed on only when it is one of Claude Code's and so is the conversation.
 */
const agentOf = (engine: 'codex' | 'antigravity' | undefined, from?: Lane) => (engine ? { engine } : { accountId: from && !engineFor(from.meta.accountId) ? from.meta.accountId : undefined });
handle('reopenConversation', async (laneId: string, id: string): Promise<ReopenReply> => {
  const from = byId(laneId);
  const x = known.get(id);
  if (!from || !x) return { ok: false, why: 'load' };
  const open = lanes.find((l) => (l.session.state.sessionId ?? l.session.state.loading?.sessionId) === id);
  if (open) return focusLane(open.id), { ok: true, laneId: open.id };
  const cwd = x.cwd || DEV;
  if (!isDir(cwd)) return { ok: false, why: 'folder' };
  const agent = agentOf(x.engine, from);
  if (DEMO) return { ok: true, laneId: reopenDemo(x, agent) };
  if (!x.engine && !(await locateTranscript(id, cwd))) {
    pastChanged();
    return { ok: false, why: 'load' };
  }
  const { name, autoName } = closedName(id);
  // Codex and Antigravity say in the transcript why a conversation of theirs did not open.
  const l = addLane(cwd, { sessionId: id, ...(x.engine ? {} : { follow: 'pick' as const }), name, autoName, ...agent, focus: true, onLoadError: () => notice(`Could not read ${JSON.stringify(x.title)}`) });
  pushNow();
  return { ok: true, laneId: l.id };
});

/** A short line in the window's status bar. */
export const notice = (text: string) => pushTo(win, 'notice', text);
/** A Request rack's Send in the chat. */
handle('httpSend', (laneId: string, ask: HttpAsk) => (DEMO ? { error: 'Demo run: nothing is sent.' } : byId(laneId) ? httpAsk(ask) : { error: 'That session is closed.' }));
