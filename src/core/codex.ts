// A small client for `codex app-server` (OpenAI Codex CLI): JSON-RPC over stdio, one JSON object per
// line. Codex signs in with its own login (~/.codex, `codex login`), so a ChatGPT plan pays; nothing
// here sees a token. Used for one-shot calls (/codex-review); a full Codex session engine would build
// on the same client. Protocol: `codex app-server generate-ts` (verified against codex-cli 0.170.0).
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';

/** What a review covers: Codex's own review targets. */
export type CodexReviewTarget =
  | { type: 'uncommittedChanges' }
  | { type: 'baseBranch'; branch: string }
  | { type: 'commit'; sha: string; title?: string }
  | { type: 'custom'; instructions: string };

export type CodexResult = { text?: string; error?: string; model?: string; ms?: number };

const NOT_INSTALLED = 'Codex is not installed or not on PATH. Install it (npm i -g @openai/codex), then run `codex login`.';
/** Longest a review may run before it is stopped. */
const TIMEOUT_MS = 15 * 60_000;

/**
 * Codex's executable from PATH only (absolute entries; never the session folder, which Windows would
 * search first for a bare name, so a repo's own codex.exe could run). `QUILL_CODEX` overrides.
 * A `.cmd` is npm's shim and needs a shell.
 */
export function findCodex(): { file: string; shell: boolean } | undefined {
  const own = process.env.QUILL_CODEX;
  if (own && isAbsolute(own) && existsSync(own)) return { file: own, shell: /\.(cmd|bat)$/i.test(own) };
  const names = process.platform === 'win32' ? ['codex.exe', 'codex.cmd'] : ['codex'];
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    for (const n of names) {
      const file = join(dir, n);
      if (existsSync(file)) return { file, shell: n.endsWith('.cmd') };
    }
  }
  return undefined;
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

/** Every running codex process, for closeAllCodex(). */
const live = new Set<AppServer>();

/** App quit: end every codex process tree now, synchronously (a Windows child outlives its parent). */
export function closeAllCodex() {
  for (const s of [...live]) s.kill(true);
}

/** One `codex app-server` process; close() ends it and fails any request still waiting. */
export class AppServer {
  private proc?: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private waiting = new Map<number, Pending>();
  private stderr = '';
  private ended?: string;
  /** Strict JSON-RPC 2.0 (each message says so): ACP agents want it, Codex does not. */
  private rpc2 = false;
  /** Notifications (method, params) as they arrive. */
  onNotify: (method: string, params: any) => void = () => {};
  /** The process ended or could not start (once). */
  onExit: (why: string) => void = () => {};
  /**
   * A request from Codex (an approval, a question, a dynamic tool call): the answer is its result. The
   * default declines, so one-shot calls (read-only, never asking) change nothing on disk.
   */
  onRequest: (method: string, params: any) => unknown = () => ({ decision: 'decline' });

