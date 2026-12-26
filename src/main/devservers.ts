// Dev servers the app runs for its sessions (the dev_server tool): Claude asks for a server by command, the app
// picks a free port by the user's ports rules (never one another process listens on, never another session's;
// the port this folder used last time when it is free), sets the tab title, starts it, waits until it listens and
// answers with the URL. The app owns the process: its output goes to a log file, the session's ports show it,
// Stop ends its whole tree, and closing the session (or the app) stops it. See docs/systems/dev-servers.md.
import { streamHider } from '../core/secrets';
import { app } from 'electron';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';

export type ServerKind = 'frontend' | 'backend';
/** A dev_server call, as the session hands it to the app (folder resolved against the session folder). */
export type ServerAsk = { action: 'start' | 'stop' | 'list' | 'logs'; command?: string; name?: string; folder: string; kind?: ServerKind };
export type DevServer = {
  id: string;
  laneId: string;
  name: string;
  folder: string;
  command: string;
  port: number;
  url: string;
  pid?: number;
  status: 'starting' | 'running' | 'exited';
  code?: number | null;
  startedAt: number;
  /** When it exited (a crashed server stays listed until it is restarted or dismissed). */
  endedAt?: number;
  logFile: string;
};
export type ServerHost = {
  /** What request_env granted a session (src/main/secrets.ts). */
  secrets: (laneId: string) => { env: Record<string, string> } | undefined;
  /** Ports something listens on now (the dev ranges; netstat). */
  listening(): Promise<Set<number>>;
  /** The session's name, for the browser tab title. */
  laneName(laneId: string): string;
  /** Something about the servers changed (push the sessions). */
  changed(): void;
  demo: boolean;
};

/** The user's dev port ranges (~/.claude/scripts/ports.ps1): Vite-style frontends and API backends. */
const RANGES: Record<ServerKind, [number, number]> = { frontend: [5170, 5199], backend: [8000, 8099] };
const READY_MS = 60_000;
const LOG_LINES = 400;

let host: ServerHost;
type Held = DevServer & { proc?: ChildProcess; lines: string[]; ask: ServerAsk };
const servers = new Map<string, Held>();
let seq = 0;

const dir = () => join(app.getPath('userData'), 'servers');
const stickyFile = () => join(app.getPath('userData'), 'ports.json');
const keyOf = (folder: string, name: string) => `${resolve(folder).toLowerCase()}|${name.toLowerCase()}`;
function sticky(): Record<string, number> {
  try {
    return JSON.parse(readFileSync(stickyFile(), 'utf8')) as Record<string, number>;
  } catch {
    return {};
  }
}
function remember(folder: string, name: string, port: number) {
  if (host.demo) return;
  const all = sticky();
  all[keyOf(folder, name)] = port;
  try {
    writeFileSync(stickyFile(), JSON.stringify(all, null, 2));
  } catch {
    /* the next start picks a port again */
  }
}

/** Demo runs: a server with no process behind it. */
export function seedServer(s: Omit<DevServer, 'url' | 'logFile'>, lines: string[]) {
  servers.set(s.id, { ...s, url: `http://localhost:${s.port}`, logFile: '', lines, ask: { action: 'start', command: s.command, name: s.name, folder: s.folder } });
}

export function initServers(h: ServerHost) {
  host = h;
  app.on('will-quit', stopAllServers);
}

/** Backends by their command; everything else is a frontend. */
const kindOf = (cmd: string): ServerKind => (/\b(uvicorn|gunicorn|hypercorn|fastapi|flask|django|manage\.py|python|py|rails|dotnet|go run|cargo run)\b/i.test(cmd) ? 'backend' : 'frontend');

/** The command with the port in it: {port} replaced, else the flag added for Vite and uvicorn, else PORT only. */
function withPort(cmd: string, port: number): string {
  if (cmd.includes('{port}')) return cmd.split('{port}').join(String(port));
  if (/--port\b/.test(cmd)) return cmd.replace(/--port[= ]\d+/, `--port ${port}`);
  if (/\bvite\b/.test(cmd)) return `${cmd} --port ${port} --strictPort`;
  if (/\bnpm run dev\b|\bpnpm( run)? dev\b|\byarn dev\b/.test(cmd)) return `${cmd}${/\bnpm\b/.test(cmd) ? ' --' : ''} --port ${port} --strictPort`;
  if (/\buvicorn\b/.test(cmd)) return `${cmd} --port ${port}`;
  return cmd;
}

