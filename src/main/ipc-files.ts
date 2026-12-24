/** IPC: the file explorer, reading / writing / reverting files, watches and diffs (all through insideRoot). */
import { byId, DEMO, GIT_ENV, laneOr, SNAPSHOT, win } from './index';
import type { DirEntry, FileDiff, RevertRequest, RevertResult } from './wire';
import { type Eol, type FileView, hashOf, insideRoot, MAX_PREVIEW, readView, replaceLines, type SaveResult, saveText, watchPath } from './files';
import { dropChangeStats } from './ipc-session';
import { execOff } from './exec';
import { exists, memoryCandidates } from './ipc-settings';
import { handle, on, push as pushTo } from './ipc';
import { isAbsolute, join, resolve } from 'node:path';
import { normPath } from './conflicts';
import { readdir, readFile, stat } from 'node:fs/promises';

// ---------------------------------------------------------------- file explorer (focused lane, read-only)

export const HIDDEN = new Set(['.git', 'node_modules', 'dist', '.next', '__pycache__', '.venv', 'venv', '.pytest_cache', '.turbo', 'coverage']);
/** Build output names that are only noise at the project's top level (src/build is real code). */
export const HIDDEN_TOP = new Set(['out', 'build']);
/** Resolve a path inside the lane's project; links and junctions must also land inside it. */
const inside = (rel: string, laneId?: string) => insideRoot(laneOr(laneId).meta.root, rel);
/**
 * inside(), plus one narrow exception so memory files open in the app's own editor instead of an outside app:
 * an absolute path is allowed only when it is exactly one of this session's memory .md files (memoryFiles():
 * the instruction files its agent reads, like ~/.claude/CLAUDE.md or the project's AGENTS.md), re-checked on every call.
 */
const insideOrMemory = async (rel: string, laneId?: string): Promise<string> => {
  if (typeof rel === 'string' && isAbsolute(rel) && /\.md$/i.test(rel)) {
    const l = laneOr(laneId);
    const want = normPath(resolve(rel));
    const m = memoryCandidates(l.meta.cwd, l.session.kind).find((x) => normPath(resolve(x.path)) === want);
    if (m && (await exists(m.path))) return resolve(rel);
  }
  return inside(rel, laneId);
};

handle('listDir', async (rel: string, laneId?: string): Promise<DirEntry[]> => {
  const dir = inside(rel, laneId);
  const top = !rel || rel === '.';
  const items = (await readdir(dir, { withFileTypes: true })).filter((d) => !HIDDEN.has(d.name) && !(top && HIDDEN_TOP.has(d.name)));
  // Junctions and symlinks report as links; stat them to see whether they are folders.
  const entries = await Promise.all(
    items.map(async (d) => ({
      name: d.name,
      dir: d.isSymbolicLink() ? await stat(join(dir, d.name)).then((x) => x.isDirectory(), () => false) : d.isDirectory(),
    })),
  );
  return entries.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
});

handle('readFile', async (rel: string, laneId?: string): Promise<FileView> => readView(await insideOrMemory(rel, laneId), rel));

/** Save from the preview column's editor. Same inside-the-project check as reads; refuses to overwrite
 *  a file that changed on disk since it was opened unless force ("Keep mine"). fmt.root: the project
 *  folder the editor opened in; the save is refused when the session's root has moved since (rel would
 *  name another project's file). A save counts as an edit by this session: Changes, the tree's dots
 *  and the overlap warnings pick it up. */
handle('writeFile', async (laneId: string, rel: string, text: string, expectedHash: string, force: boolean, fmt: { eol: Eol; bom: boolean; root?: string }): Promise<SaveResult> => {
  const l = byId(laneId);
  if (!l) throw new Error('No such session');
  if (typeof text !== 'string' || typeof expectedHash !== 'string') throw new Error('Bad save request');
  if (typeof fmt?.root === 'string' && fmt.root && normPath(fmt.root) !== normPath(l.meta.root)) return { ok: false, reason: 'moved' };
  const full = await insideOrMemory(rel, laneId);
  const r = await saveText(full, rel, text, expectedHash, !!force, { eol: fmt?.eol === 'crlf' ? 'crlf' : 'lf', bom: !!fmt?.bom });
  if (r.ok) {
    l.touchedAt.set(normPath(full), Date.now());
    l.session.markTouched(full);
    dropChangeStats(l);
  }
  return r;
});

/** Changes' per-hunk Revert: writes the hunk's last-commit text back (undo writes the new text again), only
 *  over the version the diff was computed on, and tells the session (Session.tellClaude; an undo first takes back
 *  a note still waiting for the next prompt). Never in demo / snapshot runs, never in a followed session. */