  /**
   * Codex's app-server by default; `other` runs another JSON-RPC-over-stdio agent the same way (Antigravity's
   * `agy acp`, src/core/agy.ts): its executable, arguments, name for messages and the line when it is missing.
   */
  constructor(other?: { exe?: { file: string; shell: boolean }; args: string[]; name: string; missing: string }) {
    const exe = other ? other.exe : findCodex();
    const name = other?.name ?? 'Codex';
    this.rpc2 = !!other;
    const args = other?.args ?? ['app-server'];
    if (!exe) {
      queueMicrotask(() => this.fail(other?.missing ?? NOT_INSTALLED));
      return;
    }
    // Started in Codex's own folder, never the session's: Windows resolves bare names (npm's shim runs a
    // bare `node`) in the current folder first. The session folder only goes to thread/start.
    // The .cmd shim runs through cmd.exe: one fixed command line, nothing typed by the user in it.
    const home = dirname(exe.file);
    const proc = exe.shell
      ? spawn(`"${exe.file}" ${args.join(' ')}`, { cwd: home, windowsHide: true, shell: true, stdio: ['pipe', 'pipe', 'pipe'] })
      : spawn(exe.file, args, { cwd: home, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = proc;
    live.add(this);
    proc.on('error', (e) => this.fail(`${name} failed to start: ${e.message}`));
    proc.on('exit', (code) => this.fail(`${name} exited (${code ?? 'killed'})${this.stderr ? `: ${this.stderr.trim().split('\n').pop()}` : ''}`));
    proc.stdin.on('error', (e) => this.fail(`${name} closed its input: ${e.message}`));
    proc.stderr.on('data', (d) => (this.stderr = (this.stderr + d).slice(-4000)));
    createInterface({ input: proc.stdout }).on('line', (line) => this.line(line));
  }

  private fail(why: string) {
    if (this.ended) return;
    this.ended = why;
    for (const p of this.waiting.values()) p.reject(new Error(why));
    this.waiting.clear();
    this.onExit(why);
  }

  private write(msg: object) {
    if (!this.ended && this.proc?.stdin.writable) this.proc.stdin.write(JSON.stringify(this.rpc2 ? { jsonrpc: '2.0', ...msg } : msg) + '\n');
  }

  private line(line: string) {
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.id !== undefined && msg.method === undefined) {
      const p = this.waiting.get(msg.id);
      this.waiting.delete(msg.id);
      if (msg.error) p?.reject(new Error(msg.error.message ?? JSON.stringify(msg.error)));
      else p?.resolve(msg.result);
      return;
    }
    if (msg.id !== undefined) {
      const id = msg.id;
      Promise.resolve()
        .then(() => this.onRequest(msg.method, msg.params ?? {}))
        .then(
          (result) => this.write({ id, result }),
          (e) => this.write({ id, error: { code: -32603, message: String((e as Error)?.message ?? e) } }),
        );
      return;
    }
    if (msg.method) this.onNotify(msg.method, msg.params ?? {});
  }

  request<T = any>(method: string, params?: unknown): Promise<T> {
    if (this.ended) return Promise.reject(new Error(this.ended));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject });
      this.write({ id, method, params });
    });
  }

  notify(method: string, params?: unknown) {
    this.write(params === undefined ? { method } : { method, params });
  }

  /** Kill the process now (synchronously) and fail whatever still waits with `why`. */
  close(why = 'Closed.') {
    this.kill(false);
    this.fail(why);
  }

  /**
   * End the process tree: on Windows taskkill /T (npm's shim is cmd.exe -> node -> codex, and codex has its
   * own children; kill() ends only the top). taskkill takes 1.5-3.5 s, so it runs in the background unless
   * `sync` (app quit, when there is no later turn of the event loop).
   */
  kill(sync: boolean) {
    live.delete(this);
    const p = this.proc;
    if (!p || p.exitCode !== null || !p.pid) return;
    if (process.platform !== 'win32') return void p.kill();
    const args = ['/T', '/F', '/PID', String(p.pid)];
    try {
      if (sync) spawnSync('taskkill', args, { windowsHide: true, stdio: 'ignore', timeout: 5000 });
      else spawn('taskkill', args, { windowsHide: true, stdio: 'ignore' }).on('error', () => p.kill());
    } catch {
      p.kill();
    }
  }
}

/** Codex's plan limits (a rateLimits snapshot: account/rateLimits/read, account/rateLimits/updated) as the app's
 *  windows: the 5-hour one as `five_hour`, the week as `seven_day` (by length; failing that, primary then secondary),
 *  pct 0-100, resetsAt in seconds. */
export function codexLimits(snap: any): Record<string, { pct: number; resetsAt?: number }> {
  const out: Record<string, { pct: number; resetsAt?: number }> = {};
  const wins: [any, string][] = [
    [snap?.primary, 'five_hour'],
    [snap?.secondary, 'seven_day'],
  ];
  for (const [w, fallback] of wins) {
    if (!w || typeof w.usedPercent !== 'number') continue;
    const key = w.windowDurationMins === 300 ? 'five_hour' : w.windowDurationMins === 10080 ? 'seven_day' : fallback;
    if (!out[key]) out[key] = { pct: w.usedPercent, resetsAt: typeof w.resetsAt === 'number' ? w.resetsAt : undefined };
  }
  return out;
}