/** Is something accepting connections on this port (IPv4 or IPv6 localhost)? */
function answers(port: number): Promise<boolean> {
  const one = (h: string) =>
    new Promise<boolean>((res) => {
      const s = connect({ host: h, port });
      const done = (ok: boolean) => (s.destroy(), res(ok));
      s.once('connect', () => done(true));
      s.once('error', () => done(false));
      s.setTimeout(800, () => done(false));
    });
  return Promise.all([one('127.0.0.1'), one('::1')]).then(([a, b]) => a || b);
}

async function pickPort(kind: ServerKind, folder: string, name: string): Promise<number | undefined> {
  const busy = await host.listening();
  for (const s of servers.values()) if (s.status !== 'exited') busy.add(s.port);
  const [lo, hi] = RANGES[kind];
  const want = sticky()[keyOf(folder, name)];
  if (want && want >= lo && want <= hi && !busy.has(want) && !(await answers(want))) return want;
  for (let p = lo; p <= hi; p++) if (!busy.has(p) && !(await answers(p))) return p;
  return undefined;
}

/** End a process and everything it started (npm -> node -> esbuild...). */
function killTree(pid: number) {
  return new Promise<void>((res) => execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => res()));
}

const tail = (s: { lines: string[] }, n = 30) => s.lines.slice(-n).join('\n');
const line = (s: DevServer) => `${s.name}: ${s.url} (${s.status}${s.status === 'exited' ? `, code ${s.code ?? '?'}` : ''}) in ${s.folder}\n  ${s.command}\n  log: ${s.logFile}`;

/** The dev_server tool's answer for one session. */
export async function serverTool(laneId: string, a: ServerAsk): Promise<{ ok: boolean; text: string }> {
  const mine = () => [...servers.values()].filter((s) => s.laneId === laneId);
  const name = (a.name?.trim() || 'dev').slice(0, 40);
  const same = () => mine().find((s) => s.name.toLowerCase() === name.toLowerCase());
  if (a.action === 'list') {
    const all = mine();
    return { ok: true, text: all.length ? all.map(line).join('\n') : 'No dev servers running for this session.' };
  }
  if (a.action === 'logs') {
    const s = same() ?? mine()[0];
    return s ? { ok: true, text: `${line(s)}\n\nLast output:\n${tail(s, 60) || '(none yet)'}` } : { ok: false, text: 'No dev server with that name in this session.' };
  }
  if (a.action === 'stop') {
    const s = same();
    if (!s) return { ok: false, text: `No dev server named ${name} in this session.` };
    await stopServer(s.id);
    return { ok: true, text: `Stopped ${s.name} (${s.url}).` };
  }
  // start
  const command = a.command?.trim();
  if (!command) return { ok: false, text: 'command is required to start a server.' };
  // A missing folder makes the spawn fail as 'cmd.exe ENOENT', which reads like a missing shell: say what it is.
  try {
    if (!statSync(a.folder).isDirectory()) throw new Error();
  } catch {
    return { ok: false, text: `Folder not found: ${a.folder} (a relative folder is resolved against the session folder).` };
  }
  const old = same();
  if (old) await stopServer(old.id);
  const kind = a.kind ?? kindOf(command);
  const port = await pickPort(kind, a.folder, name);
  if (!port) return { ok: false, text: `No free port in ${RANGES[kind].join('-')}.` };
  const id = `s${++seq}`;
  mkdirSync(dir(), { recursive: true });
  const s: Held = {
    id,
    laneId,
    name,
    folder: a.folder,
    command: withPort(command, port),
    port,
    url: `http://localhost:${port}/`,
    status: 'starting',
    startedAt: Date.now(),
    logFile: join(dir(), `${laneId}-${name.replace(/[^\w.-]+/g, '_')}.log`),
    lines: [],
    ask: { action: 'start', command, name, folder: a.folder, kind: a.kind },
  };
  servers.set(id, s);
  writeFileSync(s.logFile, `> ${s.command}\n  (in ${s.folder}, port ${port})\n\n`);
  const title = host.laneName(laneId);
  // Secrets the user allowed this session (request_env): in the server's environment, never in its log.
  const secrets = host.secrets(laneId);
  const proc = spawn(s.command, {
    cwd: s.folder,
    shell: true,
    windowsHide: true,
    env: { ...process.env, ...secrets?.env, PORT: String(port), VITE_TAB_TITLE: title, BROWSER: 'none', FORCE_COLOR: '0', NO_COLOR: '1' },
  });
  s.proc = proc;
  s.pid = proc.pid;
  const put = (text: string) => {
    try {
      appendFileSync(s.logFile, text);
    } catch {
      /* log file busy */
    }
    s.lines.push(...text.split(/\r?\n/).filter((x) => x.trim()));
    if (s.lines.length > LOG_LINES) s.lines.splice(0, s.lines.length - LOG_LINES);
  };
  // One per stream: a value cut in two by a chunk is still found.
  const out = streamHider(secrets?.env ?? {}, put);
  const err = streamHider(secrets?.env ?? {}, put);
  const take = (to: typeof out) => (b: Buffer) => to.push(b.toString('utf8').replace(/\x1b\[[0-9;]*[A-Za-z]/g, ''));
  proc.stdout?.on('data', take(out));
  proc.stderr?.on('data', take(err));
  proc.on('close', () => (out.end(), err.end()));
  proc.on('exit', (code) => {
    s.status = 'exited';
    s.code = code;
    s.endedAt ??= Date.now();
    s.proc = undefined;
    host.changed();
  });
  // A spawn that fails never exits: count it as one, so the start fails now instead of after the ready wait.
  proc.on('error', (e) => {
    put(`\n${e.message}\n`);
    if (s.status === 'starting') {
      s.status = 'exited';
      s.endedAt = Date.now();
      s.proc = undefined;
      host.changed();
    }
  });
  host.changed();
  // Ready when the port answers; an exit first is a failure, with its output.
  const until = Date.now() + READY_MS;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 700));
    if (s.status === 'exited') {
      // Kept as a crashed server: the session's Details and the Servers screen show its output and Restart.
      host.changed();
      return { ok: false, text: `${name} exited (code ${s.code ?? '?'}) before it listened on ${port}.\n${s.command}\n\nLast output:\n${tail(s) || '(none)'}` };
    }
    if (await answers(port)) {
      s.status = 'running';
      remember(a.folder, name, port);
      host.changed();
      return { ok: true, text: `${name} is running at ${s.url} (port ${port}, browser tab title "${title}"). Log: ${s.logFile}. The user can open it from the session's servers; it stops when the session closes.` };
    }
  }
  return { ok: true, text: `${name} started but nothing listens on ${port} after ${READY_MS / 1000} s; it keeps running. If it picked another port it ignored the one given: pass {port} in the command. Last output:\n${tail(s) || '(none)'}` };
}

