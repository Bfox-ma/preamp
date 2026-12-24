/** Live follow: whether another process still writes a conversation, and what its latest line says. */
import { type FSWatcher } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { type FollowSource } from './state.js';
import { INTERRUPT_MARK } from './lines.js';
import { type AgentFile, exists, locateTranscript } from './transcript.js';

// ---------------------------------------------------------------- live follow

/** Written this recently (and not by one of the app's own sessions): another process is still on it. */
export const LIVE_MS = 2 * 60_000;
/** Quiet this long: "idle in the terminal" (still followed; never converted on its own). */
export const IDLE_MS = 10 * 60_000;
/** A permission-needing tool call unanswered and the file quiet this long: probably waiting on a y/n. */
export const WAIT_MS = 10_000;
/** How often a followed transcript is checked when no file event comes (fs.watch misses some on Windows). */
export const FOLLOW_POLL_MS = 1500;
/**
 * Live follow's guess at a terminal waiting on a y/n: tools that rarely ask, and the ones that always wait on
 * you. Not a permission rule: a live session asks whenever Claude Code's canUseTool does (a Read outside the
 * working directories included), so nothing here is auto-allowed.
 */
export const NO_ASK = new Set(['Read', 'Glob', 'Grep', 'LS', 'TodoWrite', 'Task', 'Agent', 'ToolSearch', 'Skill', 'NotebookRead', 'BashOutput', 'TaskOutput', 'KillShell', 'TaskStop', 'WebSearch']);
export const ALWAYS_ASK = new Set(['AskUserQuestion', 'ExitPlanMode']);
export const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

/**
 * The end of a transcript: who wrote it last (Claude Code stamps each line with its entrypoint, 'cli' for
 * the terminal), and whether its turn is unfinished (the last step is a prompt, a tool call or a tool result
 * with no turn_duration after it: a sub-agent at work, or a y/n prompt up).
 */
export async function tailOf(file: string, size: number): Promise<{ source: FollowSource; open: boolean }> {
  try {
    const n = Math.min(size, 64 * 1024);
    const buf = Buffer.alloc(n);
    const fh = await open(file, 'r');
    try {
      await fh.read(buf, 0, n, size - n);
    } finally {
      await fh.close();
    }
    const text = buf.toString('utf8');
    const all = [...text.matchAll(/"entrypoint":"([^"]*)"/g)];
    const last = all[all.length - 1]?.[1];
    let sig: FollowSig | undefined;
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const j = JSON.parse(line) as { type?: string; subtype?: string; isSidechain?: boolean; isMeta?: boolean; message?: { content?: unknown; stop_reason?: unknown } };
        if (!j.type || j.isSidechain || j.isMeta) continue;
        const g = sigOf(j.type, j.message?.content, j.message?.stop_reason, j.subtype);
        if (g) sig = g;
      } catch {
        /* the first line is usually cut */
      }
    }
    const open_ = !!sig && (sig.kind === 'tool' || sig.kind === 'prompt' || sig.kind === 'result');
    return { source: !last || last === 'cli' ? 'terminal' : 'app', open: open_ };
  } catch {
    return { source: 'terminal', open: false };
  }
}

/** Last write to a transcript or any of its sub-agents' transcripts (a sub-agent at work writes only its own). */
export async function lastWriteOf(file: string): Promise<{ mtime: number; size: number }> {
  const st = await stat(file);
  const dir = join(file.replace(/\.jsonl$/, ''), 'subagents');
  const mtimes = async (d: string, names: string[]) =>
    Promise.all(
      names.map((n) =>
        stat(join(d, n)).then(
          (s) => s.mtimeMs,
          () => 0, // gone
        ),
      ),
    );
  const subs = readdir(dir).then(
    (names) => mtimes(dir, names.filter((n) => n.endsWith('.jsonl'))),
    () => [] as number[], // no sub-agents
  );
  // A workflow at work writes only its own folder (subagents/workflows/<runId>); a finished one has its json.
  const wdir = join(dir, 'workflows');
  const runs = readdir(wdir).then(
    async (names) =>
      (
        await Promise.all(
          names.map(async (run) => {
            if (await exists(join(dir, '..', 'workflows', `${run}.json`))) return [];
            return readdir(join(wdir, run)).then(
              (ns) => mtimes(join(wdir, run), ns),
              () => [] as number[], // gone
            );
          }),
        )
      ).flat(),
    () => [] as number[], // no workflows
  );
  const all = [...(await subs), ...(await runs)];
  return { mtime: Math.max(st.mtimeMs, ...all), size: st.size };
}

/**
 * Is a saved conversation still being written by another Claude Code process? Yes when it (or one of its
 * sub-agents) was written within maxAge, or within IDLE_MS while its turn is unfinished. The caller rules out
 * the app's own sessions (it knows their ids). source says who wrote last: the terminal, or an SDK client.
 * Async file calls only: it runs on the way to opening a conversation.
 */
