// Saved conversations read from Claude Code's own files, off the main thread's hot path: the /resume list
// (~/.claude/projects, cached per folder and scope) and the prompt history (~/.claude/history.jsonl, read
// incrementally). No Electron imports, so scripts can time it.
import { listSessions } from '@anthropic-ai/claude-agent-sdk';
import { watch } from 'node:fs';
import { open as openFile, readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

export type SessionSummary = { id: string; title: string; modified: number; branch?: string; cwd?: string; size?: number; archived?: boolean; /** title is one you or your hook set, not a summary or the first prompt. */ custom?: boolean; /** The emoji that opens title, and when its session closed in the app (pastConversations only). */ swatch?: string; closedAt?: number; /** Set on a Codex thread or an Antigravity conversation (Home lists all three). */ engine?: 'codex' | 'antigravity' };
/** Which saved conversations /resume lists: this folder, this repo with its worktrees, or every project. */
export type ResumeScope = 'folder' | 'repo' | 'all';

/** Run fn over items with at most n in flight. */
export async function pool<T>(items: readonly T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

/**
 * /resume's archive, where the CLI keeps it: <project dir>/<session id>/archived.json, {archived, at, by}. An
 * archived conversation counts as archived only while no prompt of yours came after 'at' (the CLI reads the
 * transcript's head and tail for one: going back to it un-archives it).
 */
const ARCHIVE_PEEK = 64 * 1024;
async function archivedNow(transcript: string): Promise<boolean> {
  let at: number;
  try {
    const rec = JSON.parse(await readFile(join(dirname(transcript), basename(transcript, '.jsonl'), 'archived.json'), 'utf8')) as { archived?: unknown; at?: unknown };
    if (rec.archived !== true) return false;
    at = typeof rec.at === 'string' ? Date.parse(rec.at) : NaN;
    if (Number.isNaN(at)) return true;
  } catch {
    return false;
  }
  // A prompt you typed after the archive time (not a tool result, a meta line or a command's own text).
  const promptAfter = (text: string) =>
    text.split('\n').some((line) => {
      if (!(line.includes('"user"') || line.includes('"queued_command"')) || line.includes('"tool_result"')) return false;
      try {
        const j = JSON.parse(line) as { type?: string; timestamp?: string; isMeta?: boolean; isSidechain?: boolean; isCompactSummary?: boolean; origin?: { kind?: string }; message?: { content?: unknown }; attachment?: { type?: string; prompt?: unknown; origin?: { kind?: string } } };
        const queued = j.type === 'attachment' && j.attachment?.type === 'queued_command';
        if ((j.type !== 'user' && !queued) || j.isMeta || j.isSidechain || j.isCompactSummary || typeof j.timestamp !== 'string') return false;
        const origin = queued ? j.attachment?.origin : j.origin;
        if (origin && origin.kind !== 'human') return false;
        const content = queued ? j.attachment?.prompt : j.message?.content;
        const blocks: { type?: string; text?: string }[] = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
        const typed = blocks.some((b) => b.type === 'image' || b.type === 'document' || (b.type === 'text' && typeof b.text === 'string' && b.text.trim() !== '' && !b.text.trimStart().startsWith('<')));
        return typed && Date.parse(j.timestamp) > at;
      } catch {
        return false;
      }
    });
  try {
    const fh = await openFile(transcript, 'r');
    try {
      const { size } = await fh.stat();
      const read = async (from: number) => {
        const buf = Buffer.alloc(Math.min(ARCHIVE_PEEK, size - from));
        await fh.read(buf, 0, buf.length, from);
        return buf.toString('utf8');
      };
      const tail = await read(Math.max(0, size - ARCHIVE_PEEK));
      if (promptAfter(tail)) return false;
      if (size > ARCHIVE_PEEK && promptAfter(await read(0))) return false;
    } finally {
      await fh.close();
    }
  } catch {
    /* unreadable: the record stands */
  }
  return true;
}

/** Names in one project folder (transcripts and per-session folders), or an empty set. */
async function namesIn(dir: string): Promise<Set<string>> {
  try {
    return new Set((await readdir(dir)).map((n) => n.toLowerCase()));
  } catch {
    return new Set();
  }
}

/** Every transcript under projects/, by session id (for long or odd cwds whose folder name isn't the plain slug). Kept 10 s. */
let indexCache: { root: string; at: number; index: Promise<Map<string, string>> } | undefined;
function projectIndex(root: string): Promise<Map<string, string>> {
  if (indexCache && indexCache.root === root && Date.now() - indexCache.at < 10_000) return indexCache.index;
  const index = (async () => {
    const m = new Map<string, string>();
    let dirs: string[] = [];
    try {
      dirs = await readdir(root);
    } catch {
      return m;
    }
    await pool(dirs, 16, async (d) => {
      try {
        for (const n of await readdir(join(root, d))) if (n.endsWith('.jsonl')) m.set(n.slice(0, -6), join(root, d, n));
      } catch {
        /* not a folder */
      }
    });
    return m;
  })();
  indexCache = { root, at: Date.now(), index };
  return index;
}

/** Every transcript's id, as it is now. */
export const transcriptIds = (root: string): Promise<{ has(id: string): boolean }> => ((indexCache = undefined), projectIndex(root));

/**
 * Calls changed when a transcript appears or goes, or an archive record is written, whoever did it: the CLI deletes and
 * renames too. Not when one grows, which a running turn does many times a second. False when there is no folder yet.
 */
export function watchConversations(root: string, changed: () => void): boolean {
  let timer: NodeJS.Timeout | undefined;
  try {
    const w = watch(root, { recursive: true }, (type, name) => {
      if (!name || !(type === 'rename' ? /\.jsonl$/i : /[\\/]archived\.json$/i).test(name)) return;
      clearTimeout(timer);
      timer = setTimeout(changed, 300);
    });
    w.on('error', () => w.close());
    w.unref();
    return true;
  } catch {
    return false;
  }
}

const slug = (cwd: string) => cwd.replace(/[^A-Za-z0-9]/g, '-');
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

async function build(root: string, dir: string, scope: ResumeScope, checkArchive: boolean): Promise<SessionSummary[]> {
  const list = scope === 'all' ? await listSessions({ limit: 400 }) : await listSessions({ dir, limit: scope === 'repo' ? 400 : 200, includeWorktrees: scope === 'repo' });
  const one = (t?: string) => (t ?? '').replace(/\s+/g, ' ').trim();
  const sorted = list.sort((a, b) => b.lastModified - a.lastModified);
  const archived = new Set<string>();
  if (checkArchive) {
    // Where each transcript is: the folder named after its cwd (one readdir per folder), else the index of
    // every project folder. Only a conversation with its own <id> folder can have an archived.json.
    const folders = new Map<string, Promise<Set<string>>>();
    const namesOf = (d: string) => {
      let p = folders.get(d);
      if (!p) folders.set(d, (p = namesIn(d)));
      return p;
    };
    const maybe: string[] = [];
    await pool(sorted, 16, async (x) => {
      const id = x.sessionId;
      const folder = join(root, slug(x.cwd || dir));
      const names = await namesOf(folder);
      let f: string | undefined = names.has(`${id}.jsonl`.toLowerCase()) ? join(folder, `${id}.jsonl`) : undefined;
      if (!f) {
        f = (await projectIndex(root)).get(id);
        if (!f || !(await namesOf(dirname(f))).has(id.toLowerCase())) return;
      } else if (!names.has(id.toLowerCase())) return;
      maybe.push(f);
    });
    await pool(maybe, 8, async (f) => {
      if (await archivedNow(f)) archived.add(basename(f, '.jsonl'));
    });
  }
  return sorted.map((x) => {
    // Titles often start with the folder name ('dev: ...'); untitled ones show the first prompt.
    const folder = base(x.cwd || dir).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let title = one(x.customTitle || x.summary).replace(new RegExp(`^${folder}\\s*:\\s*`, 'i'), '');
    const prompt = one(x.firstPrompt);
    if ((!title || /^(dev|claude|untitled|new lane|new session)$/i.test(title)) && prompt && !prompt.startsWith('<')) {
      title = prompt.length > 60 ? `${prompt.slice(0, 60).trimEnd()}...` : prompt;
    }
    return { id: x.sessionId, title: (title || 'untitled').slice(0, 120), modified: x.lastModified, branch: x.gitBranch, cwd: x.cwd || dir, size: x.fileSize, ...(x.customTitle ? { custom: true } : {}), ...(archived.has(x.sessionId) ? { archived: true } : {}) };
  });
}

/**
 * The /resume list, kept per (folder, scope) for LIST_TTL and until invalidateConversations() (a turn ended,
 * a rename or an archive). Callers asking at the same time share one read.
 */
const LIST_TTL = 10_000;
let generation = 0;
const lists = new Map<string, { gen: number; at: number; list: Promise<SessionSummary[]> }>();
export function invalidateConversations() {
  generation++;
}
export function conversations(root: string, dir: string, scope: ResumeScope, checkArchive: boolean): Promise<SessionSummary[]> {
  const key = `${scope}|${resolve(dir).toLowerCase()}`;
  const hit = lists.get(key);
  if (hit && hit.gen === generation && Date.now() - hit.at < LIST_TTL) return hit.list;
  const entry = { gen: generation, at: Date.now(), list: build(root, dir, scope, checkArchive) };
  entry.list.catch(() => lists.get(key) === entry && lists.delete(key));
  lists.delete(key);
  lists.set(key, entry);
  if (lists.size > 24) lists.delete(lists.keys().next().value!);
  return entry.list;
}

// ---- prompt history: ~/.claude/history.jsonl (read only; the CLI owns that file and appends to it)

type HistoryLine = { display?: string; timestamp?: number; project?: string; pastedContents?: Record<string, { type?: string; content?: string; contentHash?: string }> };
type History = { file: string; size: number; mtime: number; head: string; offset: number; lines: (HistoryLine & { proj: string })[]; version: number };
let history: History | undefined;
const normProj = (p: string) => resolve(p).replace(/[\\/]+$/, '').toLowerCase();
const HEAD = 256;

/** Read what was appended since last time (the whole file when it shrank or its head changed). One read at a time. */
let loading: Promise<History | undefined> | undefined;
function loadHistory(file: string): Promise<History | undefined> {
  const run = (loading ?? Promise.resolve(undefined)).catch(() => undefined).then(() => readHistory(file));
  loading = run;
  return run;
}
async function readHistory(file: string): Promise<History | undefined> {
  const st = await stat(file);
  if (history && history.file === file && history.size === st.size && history.mtime === st.mtimeMs) return history;
  const fh = await openFile(file, 'r');
  try {
    const headBuf = Buffer.alloc(Math.min(HEAD, st.size));
    await fh.read(headBuf, 0, headBuf.length, 0);
    const head = headBuf.toString('latin1');
    const h: History =
      history && history.file === file && st.size >= history.size && head.slice(0, history.head.length) === history.head
        ? history
        : { file, size: 0, mtime: 0, head, offset: 0, lines: [], version: (history?.version ?? 0) + 1 };
    const add = (raw: string) => {
      const j = JSON.parse(raw) as HistoryLine;
      h.lines.push({ ...j, proj: typeof j.project === 'string' ? normProj(j.project) : '' });
    };
    const n = st.size - h.offset;
    if (n > 0) {
      const buf = Buffer.alloc(n);
      await fh.read(buf, 0, n, h.offset);
      // Whole lines only: a line the CLI is still writing (no newline yet) is read next time.
      const end = buf.lastIndexOf(10);
      if (end >= 0) {
        for (const raw of buf.subarray(0, end).toString('utf8').split('\n')) {
          if (!raw.trim()) continue;
          try {
            add(raw);
          } catch {
            /* a broken line */
          }
        }
        h.offset += end + 1;
      }
    }
    h.size = st.size;
    h.mtime = st.mtimeMs;
    h.head = head;
    h.version++;
    history = h;
    return h;
  } finally {
    await fh.close();
  }
}

/** Paste-cache files are named by their content hash, so a read never goes stale. */
const pastes = new Map<string, string | null>();
async function paste(dir: string, hash: string): Promise<string | null> {
  const k = join(dir, `${hash}.txt`);
  if (pastes.has(k)) return pastes.get(k)!;
  let v: string | null = null;
  try {
    v = await readFile(k, 'utf8');
  } catch {
    /* gone: the placeholder stays */
  }
  if (pastes.size > 500) pastes.delete(pastes.keys().next().value!);
  pastes.set(k, v);
  return v;
}

const perFolder = new Map<string, { version: number; out: { text: string; at: number }[] }>();
/** Your prompts in this folder, oldest first (at most 1000), as the CLI's Up / Ctrl+R reads them. */
export async function promptHistory(claudeHome: string, cwd: string): Promise<{ text: string; at: number }[]> {
  let h: History | undefined;
  try {
    h = await loadHistory(join(claudeHome, 'history.jsonl'));
  } catch {
    return [];
  }
  if (!h) return [];
  const want = normProj(cwd);
  const hit = perFolder.get(want);
  if (hit && hit.version === h.version) return hit.out;
  const pasteCache = join(claudeHome, 'paste-cache');
  const mine = h.lines.filter((x) => x.proj === want && typeof x.display === 'string' && x.display.trim()).slice(-1000);
  const out: { text: string; at: number }[] = [];
  for (const x of mine) {
    // '[Pasted text #N +L lines]' comes back as what was pasted, as the CLI's Up does.
    let text = x.display!;
    if (x.pastedContents && /\[Pasted text #\d+/.test(text)) {
      const found = new Map<string, string>();
      for (const m of text.matchAll(/\[Pasted text #(\d+)(?: \+\d+ lines)?\]/g)) {
        const p = x.pastedContents[m[1]];
        if (p?.type !== 'text') continue;
        if (typeof p.content === 'string') found.set(m[0], p.content);
        else if (p.contentHash && /^[\w-]+$/.test(p.contentHash)) {
          const v = await paste(pasteCache, p.contentHash);
          if (v !== null) found.set(m[0], v);
        }
      }
      text = text.replace(/\[Pasted text #(\d+)(?: \+\d+ lines)?\]/g, (m) => found.get(m) ?? m);
    }
    out.push({ text, at: typeof x.timestamp === 'number' ? x.timestamp : 0 });
  }
  perFolder.set(want, { version: h.version, out });
  if (perFolder.size > 32) perFolder.delete(perFolder.keys().next().value!);
  return out;
}
