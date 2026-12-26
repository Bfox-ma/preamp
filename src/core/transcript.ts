/** Reading Claude Code's transcript .jsonl files: finding them, streaming their lines, resume extras, sub-agent logs, system and attachment rows. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { access, open, readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, sep as pathSep } from 'node:path';
import { cliDuration, displayPath, fmtBytes } from './tools.js';
import { type Entry } from './state.js';
import { notTyped, queuedPrompt, type TaskNotice, noticeText, noticeOf, type Verdict, verdictOf } from './lines.js';

export const projectsRoot = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects');
/** A sub-agent transcript being tailed: its Task call id and how far it has been read (bytes). */
export type AgentFile = { id: string; offset: number; final?: boolean; finished?: boolean };
/** Let the event loop run (IPC replies, the wire) between slices of a long read or replay. */
export const breathe = () => new Promise<void>((r) => setImmediate(r));
/** How long a load works before it lets the event loop run (ms). */
export const SLICE_MS = 12;
/** Yields when the current slice has run long enough: `await slice()` inside long loops. */
export function slicer(): () => Promise<void> | undefined {
  let start = performance.now();
  return () => {
    if (performance.now() - start < SLICE_MS) return undefined;
    return breathe().then(() => {
      start = performance.now();
    });
  };
}

/**
 * Each line of a file, read in chunks with async reads, with the byte offset of the newline that ends it
 * (the file's length for a last line with none). Same lines as readFile(f, 'utf8').split('\n'), the empty
 * one after a final newline included; yields between slices so a 100 MB transcript never blocks the loop.
 */
export async function eachLine(file: string, fn: (line: string, end: number) => void): Promise<void> {
  const CHUNK = 1 << 20;
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(CHUNK);
    let carry = Buffer.alloc(0);
    let base = 0; // byte offset of carry[0]
    const slice = slicer();
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, CHUNK, null);
      if (!bytesRead) break;
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead);
      let pos = 0;
      for (let nl = data.indexOf(10); nl >= 0; nl = data.indexOf(10, pos)) {
        fn(data.toString('utf8', pos, nl), base + nl);
        pos = nl + 1;
        const y = slice();
        if (y) await y;
      }
      carry = Buffer.from(data.subarray(pos)); // a copy: buf is read into again
      base += pos;
    }
    fn(carry.toString('utf8'), base + carry.length);
  } finally {
    await fh.close();
  }
}

/**
 * Per-message times and structured tool results for a saved conversation: the SDK's session reader
 * drops both, so read the transcript file (times by message uuid, results by tool_use_id). Empty when
 * the file can't be found or read. One streamed pass (eachLine) that yields as it goes; sub-agent logs are
 * read separately (agentLogsOf), after the transcript is on screen.
 */
