// A project's setup and health (docs/systems/projects.md): what "done" means there (its check command), its dev
// servers, the account and model new sessions there start on, and what sessions must never do. Kept in the repo as
// .claude/project.json, so it travels with the code; every session there is told it. Health is each run of the check,
// kept per machine in %APPDATA%/quill/health.json.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MAX_STANDARDS, STANDARD_CAP } from '../core/goal';

export type ProjectSetup = {
  /** Must exit 0 for work here to count as done ('npm run check'). */
  check?: string;
  /** Dev servers sessions start with the dev_server tool. */
  servers?: { name: string; command: string }[];
  /** The account id new sessions here start on. */
  account?: string;
  /** The model new sessions here start on ('sonnet', 'opus', 'haiku'). */
  model?: string;
  /** Things sessions here must never do ('git push'). */
  never?: string[];
  /** How work here is done, enforced in reviews: at most MAX_STANDARDS short rules (cleanStandards). */
  standards?: string[];
};
export { MAX_STANDARDS };
/** Short rules, trimmed, each once whatever its case. */
export function cleanStandards(list: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of Array.isArray(list) ? list : []) {
    const t = typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, STANDARD_CAP).trimEnd() : '';
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
    if (out.length === MAX_STANDARDS) break;
  }
  return out;
}
export type CheckRun = { at: number; ok: boolean; ms: number; code: number | null; tail: string };

const FILE = '.claude/project.json';
const held = new Map<string, { mtime: number; setup: ProjectSetup }>();
const key = (root: string) => root.replace(/[\\/]+$/, '').toLowerCase();

export function readSetup(root: string): ProjectSetup {
  const f = join(root, FILE);
  let mtime = 0;
  try {
    mtime = statSync(f).mtimeMs;
  } catch {
    return {};
  }
  const h = held.get(key(root));
  if (h && h.mtime === mtime) return h.setup;
  let setup: ProjectSetup = {};
  try {
    const j = JSON.parse(readFileSync(f, 'utf8')) as ProjectSetup;
    setup = {
      check: typeof j.check === 'string' && j.check.trim() ? j.check.trim() : undefined,
      servers: Array.isArray(j.servers) ? j.servers.filter((s) => s && typeof s.name === 'string' && typeof s.command === 'string' && s.command.trim()) : undefined,
      account: typeof j.account === 'string' && j.account ? j.account : undefined,
      model: typeof j.model === 'string' && j.model ? j.model : undefined,
      never: Array.isArray(j.never) ? j.never.filter((x): x is string => typeof x === 'string' && !!x.trim()) : undefined,
    };
    const standards = cleanStandards(j.standards);
    if (standards.length) setup.standards = standards;
  } catch {
    /* a broken file reads as no setup */
  }
  held.set(key(root), { mtime, setup });
  return setup;
}

/** Change some of a project's setup; everything else in the file stays, also keys this app does not know. A file that is
 *  there but is not JSON is left alone. */
export function patchSetup(root: string, patch: Partial<ProjectSetup>): { ok: boolean; error?: string } {
  const f = join(root, FILE);
  try {
    let was: Record<string, unknown> = {};
    if (existsSync(f)) {
      const j: unknown = JSON.parse(readFileSync(f, 'utf8'));
      if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, error: `${FILE} is not a JSON object` };
      was = j as Record<string, unknown>;
    } else if (Object.values(patch).every((v) => v === undefined)) return { ok: true };
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, `${JSON.stringify({ ...was, ...patch }, null, 2)}\n`);
    held.delete(key(root));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export const standardsBrief = (s: ProjectSetup) => (s.standards?.length ? `Standards (follow these and enforce them in reviews):\n${s.standards.map((x) => `- ${x}`).join('\n')}` : '');
/** The setup as lines for a session's briefing (empty when nothing is set). */
export function setupBrief(s: ProjectSetup): string {
  const lines: string[] = [];
  if (s.check) lines.push(`- Done here means \`${s.check}\` passes: run it before you mark a task done or say you are finished.`);
  if (s.servers?.length) lines.push(`- Dev servers (start them with the dev_server tool): ${s.servers.map((x) => `${x.name}: \`${x.command}\``).join('; ')}.`);
  if (s.never?.length) lines.push(`- Never, unless the user asks in this conversation: ${s.never.join('; ')}.`);
  return [lines.length ? `Project setup:\n${lines.join('\n')}` : '', standardsBrief(s)].filter(Boolean).join('\n\n');
}

// ---- health: the check's runs per project

let file = '';
let writable = true;
let runs: Record<string, CheckRun[]> = {};
export function loadHealth(path: string, canWrite: boolean) {
  file = path;
  writable = canWrite;
  try {
    runs = JSON.parse(readFileSync(path, 'utf8')) as Record<string, CheckRun[]>;
  } catch {
    runs = {};
  }
}
export function healthOf(root: string): CheckRun[] {
  return runs[key(root)] ?? [];
}
export function recordRun(root: string, r: CheckRun) {
  const k = key(root);
  runs[k] = [...(runs[k] ?? []), { ...r, tail: r.tail.slice(-3000) }].slice(-20);
  if (!writable || !file) return;
  try {
    writeFileSync(file, JSON.stringify(runs));
  } catch {
    /* next run writes again */
  }
}

export type CheckResult = { ok: boolean; code: number | null; tail: string; at: number; ms: number; timedOut?: boolean };

/**
 * Run a check command in a folder: PowerShell 7 when present (else Windows PowerShell), CI=1 so test
 * runners do not start in watch mode. Killed (whole tree) at the timeout or by signal. Keeps the last 8 KB of output.
 */
export function runCheck(cwd: string, cmd: string, timeoutMs: number, signal?: AbortSignal): Promise<CheckResult> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    let out = '';
    let timedOut = false;
    const keep = (b: Buffer) => {
      out = (out + b.toString('utf8')).slice(-8000);
    };
    const go = (exe: string) => {
      const p = spawn(exe, ['-NoProfile', '-NonInteractive', '-Command', cmd], { cwd, env: { ...process.env, CI: '1', FORCE_COLOR: '0' }, windowsHide: true });
      const kill = () => void (p.pid && spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }));
      const timer = setTimeout(() => {
        timedOut = true;
        kill();
      }, timeoutMs);
      if (signal?.aborted) kill();
      signal?.addEventListener('abort', kill, { once: true });
      p.stdout.on('data', keep);
      p.stderr.on('data', keep);
      p.on('error', (e: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        if (e.code === 'ENOENT' && exe === 'pwsh') return go('powershell.exe');
        resolve({ ok: false, code: null, tail: String(e.message), at: Date.now(), ms: Date.now() - t0 });
      });
      p.on('close', (code) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', kill);
        resolve({ ok: code === 0 && !timedOut, code, tail: out.replace(/\x1b\[[0-9;]*m/g, ''), at: Date.now(), ms: Date.now() - t0, timedOut });
      });
    };
    go('pwsh');
  });
}