/**
 * Review code with Codex's own reviewer (`review/start`) in a read-only, throwaway thread in `cwd`.
 * `onProgress` gets short lines while it works ('git diff --stat'). Never writes files; never asks.
 * Cancel (`signal`) and the time limit stop it at any point, the handshake included.
 */
export async function codexReview(
  cwd: string,
  target: CodexReviewTarget,
  opts: { signal?: AbortSignal; onProgress?: (line: string) => void; clientName?: string } = {},
): Promise<CodexResult> {
  const t0 = Date.now();
  if (opts.signal?.aborted) return { error: 'Cancelled.' };
  const s = new AppServer();
  let stopped: string | undefined;
  // Fail at once and end the process in the background (app quit: closeAllCodex()).
  const stop = (why: string) => ((stopped ??= why), s.close(why));
  const onAbort = () => stop('Cancelled.');
  opts.signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => stop('The review took too long and was stopped.'), TIMEOUT_MS);
  let review = '';
  let last = '';
  const done = new Promise<CodexResult>((resolve) => {
    s.onExit = (why) => resolve({ error: stopped ?? why });
    s.onNotify = (method, p) => {
      if (method === 'item/started' && p.item?.type === 'commandExecution' && p.item.command) {
        opts.onProgress?.(shortCommand(p.item.command));
      } else if (method === 'item/completed' && p.item?.type === 'exitedReviewMode') {
        review = p.item.review ?? '';
      } else if (method === 'item/completed' && p.item?.type === 'agentMessage') {
        last = p.item.text ?? last;
      } else if (method === 'error') {
        if (!p.willRetry) resolve({ error: p.error?.message ?? 'Codex reported an error.' });
      } else if (method === 'turn/completed') {
        const t = p.turn ?? {};
        if (t.status === 'failed') resolve({ error: t.error?.message ?? 'The review failed.' });
        else if (t.status === 'interrupted') resolve({ error: 'Cancelled.' });
        else resolve({ text: (review || last).trim() || 'Codex found nothing to report.' });
      }
    };
  });
  try {
    await s.request('initialize', { clientInfo: { name: opts.clientName ?? 'preamp', title: opts.clientName ?? 'preamp', version: '1' } });
    s.notify('initialized');
    const started = await s.request('thread/start', { cwd, sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true });
    await s.request('review/start', { threadId: started.thread.id, target, delivery: 'inline' });
    const r = await done;
    return { ...r, model: started.model, ms: Date.now() - t0 };
  } catch (e) {
    return { error: stopped ?? String((e as Error)?.message ?? e) };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
    s.close();
  }
}

/**
 * A shell command as Codex reports it, cut to what it runs: Codex wraps each in its shell
 * ('"C:\...\pwsh.exe" -Command "git diff"', '"C:\...\cmd.exe" /c "type x"', "bash -lc 'ls'").
 */
export function shortCommand(cmd: string): string {
  let s = cmd.trim();
  // Up to two shells deep: cmd.exe /c 'powershell.exe -NoProfile -Command "..."'.
  for (let i = 0; i < 2; i++) {
    const m = s.match(SHELL_WRAP);
    if (!m) break;
    s = m[1].trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
  }
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > 80 ? s.slice(0, 79) + '…' : s;
}
const SHELL_WRAP = /^(?:"(?:[^"]*[\\/])?(?:pwsh|powershell|cmd|bash|sh|zsh)(?:\.exe)?"|(?:\S*[\\/])?(?:pwsh|powershell|cmd|bash|sh|zsh)(?:\.exe)?)\s+(?:-(?:NoProfile|NonInteractive|NoLogo)\s+)*(?:-Command|\/c|-lc|-c)\s+([\s\S]*)$/i;

/** What /codex-review covers, from its typed arguments. */
export type ReviewScope =
  | { kind: 'uncommitted'; focus?: string }
  | { kind: 'base'; branch: string }
  | { kind: 'commit'; sha: string };