export async function transcriptExtras(f: string | undefined): Promise<{
  times: Map<string, number>;
  results: Map<string, unknown>;
  /** What decided each tool call (the classifier allowed it, or who refused it), by tool_use_id. */
  verdicts: Map<string, Verdict>;
  mode?: string;
  /** User lines that aren't typed prompts (isMeta, compaction summaries, notifications, peer messages), and which of them are compactions. */
  skip: Set<string>;
  compact: Set<string>;
  /** Task notifications, oldest first (they also arrive as attachments the session reader drops). */
  notices: TaskNotice[];
  /** System lines drawn in the conversation (sysEntry), oldest first. */
  sys: { at: number; uuid?: string; parent?: string; e: Entry; peer?: string }[];
  /** Prompts typed while Claude was busy (queued-command attachments, which the session reader drops), oldest first. */
  steers: { text: string; ids: string[]; at: number }[];
  /** Assistant lines that are API errors (isApiErrorMessage), by uuid: their error kind (rate_limit, unknown...). */
  apiErrors: Map<string, string>;
  title?: string;
  /** queue-operation lines with the byte offset ending each (a followed load replays those before where tailing starts). */
  queueOps: { line: string; end: number }[];
  /** Just past the last whole line read. */
  readTo: number;
}> {
  const out = new Map<string, number>();
  const skip = new Set<string>();
  const compact = new Set<string>();
  const notices: TaskNotice[] = [];
  const sys: { at: number; uuid?: string; parent?: string; e: Entry; peer?: string }[] = [];
  const steers: { text: string; ids: string[]; at: number }[] = [];
  const apiErrors = new Map<string, string>();
  const queueOps: { line: string; end: number }[] = [];
  let title: string | undefined;
  let readTo = 0;
  let lineEnd = -1;
  const results = new Map<string, unknown>();
  const verdicts = new Map<string, Verdict>();
  let mode: string | undefined;
  try {
    if (f)
      await eachLine(f, (line, end) => {
        readTo = lineEnd + 1; // the last call is the unfinished line (or ''): not counted
        lineEnd = end;
        if (line.includes('"queue-operation"')) queueOps.push({ line, end });
        if (!line.includes('"timestamp"') && !line.includes('"toolUseResult"') && !line.includes('"customTitle"')) return;
        try {
          const j = JSON.parse(line) as {
            type?: string;
            uuid?: string;
            timestamp?: string;
            toolUseResult?: unknown;
            message?: { content?: unknown };
            permissionMode?: unknown;
            customTitle?: unknown;
            isSidechain?: boolean;
            isMeta?: boolean;
            isCompactSummary?: boolean;
            origin?: { kind?: string };
          };
          const t = j.uuid && j.timestamp ? Date.parse(j.timestamp) : NaN;
          if (!Number.isNaN(t)) out.set(j.uuid!, t);
          if (j.type === 'custom-title' && typeof j.customTitle === 'string') title = j.customTitle;
          const pe = peerEntry(j as Parameters<typeof peerEntry>[0]);
          if (pe && !Number.isNaN(t)) sys.push({ at: t, uuid: j.uuid, parent: (j as { parentUuid?: string }).parentUuid ?? undefined, e: pe.e, peer: pe.from });
          if (j.type === 'system') {
            const e = sysEntry(j as Parameters<typeof sysEntry>[0]);
            if (e && !Number.isNaN(t)) sys.push({ at: t, uuid: j.uuid, parent: (j as { parentUuid?: string }).parentUuid ?? undefined, e });
          }
          // Attachment lines ('Loaded CLAUDE.md', @-mentions): just after the line they hang off, even at the same ms.
          const ae = attachEntry(j as Parameters<typeof attachEntry>[0]);
          if (ae && !Number.isNaN(t)) sys.push({ at: t + 0.5, uuid: j.uuid, parent: (j as { parentUuid?: string }).parentUuid ?? undefined, e: ae });
          const ap = j as { isApiErrorMessage?: boolean; error?: unknown };
          if (j.type === 'assistant' && j.uuid && ap.isApiErrorMessage) apiErrors.set(j.uuid, typeof ap.error === 'string' ? ap.error : 'unknown');
          if (j.type === 'user' && j.uuid && notTyped(j)) {
            skip.add(j.uuid);
            if (j.isCompactSummary) compact.add(j.uuid);
          }
          // Queued messages are attachments the session reader turns into user lines: only typed ones are prompts.
          const att = j.type === 'attachment' ? (j as { attachment?: { type?: string; isMeta?: boolean; origin?: { kind?: string } } }).attachment : undefined;
          if (att?.type === 'queued_command' && j.uuid && notTyped(att)) skip.add(j.uuid);
          const q = queuedPrompt(j as Parameters<typeof queuedPrompt>[0]);
          if (q && !Number.isNaN(t)) steers.push({ ...q, at: t });
          if (!j.isSidechain && line.includes('<task-notification>')) {
            const at = j.timestamp ? Date.parse(j.timestamp) : NaN;
            const n = noticeOf(noticeText(j as Parameters<typeof noticeText>[0]), Number.isNaN(at) ? undefined : at);
            if (n && !notices.some((x) => x.key === n.key)) notices.push(n);
          }
          if (typeof j.permissionMode === 'string') mode = j.permissionMode;
          if (j.toolUseResult !== undefined && Array.isArray(j.message?.content)) {
            for (const b of j.message.content as { tool_use_id?: string }[]) if (b?.tool_use_id) results.set(b.tool_use_id, j.toolUseResult);
          }
          const v = j.type === 'user' ? verdictOf(j as Parameters<typeof verdictOf>[0]) : undefined;
          if (v && Array.isArray(j.message?.content)) {
            for (const b of j.message.content as { tool_use_id?: string }[]) if (b?.tool_use_id) verdicts.set(b.tool_use_id, v);
          }
        } catch {
          /* a partial line */
        }
      });
  } catch {
    /* no times: the UI hides them */
  }
  notices.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  steers.sort((a, b) => a.at - b.at);
  sys.sort((a, b) => a.at - b.at);
  return { times: out, results, verdicts, mode, skip, compact, notices, steers, sys, apiErrors, title, queueOps, readTo };
}