handle('revertHunk', async (laneId: string, rel: string, req: RevertRequest): Promise<RevertResult> => {
  const l = byId(laneId);
  if (!l) throw new Error('No such session');
  const lines = (a: unknown) => Array.isArray(a) && a.every((x) => typeof x === 'string');
  if (!req || !Number.isInteger(req.at) || !lines(req.expect) || !lines(req.put) || typeof req.hash !== 'string' || typeof req.note !== 'string') throw new Error('Bad revert request');
  if (DEMO || SNAPSHOT) return { ok: false, reason: 'demo' };
  if (l.session.state.follow) return { ok: false, reason: 'follow' };
  if (typeof req.root === 'string' && req.root && normPath(req.root) !== normPath(l.meta.root)) return { ok: false, reason: 'moved' };
  const full = inside(rel, laneId);
  const r = await replaceLines(full, req.at, req.expect, req.put, req.hash);
  if (r.ok) {
    l.touchedAt.set(normPath(full), Date.now());
    l.session.markTouched(full);
    dropChangeStats(l);
    const note = req.note.replace(/\s+/g, ' ').slice(0, 300);
    if (!(typeof req.undoOf === 'string' && l.session.dropNote(req.undoOf))) l.session.tellClaude(note);
  }
  return r;
});

/** Watch a file open in the editor; 'fileChanged' (with the watch id) goes to the window on each change. */
export const fileWatches = new Map<number, () => void>();
let nextWatch = 1;
handle('watchFile', async (laneId: string, rel: string): Promise<number> => {
  const full = await insideOrMemory(rel, laneId);
  const id = nextWatch++;
  fileWatches.set(id, watchPath(full, () => pushTo(win, 'fileChanged', id)));
  return id;
});
on('unwatchFile', (id: number) => {
  fileWatches.get(id)?.();
  fileWatches.delete(id);
});

handle('diffFile', async (rel: string, laneId?: string): Promise<FileDiff> => {
  const full = inside(rel, laneId);
  const root = resolve(laneOr(laneId).meta.root);
  const git = gitAt(root);
  try {
    const head = await hasHead(git, root);
    const status = (await git(['status', '--porcelain', '--', full])).trim();
    // Untracked, or a repo with no commits yet: everything in it is new.
    if (status.startsWith('??') || (!head && status)) return { kind: 'new', text: '' };
    if (!head) return { kind: 'none', text: '' };
    const before = await readFile(full).then(hashOf, () => '');
    const text = await git(['diff', '--no-color', '--no-ext-diff', 'HEAD', '--', full]);
    if (/^( D|D )/.test(status) && text.trim()) return { kind: 'deleted', text };
    const after = await readFile(full).then(hashOf, () => '');
    return { kind: text.trim() ? 'diff' : 'none', text, hash: before === after ? after : '' };
  } catch (e) {
    return { kind: 'nogit', text: (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'git not found' : 'Not in a git repo' };
  }
});

/** git in a folder; paths printed as-is (no octal quoting of non-ASCII names). Rejects when git is missing (ENOENT). */
export function gitAt(cwd: string) {
  return (args: string[]) => execOff('git', ['-c', 'core.quotepath=off', ...args], { cwd, env: GIT_ENV, maxBuffer: 16 * 1024 * 1024 });
}
/**
 * False in a repo with no commits yet (there is no HEAD to diff against). Throws outside a repo or when git is
 * missing. One git run ('rev-parse --verify -q HEAD' exits 1 for no commits, 128 outside a repo), kept 30 s per
 * folder: on Windows every git spawn costs the main process tens of ms, and showing a session asked this twice
 * per handler before any diff ran.
 */
const headCache = new Map<string, { at: number; v: Promise<boolean> }>();
export function hasHead(git: ReturnType<typeof gitAt>, cwd: string): Promise<boolean> {
  const k = cwd.toLowerCase();
  const hit = headCache.get(k);
  if (hit && Date.now() - hit.at < 30_000) return hit.v;
  const v = git(['rev-parse', '--verify', '-q', 'HEAD']).then(
    () => true,
    (e: { code?: number | string }) => {
      if (e?.code === 1) return false;
      throw e;
    },
  );
  v.catch(() => {});
  if (headCache.size > 32) headCache.clear();
  headCache.set(k, { at: Date.now(), v });
  return v;
}
/** Lines in a file the way an editor counts them (a final newline does not start another line). */
export async function countLines(full: string): Promise<{ lines: number; binary: boolean }> {
  try {
    if ((await stat(full)).size > 8 * MAX_PREVIEW) return { lines: 0, binary: true };
    const buf = await readFile(full);
    if (buf.subarray(0, 8000).includes(0)) return { lines: 0, binary: true };
    let n = 0;
    for (const b of buf) if (b === 10) n++;
    return { lines: n + (buf.length && buf[buf.length - 1] !== 10 ? 1 : 0), binary: false };
  } catch {
    return { lines: 0, binary: false };
  }
}