/**
 * The typed arguments of /codex-review: nothing = the uncommitted changes; 'base <branch>' = this branch
 * against it; 'commit <sha>'; anything else = the uncommitted changes with that as the focus.
 */
export function parseReview(args: string): ReviewScope {
  const a = args.trim();
  const base = a.match(/^base\s+([\w./-]+)$/i);
  if (base) return { kind: 'base', branch: base[1] };
  const commit = a.match(/^commit\s+([0-9a-f]{4,40})$/i);
  if (commit) return { kind: 'commit', sha: commit[1] };
  return a ? { kind: 'uncommitted', focus: a } : { kind: 'uncommitted' };
}

/** Read-only diff flags: no colour, and no external diff or textconv programs (they would run from the app). */
const DIFF_FLAGS = ['--no-color', '--no-ext-diff', '--no-textconv'];

/**
 * The git arguments whose output is the change set of a scope (run by the caller, in the session folder;
 * paths come out relative to the repo root). `head` false = a repo with no commits yet: the staged changes.
 * A merge commit is diffed against its first parent (a combined diff can be empty).
 */
export function reviewGitArgs(scope: ReviewScope, head = true): string[] {
  if (scope.kind === 'base') return ['diff', ...DIFF_FLAGS, `${scope.branch}...HEAD`];
  if (scope.kind === 'commit') return ['show', ...DIFF_FLAGS, '--diff-merges=first-parent', '--format=commit %H%n%n%B', scope.sha];
  return head ? ['diff', ...DIFF_FLAGS, 'HEAD'] : ['diff', ...DIFF_FLAGS, '--cached'];
}

/** Untracked files of the whole repo (not just the session's subfolder), relative to the repo root. */
export const UNTRACKED_GIT_ARGS = ['ls-files', '--others', '--exclude-standard', '--full-name', '--', ':/'];

/** Largest diff put in the instructions; past it Codex is told to read the rest from the files. */
const DIFF_CAP = 150_000;

/**
 * Codex's review instructions with the change set in them. Deliberate: the app runs git, not Codex. On
 * Windows, Codex's sandbox often cannot start git (a per-user Git install is invisible to its sandbox
 * user), and a review then spends minutes decoding .git objects by hand. Codex still reads files for context.
 */
export function reviewInstructions(scope: ReviewScope, diff: string, untracked: string[] = []): string {
  const what =
    scope.kind === 'base' ? `the changes on this branch since it left \`${scope.branch}\`` : scope.kind === 'commit' ? `commit ${scope.sha}` : 'the uncommitted changes in this working tree';
  const cut = diff.length > DIFF_CAP;
  const parts = [
    `Review ${what}. The diff is below; it was produced for you, so do not run git. Paths are relative to the repository root. Read files in the working tree when you need more context.`,
  ];
  if (scope.kind === 'uncommitted' && scope.focus) parts.push(`Focus: ${scope.focus}`);
  if (untracked.length) parts.push(`New files not yet tracked by git (review them too; read them from disk):\n${untracked.map((f) => `- ${f}`).join('\n')}`);
  if (cut) {
    // Every changed file, so the ones past the cut can still be found (their current text is on disk).
    const files = [...new Set([...diff.matchAll(/^diff --git a\/(.+?) b\//gm)].map((m) => m[1]))];
    const shown = new Set([...diff.slice(0, DIFF_CAP).matchAll(/^diff --git a\/(.+?) b\//gm)].map((m) => m[1]));
    const rest = files.filter((f) => !shown.has(f));
    parts.push(
      `This is a partial review: the diff was cut at ${DIFF_CAP} characters. Say so at the top of your review.` +
        (rest.length ? ` Changed files not in the diff below (read their current text from disk; their removed lines are not available):\n${rest.map((f) => `- ${f}`).join('\n')}` : ''),
    );
  }
  parts.push('```diff\n' + (cut ? diff.slice(0, DIFF_CAP) : diff) + '\n```');
  return parts.join('\n\n');
}