export async function liveElsewhere(sessionId: string, cwd?: string, maxAge = LIVE_MS): Promise<{ file: string; source: FollowSource } | undefined> {
  const file = await locateTranscript(sessionId, cwd);
  if (!file) return undefined;
  try {
    const { mtime, size } = await lastWriteOf(file);
    const age = Date.now() - mtime;
    if (age > Math.max(maxAge, IDLE_MS)) return undefined;
    const tail = await tailOf(file, size);
    if (age > maxAge && !tail.open) return undefined;
    return { file, source: tail.source };
  } catch {
    return undefined;
  }
}

/**
 * Is a terminal Claude Code process that is still alive holding this conversation? Claude Code writes
 * ~/.claude/sessions/<pid>.json for each interactive process (entrypoint 'cli'). Async file calls only.
 */
export async function heldByTerminal(sessionId: string): Promise<boolean> {
  const dir = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'sessions');
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return false;
  }
  const held = await Promise.all(
    names
      .filter((n) => /^\d+\.json$/.test(n))
      .map(async (n) => {
        try {
          const j = JSON.parse(await readFile(join(dir, n), 'utf8')) as { pid?: number; sessionId?: string; entrypoint?: string };
          if (j.sessionId !== sessionId || j.entrypoint !== 'cli' || typeof j.pid !== 'number') return false;
          try {
            process.kill(j.pid, 0); // throws ESRCH when the process is gone
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'EPERM') return false;
          }
          return true;
        } catch {
          return false; // unreadable
        }
      }),
  );
  return held.includes(true);
}

/** Where a followed conversation stands, from its latest line. */
export type FollowSig = {
  /** prompt: your message, Claude answers next; result: a tool returned; tool: a call runs (or waits on you);
   *  more: Claude is mid-reply; end: the turn ended; stop: you interrupted it. */
  kind: 'prompt' | 'result' | 'tool' | 'more' | 'end' | 'stop';
  tool?: string;
};
export type RawBlock = { type?: string; text?: string; name?: string };

export function sigOf(type: string, content: unknown, stopReason?: unknown, subtype?: unknown): FollowSig | undefined {
  if (type === 'system') return subtype === 'turn_duration' ? { kind: 'end' } : undefined;
  if (type === 'assistant') {
    if (!Array.isArray(content) || !content.length) return undefined;
    const last = content[content.length - 1] as RawBlock;
    if (last?.type === 'tool_use') return { kind: 'tool', tool: last.name };
    return stopReason === 'end_turn' || stopReason === 'stop_sequence' || stopReason === 'max_tokens' || stopReason === 'refusal' ? { kind: 'end' } : { kind: 'more' };
  }
  if (type !== 'user') return undefined;
  const texts: string[] = [];
  if (typeof content === 'string') texts.push(content);
  else if (Array.isArray(content)) {
    for (const b of content as RawBlock[]) {
      if (b?.type === 'tool_result') return { kind: 'result' };
      if (b?.type === 'text' && b.text) texts.push(b.text);
    }
  }
  const t = texts.join('\n');
  if (!t.trim()) return undefined;
  if (INTERRUPT_MARK.test(t)) return { kind: 'stop' };
  if (/^\s*<(local-command-(stdout|stderr)|bash-(stdout|stderr))>/.test(t)) return { kind: 'end' };
  if (/^\s*<(system-reminder|user-memory)/.test(t)) return undefined;
  return { kind: 'prompt' };
}
/** What a followed (read-only) session says when asked to act. */
export const FOLLOW_NOTE = 'Live in another process: read-only here · Continue here to type in this session';
/** A fork can be cut here: not mid-reply, and not between a tool call and its result. */
export const SAFE_CUT = new Set<FollowSig['kind']>(['prompt', 'result', 'end', 'stop']);

/** A followed transcript being tailed. */
export type Follower = {
  file: string;
  offset: number;
  /** The other process's prompt queue (queue-operation lines), notifications included, oldest first. */
  queue: string[];
  /** Message uuids already shown (the first load read some lines past where tailing starts). */
  seen: Set<string>;
  subDir: string;
  agents: Map<string, AgentFile>;
  source: FollowSource;
  sig?: FollowSig;
  /** When your latest message went in (the working line's clock). */
  promptAt?: number;
  /** The latest uuid a fork can be cut at. */
  safe?: string;
  /** The other process's permission mode, from its latest message (only for guessing a waiting prompt). */
  mode?: string;
  /** Last write to the transcript or one of its sub-agents' (ms). */
  lastWrite: number;
  /**
   * Last write to one of its workflow runs' folders (ms). Kept apart from lastWrite: a run at work keeps
   * the conversation from reading idle, but must not hide a waiting y/n or fake a busy main transcript.
   */
  runWrite: number;
  watchers: FSWatcher[];
  watchingSub: boolean;
  timer: ReturnType<typeof setInterval>;
  soon?: ReturnType<typeof setTimeout>;
  reading: boolean;
  again: boolean;
};