/**
 * Sub-agent transcripts of a saved conversation: <session>/subagents/agent-<id>.jsonl, each with a .meta.json
 * naming its Task call. logs holds their text by Task call id (at most 40 MB in all; past that an agent keeps
 * only its Done line), files where each is and how much of it was read, so a followed conversation goes on from there.
 */
export async function agentLogsOf(f: string | undefined): Promise<{ agentLogs: Map<string, string>; agentFiles: Map<string, AgentFile> }> {
  const agentLogs = new Map<string, string>();
  const agentFiles = new Map<string, AgentFile>();
  if (!f) return { agentLogs, agentFiles };
  try {
    const sub = join(f.replace(/\.jsonl$/, ''), 'subagents');
    const metas = (await readdir(sub)).filter((n) => n.endsWith('.meta.json')).slice(0, 60);
    let budget = 40 * 1024 * 1024;
    for (const n of metas) {
      try {
        const meta = JSON.parse(await readFile(join(sub, n), 'utf8')) as { toolUseId?: string; finished?: unknown };
        if (!meta.toolUseId) continue;
        const file = join(sub, n.replace(/\.meta\.json$/, '.jsonl'));
        const text = await readFile(file, 'utf8');
        if (text.length > budget) {
          agentFiles.set(file, { id: meta.toolUseId, offset: Buffer.byteLength(text), final: true, finished: meta.finished === true });
          continue;
        }
        budget -= text.length;
        agentLogs.set(meta.toolUseId, text);
        // Only whole lines count as read: a line still being written is read again once it is done.
        agentFiles.set(file, { id: meta.toolUseId, offset: Buffer.byteLength(text.slice(0, text.lastIndexOf('\n') + 1)), finished: meta.finished === true });
      } catch {
        /* that agent keeps only its Done line */
      }
    }
  } catch {
    /* no sub-agent files */
  }
  return { agentLogs, agentFiles };
}

