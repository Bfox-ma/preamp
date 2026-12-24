/** Dev servers per session: lane-pids.json for ports.ps1, laterWriter (debounced atomic state files), the dev port scan. */
import { byId, DEMO, laneName, lanes, push, SNAPSHOT } from './index';
import { app } from 'electron';
import { execOff } from './exec';
import { join } from 'node:path';
import { renameSync, writeFileSync } from 'node:fs';
import { serverPids } from './devservers';
import { writeFile } from 'node:fs/promises';

// ---------------------------------------------------------------- dev servers per lane

/**
 * Which Claude process belongs to which lane, for ~/.claude/scripts/ports.ps1: without it a server
 * started from a lane is attributed to the nearest C:\Dev path in its process tree, which is Preamp's own.
 */
const pidFile = () => join(app.getPath('userData'), 'lane-pids.json');
// The app's own dev servers are listed too: their process tree runs back to the app, not to a Claude process.
export const pidsWriter = laterWriter(
  pidFile,
  () =>
    JSON.stringify(
      [
        ...lanes.filter((l) => l.pid).map((l) => ({ pid: l.pid, lane: laneName(l), root: l.meta.root })),
        ...serverPids().flatMap((s) => {
          const l = byId(s.laneId);
          return l ? [{ pid: s.pid, lane: laneName(l), root: l.meta.root, server: true }] : [];
        }),
      ],
      null,
      2,
    ),
  150,
);
export function writePids() {
  if (SNAPSHOT || DEMO) return;
  pidsWriter.schedule();
}

/**
 * A small state file written off the main thread: debounced (delay ms after the last change), atomically
 * (temp file, then rename; a plain write when the rename is refused, e.g. a reader has it open), one write at
 * a time. flush() writes a pending change synchronously (on quit).
 */
export function laterWriter(file: () => string, body: () => string, delay: number) {
  let timer: NodeJS.Timeout | undefined;
  let chain = Promise.resolve();
  /** Bumped by every write, so an older write that finishes late never replaces a newer one. */
  let gen = 0;
  const write = async (text: string, mine: number) => {
    const f = file();
    const tmp = `${f}.${process.pid}.tmp`;
    try {
      await writeFile(tmp, text);
      if (mine !== gen) return;
      // Sync, so nothing can run between the generation check and the swap.
      try {
        renameSync(tmp, f);
      } catch {
        writeFileSync(f, text);
      }
    } catch {
      /* best effort */
    }
  };
  return {
    schedule() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        const text = body();
        const mine = ++gen;
        chain = chain.then(() => write(text, mine));
      }, delay);
    },
    flush() {
      if (!timer) return;
      clearTimeout(timer);
      timer = undefined;
      gen++;
      try {
        writeFileSync(file(), body());
      } catch {
        /* best effort */
      }
    },
  };
}

// Listening dev ports via netstat (well under a second; Get-NetTCPConnection takes ~35 s here).
const inDevRange = (p: number) => (p >= 5170 && p <= 5199) || (p >= 8000 && p <= 8099);
function run(cmd: string, args: string[]): Promise<string> {
  return execOff(cmd, args, { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 });
}
export async function listeners(): Promise<Map<number, number>> {
  const out = await run('netstat', ['-ano', '-p', 'TCP']);
  const m = new Map<number, number>();
  for (const line of out.split(/\r?\n/)) {
    const c = line.trim().split(/\s+/);
    if (c[0] !== 'TCP' || c[3] !== 'LISTENING') continue;
    const port = Number(c[1].slice(c[1].lastIndexOf(':') + 1));
    if (inDevRange(port) && !m.has(port)) m.set(port, Number(c[4]));
  }
  return m;
}
// Process tree (pid -> parent, name) via CIM: ~1.6 s, so only re-read when listeners or lanes change.
export async function processTable(): Promise<Map<number, { ppid: number; name: string }>> {
  const out = await run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    'Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name | ForEach-Object { "$($_.ProcessId),$($_.ParentProcessId),$($_.Name)" }',
  ]);
  const t = new Map<number, { ppid: number; name: string }>();
  for (const line of out.split(/\r?\n/)) {
    const [pid, ppid, ...name] = line.trim().split(',');
    if (pid) t.set(Number(pid), { ppid: Number(ppid), name: name.join(',') });
  }
  return t;
}
let scanning = false;
let lastKey = '';
let scannedAt = 0;
let scannedPids = '';
export async function scanPorts() {
  if (scanning || !lanes.some((l) => l.pid)) return;
  // netstat is a process spawn: at most every 5 s unless a lane's Claude process changed.
  const pids = lanes.map((l) => l.pid ?? 0).join(',');
  if (pids === scannedPids && Date.now() - scannedAt < 5000) return;
  scannedPids = pids;
  scannedAt = Date.now();
  scanning = true;
  try {
    const ports = await listeners();
    const key = JSON.stringify([...ports]) + '|' + lanes.map((l) => l.pid ?? 0).join(',');
    if (key === lastKey) return;
    const procs = ports.size ? await processTable() : new Map<number, { ppid: number; name: string }>();
    lastKey = key;
    const ancestors = (pid: number) => {
      const chain: number[] = [];
      for (let c: number | undefined = pid; c && !chain.includes(c) && chain.length < 64; c = procs.get(c)?.ppid) chain.push(c);
      return chain;
    };
    let changed = false;
    for (const l of lanes) {
      const mine = l.pid
        ? [...ports]
            .filter(([, pid]) => ancestors(pid).includes(l.pid!))
            .map(([port, pid]) => ({ port, name: (procs.get(pid)?.name ?? '').replace(/\.exe$/i, '') }))
        : [];
      if (JSON.stringify(mine) !== JSON.stringify(l.ports)) {
        l.ports = mine;
        changed = true;
      }
    }
    if (changed) push();
  } catch {
    /* scanning is best effort */
  } finally {
    scanning = false;
  }
}