export async function stopServer(id: string) {
  const s = servers.get(id);
  if (!s) return;
  servers.delete(id);
  if (s.pid && s.status !== 'exited') await killTree(s.pid);
  host.changed();
}
export function stopLaneServers(laneId: string) {
  for (const s of [...servers.values()]) if (s.laneId === laneId) void stopServer(s.id);
}
export function stopAllServers() {
  for (const s of servers.values()) if (s.pid && s.status !== 'exited') execFile('taskkill', ['/PID', String(s.pid), '/T', '/F'], { windowsHide: true }, () => {});
  servers.clear();
}
const pub = ({ proc: _p, lines: _l, ask: _a, ...s }: Held): DevServer => s;
/** A session's servers that exited (crashed or ended), until restarted or dismissed. */
export function laneCrashed(laneId: string): DevServer[] {
  return [...servers.values()].filter((s) => s.laneId === laneId && s.status === 'exited').map(pub);
}
/** Every server the app runs or ran, for the Servers screen. */
export function allServers(): DevServer[] {
  return [...servers.values()].map(pub);
}
/** A server's last output lines (at most n). */
export function serverLog(id: string, n = 200): string[] {
  return servers.get(id)?.lines.slice(-n) ?? [];
}
export const serverLogFile = (id: string) => servers.get(id)?.logFile;
/** Start a server again with the command, name and folder it was started with (a new port only if its own is taken). */
export async function restartServer(id: string): Promise<{ ok: boolean; text: string }> {
  const s = servers.get(id);
  if (!s) return { ok: false, text: 'That server is gone.' };
  if (host.demo) return { ok: false, text: 'Demo run: nothing is started.' };
  return serverTool(s.laneId, s.ask);
}
/** A session's servers (running or starting), for its ports and Details. */
export function laneServers(laneId: string): DevServer[] {
  return [...servers.values()].filter((s) => s.laneId === laneId && s.status !== 'exited').map(pub);
}
/** Every server's process id with its session, for lane-pids.json (the user's ports.ps1 reads it). */
export function serverPids(): { pid: number; laneId: string }[] {
  return [...servers.values()].filter((s) => s.pid && s.status !== 'exited').map((s) => ({ pid: s.pid!, laneId: s.laneId }));
}