/** A background agent whose own transcript has been quiet this long (after its final reply) counts as finished. */
export const AGENT_QUIET_MS = 2 * 60_000;
/** Claude Code marks a sub-agent's .meta.json finished once it is over. */
export function metaFinished(file: string | undefined): boolean {
  if (!file) return false;
  try {
    return (JSON.parse(readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')) as { finished?: unknown }).finished === true;
  } catch {
    return false;
  }
}
export const mtimeOf = (file: string | undefined) => {
  try {
    return file ? statSync(file).mtimeMs : 0;
  } catch {
    return 0;
  }
};

/**
 * Where transcripts were found (by projects root, session id and folder), checked again with one stat when
 * used; and when a scan of every project folder last missed one (a session whose file isn't written yet
 * is looked for again in its own folder each time, but the full scan only every MISS_MS).
 */
export const fileCache = new Map<string, string>();
export const missCache = new Map<string, number>();
export const MISS_MS = 10_000;
export const fileKey = (sessionId: string, cwd?: string) => `${projectsRoot()}|${sessionId}|${cwd ?? ''}`;
export const ownDir = (cwd: string) => join(projectsRoot(), cwd.replace(/[^A-Za-z0-9]/g, '-'));
export const exists = (f: string) =>
  access(f).then(
    () => true,
    () => false,
  );

/** Where Claude Code keeps a conversation's transcript: its folder's project dir first, else any project dir. */
export function transcriptFile(sessionId: string, cwd?: string): string | undefined {
  if (!/^[\w-]+$/.test(sessionId)) return undefined;
  const key = fileKey(sessionId, cwd);
  const hit = fileCache.get(key);
  if (hit && existsSync(hit)) return hit;
  fileCache.delete(key);
  if (cwd) {
    const f = join(ownDir(cwd), `${sessionId}.jsonl`);
    if (existsSync(f)) return (fileCache.set(key, f), f);
  }
  const missKey = `${projectsRoot()}|${sessionId}`;
  if (Date.now() - (missCache.get(missKey) ?? 0) < MISS_MS) return undefined;
  const root = projectsRoot();
  try {
    for (const d of readdirSync(root)) {
      const f = join(root, d, `${sessionId}.jsonl`);
      if (existsSync(f)) return (fileCache.set(key, f), missCache.delete(missKey), f);
    }
  } catch {
    /* no projects dir */
  }
  missCache.set(missKey, Date.now());
  return undefined;
}

/** transcriptFile without blocking: the same answer (and the same caches), from async file calls. */
export async function locateTranscript(sessionId: string, cwd?: string): Promise<string | undefined> {
  if (!/^[\w-]+$/.test(sessionId)) return undefined;
  const key = fileKey(sessionId, cwd);
  const hit = fileCache.get(key);
  if (hit && (await exists(hit))) return hit;
  fileCache.delete(key);
  if (cwd) {
    const f = join(ownDir(cwd), `${sessionId}.jsonl`);
    if (await exists(f)) return (fileCache.set(key, f), f);
  }
  const missKey = `${projectsRoot()}|${sessionId}`;
  if (Date.now() - (missCache.get(missKey) ?? 0) < MISS_MS) return undefined;
  const root = projectsRoot();
  try {
    // Every folder checked at once; the first in folder order wins, as the sync scan picks.
    const dirs = await readdir(root);
    const found = await Promise.all(dirs.map((d) => exists(join(root, d, `${sessionId}.jsonl`))));
    const i = found.indexOf(true);
    if (i >= 0) {
      const f = join(root, dirs[i], `${sessionId}.jsonl`);
      missCache.delete(missKey);
      return (fileCache.set(key, f), f);
    }
  } catch {
    /* no projects dir */
  }
  missCache.set(missKey, Date.now());
  return undefined;
}

/** The complete lines written to a file since a byte offset, and where the next read starts (after the last newline). */
export async function readLines(file: string, from: number): Promise<{ lines: string[]; next: number; size: number; mtime: number }> {
  const st = await stat(file);
  if (st.size <= from) return { lines: [], next: from, size: st.size, mtime: st.mtimeMs };
  const len = Math.min(st.size - from, 32 * 1024 * 1024);
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.alloc(len);
    const { bytesRead } = await fh.read(buf, 0, len, from);
    const nl = bytesRead ? buf.lastIndexOf(10, bytesRead - 1) : -1;
    if (nl < 0) return { lines: [], next: from, size: st.size, mtime: st.mtimeMs };
    return { lines: buf.subarray(0, nl).toString('utf8').split('\n'), next: from + nl + 1, size: st.size, mtime: st.mtimeMs };
  } finally {
    await fh.close();
  }
}

/**
 * A system line of a transcript that Claude Code draws in the conversation: the turn line (turn_duration),
 * the away summary ('※ recap:'), informational notices ('info' ones show only in its transcript mode).
 */
/**
 * A hand-back or peer message (a user line with origin.kind 'peer'): the CLI draws it as a dim
 * '❯ Message from @<name> (ctrl+o to expand)' row. from: the sender's task / agent id.
 */
export function peerEntry(j: { type?: string; timestamp?: string; origin?: { kind?: string; from?: unknown; name?: unknown } }): { e: Entry; from?: string } | undefined {
  if (j.type !== 'user' || j.origin?.kind !== 'peer') return undefined;
  const t = j.timestamp ? Date.parse(j.timestamp) : NaN;
  const name = typeof j.origin.name === 'string' && j.origin.name ? j.origin.name : typeof j.origin.from === 'string' ? j.origin.from : 'agent';
  return { e: { kind: 'info', at: Number.isNaN(t) ? new Date() : new Date(t), text: name, tone: 'message' }, from: typeof j.origin.from === 'string' ? j.origin.from : undefined };
}

export const SYS_HIDDEN = new Set(['api_error', 'thinking', 'placed', 'model_refusal_no_fallback', 'local_command', 'compact_boundary', 'turn_duration', 'away_summary']);

export function sysEntry(j: { type?: string; subtype?: string; uuid?: string; timestamp?: string; content?: unknown; level?: unknown; durationMs?: unknown; isSidechain?: boolean; pendingBackgroundAgentCount?: unknown; pendingWorkflowCount?: unknown; writtenPaths?: unknown; teamCount?: unknown; verb?: unknown }): Entry | undefined {
  if (j.type !== 'system' || j.isSidechain) return undefined;
  const t = j.timestamp ? Date.parse(j.timestamp) : NaN;
  const at = Number.isNaN(t) ? new Date() : new Date(t);
  const text = typeof j.content === 'string' ? j.content.trim() : '';
  if (j.subtype === 'turn_duration' && typeof j.durationMs === 'number') {
    const n = (v: unknown) => (typeof v === 'number' && v > 0 ? v : undefined);
    return { kind: 'turn', at, text: cliDuration(j.durationMs), seed: j.uuid, end: at.getTime(), pendingAgents: n(j.pendingBackgroundAgentCount), pendingWorkflows: n(j.pendingWorkflowCount) };
  }
  if (j.subtype === 'away_summary' && text) return { kind: 'info', at, text, tone: 'recap' };
  // Model fallbacks are gold lines; killing the background agents a red-bulleted dim line (the CLI's Ku / qc).
  if ((j.subtype === 'model_refusal_fallback' || j.subtype === 'model_fallback' || j.subtype === 'model_consent_fallback') && text) return { kind: 'info', at, text, tone: 'warning' };
  if (j.subtype === 'agents_killed') return { kind: 'info', at, text: 'All background agents stopped', tone: 'killed' };
  if (j.subtype === 'memory_saved') {
    const paths = Array.isArray(j.writtenPaths) ? j.writtenPaths.filter((p) => typeof p === 'string') : [];
    const team = typeof j.teamCount === 'number' ? j.teamCount : 0;
    const own = paths.length - team;
    const verb = typeof j.verb === 'string' && /^[A-Za-z][A-Za-z-]{0,31}$/.test(j.verb) ? j.verb : 'Saved';
    const parts = [own > 0 ? `${own} ${own === 1 ? 'memory' : 'memories'}` : '', team > 0 ? `${team} team ${team === 1 ? 'memory' : 'memories'}` : ''].filter(Boolean);
    return parts.length ? { kind: 'info', at, text: `${verb} ${parts.join(' · ')}`, tone: 'saved' } : undefined;
  }
  // Any other system line with text and a level the CLI draws (Ku): warning yellow, notice grey, suggestion plain; info hidden.
  if (text && !SYS_HIDDEN.has(j.subtype ?? '')) {
    if (j.level === 'notice') return { kind: 'info', at, text, tone: 'notice' };
    if (j.level === 'warning') return { kind: 'info', at, text, tone: 'warning' };
    if (j.level === 'suggestion') return { kind: 'info', at, text, tone: 'suggestion' };
  }
  return undefined;
}

/**
 * A transcript attachment the CLI draws as a dim '⎿' line under the prompt (xm in 2.1.x): CLAUDE.md files it
 * loaded, @-mentioned files and folders, files referenced after a compaction, memories recalled into the turn.
 * Only the transcript has these (the SDK streams none of them live, memory recall aside).
 */
export function attachEntry(j: { type?: string; timestamp?: string; isSidechain?: boolean; attachment?: unknown }): Entry | undefined {
  if (j.type !== 'attachment' || j.isSidechain || !j.attachment || typeof j.attachment !== 'object') return undefined;
  const a = j.attachment as Record<string, unknown>;
  const t = j.timestamp ? Date.parse(j.timestamp) : NaN;
  const at = Number.isNaN(t) ? new Date() : new Date(t);
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const shown = str(a.displayPath) || str(a.filename) || str(a.path);
  const line = (text: string, bold: string[]): Entry => ({ kind: 'info', at, text, tone: 'attach', bold: bold.filter(Boolean) });
  switch (a.type) {
    case 'nested_memory':
      return shown ? line(`Loaded ${shown}`, [shown]) : undefined;
    case 'instruction_files_not_loaded': {
      const paths = Array.isArray(a.paths) ? a.paths.filter((p): p is string => typeof p === 'string') : [];
      if (!paths.length) return undefined;
      const list = paths.join(', ');
      return line(`Instruction files not loaded: ${list}`, [list]);
    }
    case 'directory': {
      if (!shown) return undefined;
      const dir = shown + pathSep;
      return line(`Listed directory ${dir}`, [dir]);
    }
    case 'file':
    case 'already_read_file': {
      if (!shown) return undefined;
      // The CLI's ZC: '(N lines)' (with '+' when cut), '(N cells)', else the original size.
      const c = (a.content && typeof a.content === 'object' ? a.content : {}) as { type?: string; file?: { numLines?: unknown; cells?: unknown; originalSize?: unknown } };
      const f = c.file ?? {};
      const size =
        c.type === 'notebook' ? (Array.isArray(f.cells) ? `${f.cells.length} cells` : undefined)
        : c.type === 'text' ? (typeof f.numLines === 'number' ? `${f.numLines}${a.truncated ? '+' : ''} lines` : undefined)
        : typeof f.originalSize === 'number' ? fmtBytes(f.originalSize) : undefined;
      return line(`Read ${shown}${size ? ` (${size})` : ''}`, [shown]);
    }
    case 'compact_file_reference':
      return shown ? line(`Referenced file ${shown}`, [shown]) : undefined;
    case 'at_mention_reference': {
      const mentions = Array.isArray(a.mentions) ? a.mentions.filter((m): m is string => typeof m === 'string') : [];
      const what = a.unread === 'too_large' ? shown : mentions.join(', ');
      if (!what) return undefined;
      const why = a.unread === 'unexamined' ? 'not read: could not be examined' : a.unread === 'too_large' ? `not read: too large, ${fmtBytes(typeof a.fileSize === 'number' ? a.fileSize : 0)}` : 'not read';
      return line(`Referenced ${what} (${why})`, [what]);
    }
    case 'pdf_reference': {
      if (!shown) return undefined;
      const n = a.pageCount;
      const pages = a.stillArriving ? 'queued before download' : typeof n !== 'number' ? 'page count unknown' : `${n} ${n === 1 ? 'page' : 'pages'}`;
      return line(`Referenced PDF ${shown} (${pages})`, [shown]);
    }
    case 'mcp_resource': {
      const name = str(a.name);
      return name ? line(`Read MCP resource ${name} from ${str(a.server)}`, [name]) : undefined;
    }
    case 'dynamic_skill': {
      const n = Array.isArray(a.skillNames) ? a.skillNames.length : 0;
      if (!n || !shown) return undefined;
      const count = `${n} ${n === 1 ? 'skill' : 'skills'}`;
      return line(`Loaded ${count} from ${shown}`, [count, shown]);
    }
    case 'skill_listing': {
      const n = a.skillCount;
      if (a.isInitial || typeof n !== 'number') return undefined;
      return line(`${n} ${n === 1 ? 'skill' : 'skills'} available`, [String(n)]);
    }
    case 'invoked_skills': {
      const names = Array.isArray(a.skills) ? a.skills.map((s) => str((s as { name?: unknown })?.name)).filter(Boolean) : [];
      return names.length ? line(`Skills restored (${names.join(', ')})`, []) : undefined;
    }
    case 'plan_file_reference': {
      const p = str(a.planFilePath);
      return line(p ? `Plan file referenced (${displayPath(p, undefined, homedir())})` : 'Plan referenced', []);
    }
    case 'relevant_memories': {
      const n = Array.isArray(a.memories) ? a.memories.length : 0;
      return n ? recallEntry(n, at) : undefined;
    }
  }
  return undefined;
}
/** 'Recalled N memories' (dim, bold count), live from memory_recall or read back from a relevant_memories attachment. */
export const recallEntry = (n: number, at: Date): Entry => ({ kind: 'info', at, text: `Recalled ${n} ${n === 1 ? 'memory' : 'memories'}`, tone: 'recall', bold: [String(n)] });

// ---------------------------------------------------------------- live attachment rows

/** How often a live session's own transcript is read for attachment rows, and for how long after its turn ends. */
export const LIVE_TAIL_MS = 1000;
export const LIVE_TAIL_IDLE_MS = 10_000;
/** A line of a live session's own transcript, as much as placing an attachment needs: other = attachments, system and meta lines. */
export type TailLine = { kind: 'user' | 'assistant' | 'other'; parent?: string; tools?: string[] };
/** Where an attachment row goes: under the prompt it hangs off (its uuid), under the tool row of a call, else at the end. */
export type AttachAnchor = { prompt?: string; tools?: string[] };

/** The title in a custom-title line (/rename, or a hook's sessionTitle). ai-title lines are Claude Code's own guess: not read. */
export function customTitleOf(raw: string): string | undefined {
  if (!raw.includes('"custom-title"')) return undefined;
  try {
    const j = JSON.parse(raw) as { type?: string; customTitle?: unknown } | null;
    return j?.type === 'custom-title' && typeof j.customTitle === 'string' ? j.customTitle : undefined;
  } catch {
    return undefined;
  }
}

/**
 * One line of a live session's own transcript (Claude Code writes the same .jsonl for SDK sessions): remembers
 * where it hangs in the chain, and for an attachment the CLI draws ('Loaded CLAUDE.md', an @-mention's 'Read'),
 * returns its row and the line it belongs under (the nearest prompt or tool line up its parentUuid chain).
 * Lines older than since were drawn already (a resumed or forked conversation's history).
 */
export function liveAttachLine(raw: string, lines: Map<string, TailLine>, since: number): { e: Entry; anchor: AttachAnchor } | undefined {
  let j: { type?: string; uuid?: string; parentUuid?: string | null; timestamp?: string; isSidechain?: boolean; isMeta?: boolean; isCompactSummary?: boolean; origin?: { kind?: string }; attachment?: unknown; message?: { content?: unknown } };
  try {
    j = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!j || !j.uuid || !j.type || j.isSidechain) return undefined;
  const c = j.message?.content;
  const tools = Array.isArray(c)
    ? (c as { type?: string; id?: unknown; tool_use_id?: unknown }[]).flatMap((b) => {
        const id = b?.type === 'tool_result' ? b.tool_use_id : b?.type === 'tool_use' ? b.id : undefined;
        return typeof id === 'string' ? [id] : [];
      })
    : [];
  const kind = j.type === 'assistant' ? 'assistant' : j.type === 'user' && (tools.length || !notTyped(j)) ? 'user' : 'other';
  lines.set(j.uuid, { kind, parent: j.parentUuid ?? undefined, tools: tools.length ? tools : undefined });
  if (j.type !== 'attachment') return undefined;
  const t = j.timestamp ? Date.parse(j.timestamp) : NaN;
  if (Number.isNaN(t) || t < since) return undefined;
  // Recalled memories arrive live (memory_recall): their attachment would draw the row twice.
  if ((j.attachment as { type?: unknown } | undefined)?.type === 'relevant_memories') return undefined;
  const e = attachEntry(j);
  if (!e) return undefined;
  const anchor: AttachAnchor = {};
  let p = j.parentUuid ?? undefined;
  for (let n = 0; p && n < 1000; n++) {
    const l = lines.get(p);
    if (!l) break;
    if (l.kind === 'other') {
      p = l.parent;
      continue;
    }
    if (l.tools) anchor.tools = l.tools;
    else if (l.kind === 'user') anchor.prompt = p;
    break;
  }
  return { e, anchor };
}

/** Where an attachment row goes in the entries: after its prompt or tool row and the attachment rows already under it; else the end. */
export function attachIndex(entries: Entry[], anchor: AttachAnchor): number {
  const last = (f: (e: Entry) => boolean) => {
    for (let i = entries.length - 1; i >= 0; i--) if (f(entries[i])) return i;
    return -1;
  };
  let i = -1;
  if (anchor.tools) i = last((e) => e.kind === 'tools' && e.calls.some((c) => anchor.tools!.includes(c.id)));
  else if (anchor.prompt) {
    i = last((e) => e.kind === 'user' && e.uuid === anchor.prompt);
    if (i < 0) i = last((e) => e.kind === 'user');
  }
  if (i < 0) return entries.length;
  i++;
  while (i < entries.length && entries[i].kind === 'info' && (entries[i] as { tone?: string }).tone === 'attach') i++;
  return i;
}

/** A live session's own transcript being tailed for attachment rows. */
export type LiveTail = { id?: string; file?: string; offset: number; since: number; lines: Map<string, TailLine>; timer: ReturnType<typeof setInterval>; reading: boolean; lastBusy: number };

/** A transcript message's content block (the fields the transcript reader uses). */
export type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
export type Block = { type: string; text?: string; thinking?: string; signature?: string; name?: string; id?: string; input?: Record<string, unknown>; tool_use_id?: string; is_error?: boolean };
