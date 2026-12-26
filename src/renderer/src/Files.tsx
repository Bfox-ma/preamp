import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { DirEntry, FileDiff, FileView } from '../../main/index';
import type { Hunk } from '../../core/tools';
import { langForPath, tokenize, tokenStyle, type ThemedToken } from './highlight';
import { CodeEditor, CompareView, type ChangeLines, type EditorApi } from './Editor';
import { CliDiff, SideDiff, type DiffRow } from './Prompts';
import { Icon } from './ui';
import { Ico, type IconName } from './icons';
import { addComment, commentsOf, dropComment, hunkSnippet, subscribeComments, whereOf, type DiffComment } from './diffComments';
import { glide } from './instant';

const join = (a: string, b: string) => (a ? `${a}/${b}` : b);
const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();
/** Drag type for a file dragged from the tree: JSON { laneId, rel }; dropped on that session's chat it becomes @rel. */
export const FILE_DRAG = 'text/x-quill-file';

// ---- unsaved in-app edits, per session: open previews with edits plus edits kept from previews that
// were closed or switched away from. The tree, the Changes list and the session card mark them; closing
// a session or the app asks first.
/** root: the project folder the edits were made in (a session's root can move; a save there is refused). */
type Kept = { text: string; hash: string; clean: string; eol?: FileView['eol']; bom?: boolean; root?: string };
/** Shown read-only: binary, over 1 MB, or not UTF-8 (saving would corrupt it). */
const readOnly = (f: FileView) => f.binary || f.truncated || f.encoding === 'other';
const sameRoot = (a?: string, b?: string) => !a || !b || norm(a).replace(/\/+$/, '') === norm(b).replace(/\/+$/, '');
/** Edits of previews that were unmounted (another file opened, session or tab switched), so opening
 *  the file again brings them back. Keyed by lane id + ':' + path. */
const unsaved = new Map<string, Kept>();
/** Previews on screen right now, so Save all / Discard can reach their editors. */
const openEditors = new Map<string, { save: () => Promise<boolean>; discard: () => void }>();
/** lane id -> paths (real case) with unsaved edits. */
const dirtyByLane = new Map<string, Set<string>>();
const dirtySubs = new Set<() => void>();
let dirtyVersion = 0;
function markDirty(laneId: string, rel: string, on: boolean) {
  const set = dirtyByLane.get(laneId) ?? new Set<string>();
  if (set.has(rel) === on) return;
  if (on) set.add(rel);
  else set.delete(rel);
  dirtyByLane.set(laneId, set);
  dirtyVersion++;
  dirtySubs.forEach((f) => f());
}
const subscribeDirty = (fn: () => void) => {
  dirtySubs.add(fn);
  return () => void dirtySubs.delete(fn);
};
const NONE: string[] = [];
const snapshots = new Map<string, { v: number; list: string[] }>();
/** This session's files with unsaved edits (real-case paths); re-renders when that changes. */
export function useUnsaved(laneId?: string): string[] {
  return useSyncExternalStore(subscribeDirty, () => {
    if (!laneId) return NONE;
    const snap = snapshots.get(laneId);
    if (snap?.v === dirtyVersion) return snap.list;
    const list = [...(dirtyByLane.get(laneId) ?? [])].sort();
    const same = !!snap && snap.list.length === list.length && snap.list.every((x, i) => x === list[i]);
    const next = { v: dirtyVersion, list: same ? snap!.list : list.length ? list : NONE };
    snapshots.set(laneId, next);
    return next.list;
  });
}
/** Files with unsaved edits in these sessions (or in all), for the close prompts. */
export function unsavedIn(laneIds?: string[]): { laneId: string; rel: string }[] {
  const out: { laneId: string; rel: string }[] = [];
  for (const [laneId, set] of dirtyByLane) if (!laneIds || laneIds.includes(laneId)) for (const rel of set) out.push({ laneId, rel });
  return out;
}
/** Save every unsaved file in these sessions (or in all); returns the paths that could not be saved. */
export async function saveAllUnsaved(laneIds?: string[]): Promise<string[]> {
  const failed: string[] = [];
  for (const { laneId, rel } of unsavedIn(laneIds)) {
    const key = `${laneId}:${rel}`;
    const ed = openEditors.get(key);
    let ok = false;
    if (ed) ok = await ed.save();
    else {
      const k = unsaved.get(key);
      if (k) {
        try {
          ok = (await window.quill.writeFile(laneId, rel, k.text, k.hash, false, { eol: k.eol ?? 'lf', bom: !!k.bom, root: k.root })).ok;
        } catch {
          ok = false;
        }
        if (ok) {
          unsaved.delete(key);
          markDirty(laneId, rel, false);
        }
      }
    }
    if (!ok) failed.push(rel);
  }
  return failed;
}
/** Drop every unsaved edit in these sessions (or in all). */
export function discardAllUnsaved(laneIds?: string[]) {
  for (const { laneId, rel } of unsavedIn(laneIds)) {
    const key = `${laneId}:${rel}`;
    openEditors.get(key)?.discard();
    unsaved.delete(key);
    markDirty(laneId, rel, false);
  }
}
/** Screenshots only: pretend a file has unsaved edits so the markers show. */
export function seedUnsaved(laneId: string, rel: string, text: string) {
  unsaved.set(`${laneId}:${rel}`, { text, hash: '', clean: '' });
  markDirty(laneId, rel, true);
}

/** Human sizes: 412 B, 4.2 KB, 48 KB, 2.3 MB. */
export function humanSize(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) (v /= 1024), u++;
  return `${v < 10 ? String(Math.round(v * 10) / 10) : Math.round(v)} ${units[u]}`;
}

/** A file's lines the way an editor counts them: a final newline does not start another line. */
function textLines(text: string): string[] {
  if (!text) return [];
  const l = text.split(/\r?\n/);
  if (l[l.length - 1] === '') l.pop();
  return l;
}

type TreeProps = {
  /** Bumped after each turn so expanded folders re-read from disk. */
  refresh: number;
  /** The lane whose project this is (panes can show several). */
  laneId?: string;
  /** Relative paths (forward slashes, lowercase) the agent edited this session. */
  edited: Set<string>;
  selected?: string;
  onOpen: (rel: string) => void;
  onMention: (rel: string) => void;
  /** The project folder itself can't be read (raw error), or null once it can. The caller shows it. */
  onRootError?: (error: string | null) => void;
  /** Only the files edited this session or with unsaved edits (and the folders above them, open unless you close one). */
  changedOnly?: boolean;
  /** Relative paths (forward slashes, lowercase) with unsaved in-app edits. */
  unsaved?: Set<string>;
};
type DirProps = TreeProps & { rel: string; depth: number; open: Set<string>; toggle: (path: string) => void };

/** IPC errors arrive as "Error invoking remote method 'x': Error: ENOENT ..."; say it plainly. */
export function friendlyError(e: string): string {
  const m = e.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
  if (/ENOENT/.test(m)) return 'No longer exists';
  if (/EPERM|EACCES/.test(m)) return 'Access denied';
  if (/outside the open folder/.test(m)) return "Outside this session's project";
  return m;
}

const indent = (depth: number) => 8 + depth * 16;

/**
 * A file's type mark, monochrome like the rest of the chrome (ADR 0002): a short text tag for code and data files
 * (as VS Code's default set does), a line icon for images, archives and git files, else a plain file.
 */
const MARK_TEXT: Record<string, string> = {
  ts: 'TS', mts: 'TS', cts: 'TS', tsx: 'TS', js: 'JS', mjs: 'JS', cjs: 'JS', jsx: 'JS', json: '{}', jsonc: '{}',
  md: 'M', mdx: 'M', py: 'py', pyw: 'py', css: '#', scss: '#', less: '#', html: '<>', htm: '<>', xml: '<>',
  yml: 'Y', yaml: 'Y', toml: 'T', sh: '$', ps1: '$', cmd: '$', bat: '$', sql: 'DB', rs: 'RS', go: 'GO', cs: 'C#',
  java: 'J', rb: 'RB', php: 'P', txt: 'Tx', csv: ',', env: '=', ini: '=', cfg: '=', lock: 'L',
};
const MARK_ICON: Record<string, IconName> = {
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', ico: 'image', bmp: 'image',
  zip: 'stash', '7z': 'stash', tar: 'stash', gz: 'stash', rar: 'stash',
};
function FileMark({ name }: { name: string }) {
  const lower = name.toLowerCase();
  if (lower.startsWith('.git')) return <Ico n="branch" className="ft-mark" />;
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : '';
  const text = MARK_TEXT[ext];
  if (text) return <span className="ft-mark ft-tag" aria-hidden="true">{text}</span>;
  return <Ico n={MARK_ICON[ext] ?? 'file'} className="ft-mark" />;
}

function Dir({ rel, depth, ...p }: DirProps) {
  const [items, setItems] = useState<DirEntry[] | null>(null);
  // Indent guides: one per open folder above these rows (VS Code's tree guides); lit for the selected file's folder.
  const guides = React.useMemo(() => (rel ? rel.split('/').map((_, i, a) => a.slice(0, i + 1).join('/')) : []), [rel]);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    window.quill.listDir(rel, p.laneId).then(
      (x) => live && (setItems(x), setError('')),
      (e) => live && setError(String(e.message ?? e)),
    );
    return () => {
      live = false;
    };
  }, [rel, p.refresh, p.laneId]);
  useEffect(() => {
    if (depth === 0) p.onRootError?.(error || null);
  }, [error, depth]);

  if (error && depth === 0) return null;
  if (error) return <div className="tree-row note" style={{ paddingLeft: indent(depth) }}>Can't open: {friendlyError(error)}</div>;
  if (!items) return null;
  if (!items.length && depth > 0) return <div className="tree-row note" style={{ paddingLeft: indent(depth) + 16 }}>empty</div>;
  const inside = (path: string) => [...p.edited, ...(p.changedOnly ? (p.unsaved ?? []) : [])].some((e) => e.startsWith(norm(path) + '/'));
  const changed = (k: string) => p.edited.has(k) || !!p.unsaved?.has(k);
  const shown = p.changedOnly ? items.filter((it) => (it.dir ? inside(join(rel, it.name)) : changed(norm(join(rel, it.name))))) : items;
  return (
    <>
      {shown.map((it) => {
        const path = join(rel, it.name);
        const isOpen = it.dir && p.open.has(path);
        const edited = !it.dir && p.edited.has(norm(path));
        const editedInside = it.dir && inside(path);
        const mine = !it.dir && !!p.unsaved?.has(norm(path));
        const mineInside = it.dir && !!p.unsaved && [...p.unsaved].some((u) => u.startsWith(norm(path) + '/'));
        return (
          <React.Fragment key={it.name}>
            <div
              className={`tree-row${p.selected === path ? ' sel' : ''}`}
              style={{ paddingLeft: indent(depth) }}
              title={mine || mineInside ? `${path}\nUnsaved changes` : path}
              onClick={(e) => {
                if (!it.dir) return e.shiftKey ? p.onMention(path) : p.onOpen(path);
                if (e.detail > 1) return; // a double-click on a folder must not flick it open and shut
                p.toggle(path);
              }}
              onDoubleClick={() => !it.dir && p.onMention(path)}
              draggable={!it.dir}
              onDragStart={(e) => {
                e.dataTransfer.setData(FILE_DRAG, JSON.stringify({ laneId: p.laneId, rel: path }));
                e.dataTransfer.effectAllowed = 'copy';
              }}
            >
              {guides.map((g, i) => (
                <span key={i} className={`ft-guide${p.selected?.startsWith(g + '/') && !p.selected.slice(g.length + 1).includes('/') ? ' on' : ''}`} style={{ left: indent(i) + 6 }} />
              ))}
              <span className="twisty">{it.dir ? Icon.chevron(isOpen, 9) : <FileMark name={it.name} />}</span>
              <span className={`ellipsis${edited || mine ? ' edited' : ''}`}>{it.name}</span>
              {mine || mineInside ? (
                <span className={`tree-unsaved${mineInside ? ' tree-unsaved-in' : ''}`} title="Unsaved changes" aria-label="Unsaved changes">{'●'}</span>
              ) : (
                (edited || editedInside) && <span className="edit-dot" />
              )}
            </div>
            {isOpen && <Dir {...p} rel={path} depth={depth + 1} />}
          </React.Fragment>
        );
      })}
    </>
  );
}

/** Open folders per session, so switching sessions (or an @mention) keeps the tree as it was. */
const openByLane = new Map<string, Set<string>>();

/** Memoised: the rail passes stable callbacks and sets, so a wire push that changes nothing here skips the tree. */
export const FileTree = React.memo(function FileTree(p: TreeProps) {
  const key = p.laneId ?? '';
  const [open, setOpen] = useState<Set<string>>(() => openByLane.get(key) ?? new Set());
  useEffect(() => {
    openByLane.set(key, open);
  }, [open, key]);
  useEffect(() => () => p.onRootError?.(null), []);
  // Open the folders above the current file (a file link can land deep in the tree).
  useEffect(() => {
    if (!p.selected) return;
    const parts = p.selected.split('/').slice(0, -1);
    const above = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
    if (above.every((a) => open.has(a))) return;
    setOpen((o) => new Set([...o, ...above]));
  }, [p.selected]);
  const toggle = (path: string) =>
    setOpen((o) => {
      const next = new Set(o);
      next.has(path) ? next.delete(path) : next.add(path);
      return next;
    });
  // Changed only: every folder above an edited file starts open; the ones you close stay closed.
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const above = new Set<string>();
  if (p.changedOnly) {
    for (const e of [...p.edited, ...(p.unsaved ?? [])]) {
      const parts = e.split('/').slice(0, -1);
      parts.forEach((_, i) => above.add(parts.slice(0, i + 1).join('/')));
    }
  }
  // The tree's paths keep their real case; edited paths are lowercase.
  const changedOpen = { has: (path: string) => above.has(norm(path)) && !closed.has(norm(path)) } as Set<string>;
  const toggleClosed = (path: string) =>
    setClosed((c) => {
      const next = new Set(c);
      next.has(norm(path)) ? next.delete(norm(path)) : next.add(norm(path));
      return next;
    });
  if (p.changedOnly && !p.edited.size && !p.unsaved?.size) return <div className="tree"><div className="tree-row note">Nothing edited yet</div></div>;
  return (
    <div className="tree">
      <Dir {...p} rel="" depth={0} open={p.changedOnly ? changedOpen : open} toggle={p.changedOnly ? toggleClosed : toggle} />
    </div>
  );
});

type Row = { cls: 'add' | 'del' | 'ctx' | 'hunk'; text: string; n?: number };

/** A unified diff as rows: git headers (everything before the first @@) dropped, '@@ -a +b @@ fn'
 *  turned into 'Line b · fn', new-side line numbers on added and unchanged lines. */
function parseDiff(text: string): { rows: Row[]; add: number; del: number; binary: boolean } {
  const rows: Row[] = [];
  let inHunk = false;
  let n = 0;
  let add = 0;
  let del = 0;
  let binary = false;
  for (const l of text.split(/\r?\n/)) {
    if (l.startsWith('diff --git')) {
      inHunk = false;
      continue;
    }
    if (!inHunk && !l.startsWith('@@')) {
      if (/^Binary files /.test(l)) binary = true;
      continue;
    }
    if (l.startsWith('@@')) {
      inHunk = true;
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(l);
      n = m ? Number(m[2]) : 0;
      const at = n || Number(m?.[1] ?? 0); // a removed file has no new side
      rows.push({ cls: 'hunk', text: `Line ${at}${m?.[3]?.trim() ? ` · ${m[3].trim()}` : ''}` });
      continue;
    }
    if (l.startsWith('\\')) continue; // '\ No newline at end of file'
    if (l.startsWith('+')) rows.push({ cls: 'add', text: l.slice(1), n: n++ }), add++;
    else if (l.startsWith('-')) rows.push({ cls: 'del', text: l.slice(1) }), del++;
    else if (l.startsWith(' ')) rows.push({ cls: 'ctx', text: l.slice(1), n: n++ });
  }
  return { rows, add, del, binary };
}

/** A git patch drawn as the Changes tab draws it (the overnight report uses it). */
export const PatchView = ({ text }: { text: string }) => <DiffRows rows={parseDiff(text).rows} />;

function DiffRows({ rows }: { rows: Row[] }) {
  const width = String(rows.reduce((m, r) => Math.max(m, r.n ?? 0), 0)).length;
  return (
    <pre className="diff file-diff">
      {rows.map((r, i) =>
        r.cls === 'hunk' ? (
          <div key={i} className="diff-line hunk">{r.text}</div>
        ) : (
          <div key={i} className={`diff-line ${r.cls}`}>
            <span className="ln">{(r.n === undefined ? '' : String(r.n)).padStart(width)}</span>
            <span className="diff-mark">{r.cls === 'add' ? '+' : r.cls === 'del' ? '-' : ' '}</span>
            <span className="diff-tx">{r.text || ' '}</span>
          </div>
        ),
      )}
    </pre>
  );
}

// ---- Changes review (design B): the selected file's diff hunk by hunk, unified or side by side, with
// per-hunk Revert (writes the last commit's text back and tells the session) and Accept (seen; UI only).

/** One hunk of a git diff: rows as CliDiff draws them, plus each side's lines for Revert. */
export type DiffHunk = { oldStart: number; oldCount: number; newStart: number; newCount: number; fn: string; rows: DiffRow[]; oldLines: string[]; newLines: string[] };
/** git's unified diff as hunks (headers before the first @@ dropped; '\ No newline' markers skipped). */
export function parseHunks(text: string): DiffHunk[] {
  const out: DiffHunk[] = [];
  let h: DiffHunk | null = null;
  let o = 0;
  let n = 0;
  for (const l of text.split(/\r?\n/)) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(l);
    if (m) {
      h = { oldStart: +m[1], oldCount: m[2] === undefined ? 1 : +m[2], newStart: +m[3], newCount: m[4] === undefined ? 1 : +m[4], fn: m[5].trim(), rows: [], oldLines: [], newLines: [] };
      out.push(h);
      o = h.oldStart;
      n = h.newStart;
      continue;
    }
    if (!h || l.startsWith('\\')) continue;
    if (l.startsWith('diff --git')) {
      h = null;
      continue;
    }
    const t = l.slice(1);
    if (l.startsWith('+')) h.rows.push({ kind: 'add', text: t, n: n++ }), h.newLines.push(t);
    else if (l.startsWith('-')) h.rows.push({ kind: 'del', text: t, n: o++ }), h.oldLines.push(t);
    else if (l.startsWith(' ')) h.rows.push({ kind: 'ctx', text: t, n: n++ }), o++, h.oldLines.push(t), h.newLines.push(t);
  }
  return out;
}
/** A hunk's identity across re-reads of the diff (its two sides), for Accept. */
const hunkSig = (h: { oldLines: string[]; newLines: string[] }) => `${h.oldLines.join('\n')}\u0000${h.newLines.join('\n')}`;
/** Where a hunk's lines start in the file now (0-based); a hunk with no new lines sits after line newStart. */
const hunkAt = (h: DiffHunk) => (h.newCount === 0 ? h.newStart : h.newStart - 1);
const hunkLines = (start: number, count: number) => (count <= 1 ? `line ${Math.max(start, 1)}` : `lines ${start}-${start + count - 1}`);

/** A hunk you reverted: kept so it shows (dimmed, with the note Claude got) and can be undone while the file is as the revert left it. */
type Reverted = { sig: string; at: number; oldLines: string[]; newLines: string[]; rows: DiffRow[]; oldStart: number; newStart: number; label: string; hash: string; note: string; from: string };
type Review = { accepted: Set<string>; reverted: Reverted[] };
/** Review state per session + file (lane id + ':' + path); UI only, lives for the window. */
const reviews = new Map<string, Review>();
const reviewOf = (key: string) => {
  let r = reviews.get(key);
  if (!r) reviews.set(key, (r = { accepted: new Set(), reverted: [] }));
  return r;
};
/** Demo screenshots only (view changes-revert): a hunk shown as reverted. */
export function seedReverted(laneId: string, rel: string, r: Omit<Reverted, 'sig' | 'hash' | 'from'>) {
  reviewOf(`${laneId}:${rel}`).reverted.push({ ...r, sig: hunkSig(r), hash: '', from: '' });
}

const LAYOUT_KEY = 'quill.diffLayout';
/** The Changes tab's diff layout for diffs opened from now on (Settings > Chat). */
export function setDiffLayout(v: 'split' | 'unified') {
  try {
    localStorage.setItem(LAYOUT_KEY, v);
  } catch {
    /* per-machine convenience only */
  }
}
export const getDiffLayout = (): 'split' | 'unified' => getLayout();
const getLayout = (): 'split' | 'unified' => {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'unified' ? 'unified' : 'split';
  } catch {
    return 'split';
  }
};
/** Below this width the side-by-side layout falls back to unified (two columns of code would not fit). */
const SPLIT_MIN_PX = 760;

/** The input under a hunk: Enter keeps the comment, Shift+Enter is a new line, Esc drops it. */
function CommentInput({ label, onSave, onCancel }: { label: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState('');
  return (
    <textarea
      className="chg-cm-in"
      autoFocus
      rows={Math.min(6, text.split('\n').length)}
      value={text}
      maxLength={4000}
      placeholder="Comment for the session: Enter adds it, Esc cancels"
      aria-label={label}
      onChange={(e) => setText(e.currentTarget.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          onCancel();
        } else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          text.trim() ? onSave(text) : onCancel();
        }
      }}
    />
  );
}

function CommentRow({ laneId, c, where }: { laneId: string; c: DiffComment; where?: boolean }) {
  return (
    <div className="chg-cm">
      {where && <span className="chg-cm-at">{whereOf(c)}</span>}
      <span className="chg-cm-tx">{c.text}</span>
      <button className="chip" title="Remove this comment" aria-label={`Remove the comment on ${whereOf(c)}`} onClick={() => dropComment(laneId, c.id)}>Remove</button>
    </div>
  );
}

function ChangesReview({ rel, laneId, hunks, hash, canRevert, why, onRevert, total = 0 }: {
  rel: string;
  /** The file's line count now, for Studio's overview ruler. */
  total?: number;
  laneId?: string;
  hunks: DiffHunk[];
  hash?: string;
  /** Revert is offered (a real session, text file, no unsaved edits, not followed). */
  canRevert: boolean;
  /** Why Revert is off, as the button's title. */
  why?: string;
  /** Runs a revert / undo in main; resolves to an error text, or the file's new hash when it worked. */
  onRevert: (req: { at: number; expect: string[]; put: string[]; hash: string; note: string; undoOf?: string }) => Promise<string | { hash: string }>;
}) {
  const key = `${laneId ?? ''}:${rel}`;
  const review = reviewOf(key);
  const comments = useSyncExternalStore(subscribeComments, () => commentsOf(laneId)).filter((c) => c.rel === rel);
  /** The hunk whose comment input is open (hunkSig). */
  const [commenting, setCommenting] = useState<string>();
  const [, bump] = useState(0);
  const [layout, setLayoutState] = useState(getLayout);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth < SPLIT_MIN_PX));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => setBusy(false), [hash]); // a fresh diff: the buttons work again
  const setLayout = (v: 'split' | 'unified') => {
    setLayoutState(v);
    try {
      localStorage.setItem(LAYOUT_KEY, v);
    } catch {
      /* this window only */
    }
  };
  const split = layout === 'split' && !narrow;
  // Comments whose hunk has changed since: still in the draft, so still shown, above the hunks.
  const loose = comments.filter((c) => !hunks.some((h) => hunkSig(h) === c.sig));
  const name = rel.split('/').pop() ?? rel;
  const live = new Set(hunks.map(hunkSig));
  // A revert whose hunk is back in a newer diff (edited again, or undone elsewhere) is no longer shown as reverted.
  review.reverted = review.reverted.filter((r) => !live.has(r.sig) || r.from === (hash ?? ''));

  const run = async (req: Parameters<typeof onRevert>[0], after: (hash: string) => void) => {
    setBusy(true);
    setErr('');
    const r = await onRevert(req);
    if (typeof r === 'string') {
      setErr(r);
      setBusy(false);
      return;
    }
    after(r.hash);
    bump((n) => n + 1);
  };
  const revert = (h: DiffHunk, i: number) => {
    if (!hash) return setErr('The file changed while its diff was read; reopen it to try again');
    const label = hunkLines(h.newStart, h.newCount);
    const hash0 = hash;
    const note = `User reverted ${label} of ${rel} back to the last commit's text (hunk ${i + 1} of ${hunks.length} in the diff)`;
    void run({ at: hunkAt(h), expect: h.newLines, put: h.oldLines, hash, note }, (hash) => review.reverted.push({ sig: hunkSig(h), at: hunkAt(h), oldLines: h.oldLines, newLines: h.newLines, rows: h.rows, oldStart: h.oldStart, newStart: h.newStart, label, hash, note, from: hash0 }));
  };
  const undo = (r: Reverted) => {
    if (!r.hash) return setErr('Nothing to undo here');
    const note = `User undid the revert of ${r.label} of ${rel}; your version of those lines is back`;
    void run({ at: r.at, expect: r.oldLines, put: r.newLines, hash: r.hash, note, undoOf: r.note }, () => (review.reverted = review.reverted.filter((x) => x !== r)));
  };
  const accept = (h: DiffHunk) => {
    const sig = hunkSig(h);
    review.accepted.has(sig) ? review.accepted.delete(sig) : review.accepted.add(sig);
    bump((n) => n + 1);
  };

  // Hunks and reverted records in file order, with the unchanged lines between them folded.
  type Item = { h: DiffHunk; i: number } | { r: Reverted };
  const items: Item[] = [...hunks.map((h, i) => ({ h, i })), ...review.reverted.map((r) => ({ r }))].sort((a, b) => ('h' in a ? a.h.newStart : a.r.newStart) - ('h' in b ? b.h.newStart : b.r.newStart));
  const accepted = hunks.filter((h) => review.accepted.has(hunkSig(h))).length;
  const draw = (rows: DiffRow[], oldStart: number, newStart: number) =>
    split ? <SideDiff rows={rows} path={rel} oldStart={oldStart} newStart={newStart} /> : <CliDiff groups={[rows]} path={rel} />;
  let lastOld = 1;
  return (
    <div className={`chg-review${split && total > 0 ? ' st-ruled' : ''}`} ref={box}>
      {split && total > 0 && (
        // Studio (design C1 + C3's ruler, 2026-11-27): where every hunk sits in the file, lit green (added), red
        // (removed) or both; click one to scroll to it.
        <div className="st-ruler" aria-hidden="true">
          {hunks.map((h, i) => {
            const add = h.rows.some((r) => r.kind === 'add');
            const del = h.rows.some((r) => r.kind === 'del');
            return (
              <i
                key={i}
                className={add && del ? 'm' : add ? 'a' : 'd'}
                title={`Hunk ${i + 1} · ${hunkLines(h.newStart, h.newCount)}`}
                style={{ top: `${(Math.max(0, h.newStart - 1) / total) * 100}%`, height: `max(4px, ${(Math.max(1, h.newCount) / total) * 100}%)` }}
                onClick={() => box.current?.querySelectorAll('.chg-hunk:not(.chg-reverted)')[i]?.scrollIntoView({ block: 'start', behavior: glide() })}
              />
            );
          })}
        </div>
      )}
      <div className="chg-bar">
        <span className="chg-sum">
          {hunks.length} {hunks.length === 1 ? 'hunk' : 'hunks'}
          {accepted > 0 && ` · ${accepted} accepted`}
          {review.reverted.length > 0 && ` · ${review.reverted.length} reverted`}
        </span>
        <span className="seg chg-layout" title={narrow ? 'Too narrow for side by side; showing unified' : undefined}>
          <button className={!split ? 'on' : ''} onClick={() => setLayout('unified')}>Unified</button>
          <button className={`${split ? 'on' : ''}${narrow ? ' off' : ''}`} aria-disabled={narrow} onClick={() => !narrow && setLayout('split')}>Side by side</button>
        </span>
      </div>
      {err && <div className="chg-err" role="alert">{err}</div>}
      {laneId && loose.map((c) => <CommentRow key={c.id} laneId={laneId} c={c} where />)}
      {split && (
        <div className="chg-cols" aria-hidden="true">
          <span>Before · last commit</span>
          <span>After · on disk now</span>
        </div>
      )}
      {items.map((it) => {
        const start = 'h' in it ? it.h.oldStart : it.r.oldStart;
        const gap = start - lastOld;
        const fold = gap > 0 ? <div className="chg-fold">{'…'} {gap} unchanged {gap === 1 ? 'line' : 'lines'}</div> : null;
        if ('r' in it) {
          const r = it.r;
          lastOld = r.oldStart + r.oldLines.length;
          return (
            <React.Fragment key={`r:${r.sig}`}>
              {fold}
              <div className="chg-hunk chg-reverted" data-gutter="Reverted">
                <div className="chg-head">
                  <span className="chg-where">{r.label[0].toUpperCase() + r.label.slice(1)}</span>
                  <span className="chg-note" title={r.note}>Reverted by you · Claude told: "{r.note}"</span>
                  <span className="chg-fill" />
                  {r.hash && <button className="chip" aria-disabled={busy} onClick={() => !busy && undo(r)} title="Write the session's version of these lines back">Undo revert</button>}
                </div>
                <div className="chg-rows">{draw(r.rows, r.oldStart, r.newStart)}</div>
              </div>
            </React.Fragment>
          );
        }
        const { h, i } = it;
        lastOld = h.oldStart + h.oldCount;
        const sig = hunkSig(h);
        const ok = review.accepted.has(sig);
        return (
          <React.Fragment key={`h:${i}:${h.newStart}`}>
            {fold}
            <div className={`chg-hunk${ok ? ' chg-accepted' : ''}`} data-gutter={`Hunk ${i + 1}`}>
              <div className="chg-head">
                <span className="chg-where">Hunk {i + 1} of {hunks.length} · {hunkLines(h.newStart, h.newCount)}</span>
                {h.fn && <span className="chg-fn">{h.fn}</span>}
                {ok && <span className="chg-ok">Accepted</span>}
                <span className="chg-fill" />
                <button className="chip" aria-disabled={busy || !canRevert} title={canRevert ? "Write the last commit's text for these lines back to the file and tell the session" : why} onClick={() => !busy && canRevert && revert(h, i)}>
                  <Ico n="return" />Revert hunk
                </button>
                <button className={`chip${ok ? ' on' : ''}`} aria-pressed={ok} onClick={() => accept(h)} title="Mark this hunk as reviewed (nothing is written)">
                  {ok ? 'Accepted' : 'Accept'}
                </button>
                {laneId && (
                  <button className={`chip${commenting === sig ? ' on' : ''}`} aria-expanded={commenting === sig} onClick={() => setCommenting(commenting === sig ? undefined : sig)} title="Write a comment on this hunk; send them all from the top of the file list">
                    Comment
                  </button>
                )}
              </div>
              <div className="chg-rows">{draw(h.rows, h.oldStart, h.newStart)}</div>
              {laneId && comments.filter((c) => c.sig === sig).map((c) => <CommentRow key={c.id} laneId={laneId} c={c} />)}
              {laneId && commenting === sig && (
                <CommentInput
                  label={`Comment on ${rel}, ${hunkLines(h.newStart, h.newCount)}`}
                  onCancel={() => setCommenting(undefined)}
                  onSave={(text) => {
                    const start = Math.max(1, h.newStart);
                    addComment(laneId, { rel, start, end: Math.max(start, h.newStart + h.newCount - 1), sig, text, snippet: hunkSnippet(h.rows) });
                    setCommenting(undefined);
                  }}
                />
              )}
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
}

/** Lines of the file now that this turn's edits wrote (each edit's hunks shift the lines marked before it). */
export type TurnEdit = { hunks?: Hunk[]; created?: boolean };
export function turnLines(edits: TurnEdit[]): { lines: number[]; all: boolean } {
  let marked = new Set<number>();
  let all = false;
  for (const e of edits) {
    if (e.created || !e.hunks?.length) {
      if (e.created) (all = true), (marked = new Set());
      continue;
    }
    const hs = [...e.hunks].sort((a, b) => a.oldStart - b.oldStart);
    const next = new Set<number>();
    const spans = hs.map((h) => {
      const lines = h.lines.filter((l) => !l.startsWith('\\'));
      const oldCount = lines.filter((l) => !l.startsWith('+')).length;
      const newCount = lines.filter((l) => !l.startsWith('-')).length;
      return { h, lines, from: h.oldStart, to: h.oldStart + oldCount, delta: newCount - oldCount };
    });
    for (const sp of spans) {
      let o = sp.h.oldStart;
      let n = sp.h.newStart;
      for (const l of sp.lines) {
        if (l.startsWith('+')) next.add(n++);
        else if (l.startsWith('-')) o++;
        else {
          if (marked.has(o)) next.add(n);
          o++, n++;
        }
      }
    }
    for (const m of marked) {
      if (spans.some((sp) => m >= sp.from && m < sp.to)) continue; // handled inside the hunk
      next.add(m + spans.filter((sp) => sp.to <= m).reduce((d, sp) => d + sp.delta, 0));
    }
    marked = next;
  }
  return { lines: [...marked], all };
}

/** disk null: deleted on disk; unusable: now binary / over 1 MB / not UTF-8 there (no Reload, saving refused). */
type Conflict = { disk: FileView | null; unusable?: boolean };
/** An edit Claude just made to the previewed file (follow edits): seq tells one edit from the next. */
export type EditFlash = { seq: number; hunks?: Hunk[]; created?: boolean };
/** '+3 −1 at line 42' for an edit's hunks. */
export function flashSummary(f: EditFlash): string {
  if (f.created || !f.hunks?.length) return f.created ? 'wrote the file' : 'changed the file';
  const add = f.hunks.reduce((a, h) => a + h.lines.filter((l) => l.startsWith('+')).length, 0);
  const del = f.hunks.reduce((a, h) => a + h.lines.filter((l) => l.startsWith('-')).length, 0);
  return `+${add} −${del} at line ${f.hunks[0].newStart}`;
}

/** A file beside the chat (or in Changes): an editor for text files up to 1 MB, a read-only preview
 *  for bigger ones, and a Diff view against the last commit. */
/** The editor cursor's place, kept out of FilePreview's state so a cursor move only re-renders the status line. */
function makePos() {
  let v = { ln: 1, col: 1, lines: 0 };
  const subs = new Set<() => void>();
  return {
    set: (ln: number, col: number, lines: number) => {
      v = { ln, col, lines };
      subs.forEach((f) => f());
    },
    get: () => v,
    sub: (f: () => void) => (subs.add(f), () => void subs.delete(f)),
  };
}

/** Studio's status line under the editor (design E1): line, column and line count lit, Ctrl+S to save. */
function EdPos({ pos }: { pos: ReturnType<typeof makePos> }) {
  const v = useSyncExternalStore(pos.sub, pos.get);
  return (
    <div className="st-ed-pos" aria-hidden="true">
      <span className="hf-label">ln</span><span className="st-ed-v">{v.ln}</span>
      <span className="hf-label">col</span><span className="st-ed-v">{v.col}</span>
      {v.lines > 0 && <><span className="hf-label">lines</span><span className="st-ed-v">{v.lines}</span></>}
      <span className="st-ed-gap" />
      <kbd>Ctrl S</kbd> save
    </div>
  );
}

export function FilePreview({ rel, refresh, edited, onMention, laneId, root, line, onClose, onSaved, claudeWants, follow, flash, onFlashed, range, followEdits, onFollowEdits, review, turnEdits, followTrail }: {
  rel: string;
  refresh: number;
  edited: boolean;
  onMention: () => void;
  laneId?: string;
  /** The session's project folder now. The preview stays on the folder it opened in: when the root moves,
   *  it stops re-reading (the same path would be another project's file) and saves are refused. */
  root?: string;
  /** Scroll to and mark this line (1-based), opening on the full file. */
  line?: number;
  /** Shown as a close X at the end of the header (asks first when there are unsaved edits). */
  onClose?: () => void;
  /** After a save (the caller re-reads change counts). */
  onSaved?: () => void;
  /** Claude has a pending Edit / Write on this file. */
  claudeWants?: boolean;
  /** The session follows a terminal conversation (which may edit files too). */
  follow?: boolean;
  /** Follow edits: Claude just edited this file; show it landing (or a notice when you have unsaved edits). */
  flash?: EditFlash;
  /** The flash was applied: the caller drops it so a remount never replays it. */
  onFlashed?: () => void;
  /** A walkthrough step: highlight these lines. */
  range?: { start: number; end: number };
  /** The Follow edits toggle in the header (shown when onFollowEdits is given). */
  followEdits?: boolean;
  onFollowEdits?: () => void;
  /** The Changes tab: the diff hunk by hunk with Revert / Accept and a unified / side-by-side switch. */
  review?: boolean;
  /** This turn's edits to this file, oldest first: the change gutter marks their lines (earlier changes vs the last commit get the other mark). */
  turnEdits?: TurnEdit[];
  /** Follow edits: the files it followed, oldest first (shown as 'Followed: a → b'). */
  followTrail?: string[];
}) {
  const [pos] = useState(makePos);
  // Opens on Diff for files Claude edited this session, else on the file; a file with nothing to
  // compare opens on the file, a deleted one on Diff.
  const [file, setFile] = useState<FileView | null>(null);
  const [error, setError] = useState('');
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [view, setView] = useState<'file' | 'changes'>(edited && !line ? 'changes' : 'file');
  const body = useRef<HTMLDivElement>(null);

  // ---- editing state (callers key this component by path, so a new file is a fresh instance)
  const key = `${laneId ?? ''}:${rel}`;
  const api = useRef<EditorApi | null>(null);
  const [start, setStart] = useState<{ initial: string; clean: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [compare, setCompare] = useState<string | null>(null);
  const [keepMine, setKeepMine] = useState(false);
  const [note, setNote] = useState('');
  const [ask, setAsk] = useState<null | (() => void)>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSavedN] = useState(0);
  const live = useRef({ file, dirty, conflict, clean: '', saving: false, recheckAfter: false, discard: false });
  live.current.file = file;
  live.current.dirty = dirty;
  live.current.conflict = conflict;
  const editable = !!file && !readOnly(file) && !!laneId;
  // The folder this preview opened in; rootNow tracks the session's root for the async reads.
  const openRoot = useRef(root);
  const rootNow = useRef(root);
  rootNow.current = root;
  const moved = () => !sameRoot(openRoot.current, rootNow.current);

  useEffect(() => {
    let alive = true;
    window.quill.diffFile(rel, laneId).then(
      (d) => {
        if (!alive) return;
        setDiff(d);
        if (d.kind === 'none' || d.kind === 'nogit') setView('file');
        else if (d.kind === 'deleted') setView('changes');
      },
      () => alive && setDiff(null),
    );
    return () => {
      alive = false;
    };
  }, [rel, refresh, laneId, saved]);

  /** First read: start the editor (with edits kept from an earlier visit, if any). */
  const firstRead = (f: FileView) => {
    live.current.file = f;
    setFile(f);
    const kept = unsaved.get(key);
    // Kept edits stay kept (and marked) when they can't be loaded here.
    if (readOnly(f)) return void (kept && setNote('Your unsaved edits are kept, but the file on disk is now binary, over 1 MB or not UTF-8'));
    if (kept && !sameRoot(kept.root, openRoot.current)) {
      setStart({ initial: f.text, clean: f.text });
      return setNote(`Your unsaved edits to this path are from ${kept.root} and stay kept there`);
    }
    unsaved.delete(key);
    live.current.clean = f.text;
    if (!kept) return setStart({ initial: f.text, clean: f.text });
    if (kept.hash === f.hash) return setStart({ initial: kept.text, clean: f.text });
    // It changed on disk while you were away: keep your edits, based on what you started from.
    live.current.clean = kept.clean;
    const based = { ...f, text: kept.clean, hash: kept.hash };
    live.current.file = based;
    setFile(based);
    setStart({ initial: kept.text, clean: kept.clean });
    setConflict({ disk: f });
  };
  /** The file changed on disk (watcher, end of a turn, a refresh): reload quietly, or flag it when you have edits. */
  const recheck = () => {
    // Our own save also trips the watcher: look again once the save has its new hash.
    if (live.current.saving) return void (live.current.recheckAfter = true);
    if (moved()) return; // the same path now names another project's file
    window.quill.readFile(rel, laneId).then(
      (f) => {
        const cur = live.current;
        if (moved()) return;
        setError('');
        if (!cur.file) return firstRead(f);
        if (f.hash && f.hash === cur.file.hash) {
          if (cur.conflict) setConflict(null); // back to the version you opened
          return;
        }
        // Rewritten past 1 MB, into binary or out of UTF-8 under your edits: keep the editor so you can copy them out.
        if (readOnly(f) && cur.dirty && api.current && !readOnly(cur.file)) {
          setConflict({ disk: null, unusable: true });
          return setNote('Now binary, over 1 MB or not UTF-8 on disk: your edits are still here, but saving is refused');
        }
        if (readOnly(f) || readOnly(cur.file) || !api.current) return setFile(f);
        if (cur.conflict?.disk?.hash === f.hash) return;
        if (!cur.dirty) {
          api.current.replace(f.text);
          live.current.clean = f.text;
          return setFile(f);
        }
        setConflict({ disk: f });
        setKeepMine(false);
      },
      (e) => {
        const msg = String(e.message ?? e);
        if (live.current.dirty && /ENOENT/.test(msg)) return setConflict({ disk: null });
        // Deleted (or renamed) while you were away with kept edits: bring them back on the Deleted-on-disk
        // bar, so Keep mine writes the file again.
        const kept = unsaved.get(key);
        if (!live.current.file && /ENOENT/.test(msg) && kept && sameRoot(kept.root, openRoot.current)) {
          unsaved.delete(key);
          const based: FileView = { path: rel, text: kept.clean, truncated: false, binary: false, encoding: 'utf8', size: kept.clean.length, hash: kept.hash, eol: kept.eol ?? 'lf', bom: !!kept.bom };
          live.current.file = based;
          live.current.clean = kept.clean;
          setFile(based);
          setStart({ initial: kept.text, clean: kept.clean });
          setView('file');
          return setConflict({ disk: null });
        }
        if (!api.current) setFile(null);
        setError(msg);
      },
    );
  };
  useEffect(recheck, [rel, refresh, laneId]);

  // ---- follow edits and walkthrough marks (applied once the editor is up)
  const waitingFlash = useRef<EditFlash | null>(null);
  const rangeRef = useRef(range);
  rangeRef.current = range;
  /** Your text differs from the disk version the editor started from. */
  const hasEdits = () => !!api.current && api.current.text() !== live.current.clean.replace(/\r\n/g, '\n');
  const showFlash = (fl: EditFlash) => {
    if (!api.current) return void (waitingFlash.current = fl);
    if (hasEdits()) return setNote(`Claude edited this file (${flashSummary(fl)}); your unsaved edits are kept`);
    api.current.flash(fl.hunks, fl.created);
  };
  const applyFlash = (fl: EditFlash) => {
    if (moved()) return;
    setView('file');
    window.quill.readFile(rel, laneId).then(
      (f) => {
        const cur = live.current;
        if (moved()) return;
        if (!cur.file) {
          waitingFlash.current = fl;
          return firstRead(f);
        }
        if (readOnly(cur.file) || readOnly(f)) return;
        if (!api.current) return void (waitingFlash.current = fl);
        // Never over your unsaved edits: the change is a notice, and the Changed-on-disk bar offers Reload.
        if (hasEdits()) {
          if (f.hash !== cur.file.hash && cur.conflict?.disk?.hash !== f.hash) {
            setConflict({ disk: f });
            setKeepMine(false);
          }
          return showFlash(fl);
        }
        if (f.hash !== cur.file.hash) {
          api.current.replace(f.text);
          live.current.clean = f.text;
          live.current.file = f;
          setFile(f);
        }
        showFlash(fl);
      },
      () => {},
    );
  };
  useEffect(() => {
    if (!flash) return;
    applyFlash(flash);
    onFlashed?.(); // one-shot: a later remount (reopen, line link, walkthrough closing) must not replay it
  }, [flash?.seq]);
  useEffect(() => {
    api.current?.mark(range ?? null);
  }, [range?.start, range?.end]);
  const editorReady = () => {
    if (rangeRef.current) api.current?.mark(rangeRef.current);
    api.current?.changes(changeRef.current);
    const fl = waitingFlash.current;
    waitingFlash.current = null;
    if (fl) showFlash(fl);
  };

  // Watch the open file for changes made outside the editor (Claude, a formatter, another app).
  const watching = !!laneId && !!file && !file.binary;
  useEffect(() => {
    if (!watching) return;
    let id = 0;
    let gone = false;
    const off = window.quill.onFileChanged((w) => w === id && recheck());
    window.quill.watchFile(laneId!, rel).then(
      (w) => (gone ? window.quill.unwatchFile(w) : (id = w)),
      () => {},
    );
    return () => {
      gone = true;
      off();
      if (id) window.quill.unwatchFile(id);
    };
  }, [rel, laneId, watching]);

  // Unmounted with edits (another file, session or tab): keep them for next time (still marked unsaved).
  useEffect(
    () => () => {
      const { file: f, dirty: d, clean, discard } = live.current;
      if (d && !discard && f && api.current) unsaved.set(key, { text: api.current.text(), hash: f.hash, clean, eol: f.eol, bom: f.bom, root: openRoot.current });
      else if (laneId) {
        if (discard) unsaved.delete(key);
        // Kept edits never loaded (unmounted before the read, a binary / large / foreign file): still unsaved.
        if (!unsaved.has(key)) markDirty(laneId, rel, false);
      }
    },
    [key],
  );
  // Kept edits stay marked until the editor has loaded them and reports its own state.
  useEffect(() => {
    if (laneId && (dirty || !unsaved.has(key))) markDirty(laneId, rel, dirty);
  }, [dirty, key]);

  const save = async (force = keepMine): Promise<boolean> => {
    const f = live.current.file;
    if (!api.current || !f || !laneId || live.current.saving) return false;
    if (live.current.conflict) {
      setNote('Changed on disk: choose Reload or Keep mine first');
      return false;
    }
    const text = api.current.text();
    setSaving(true);
    live.current.saving = true;
    try {
      const r = await window.quill.writeFile(laneId, rel, text, f.hash, force, { eol: f.eol, bom: f.bom, root: openRoot.current });
      if (r.ok) {
        const next = { ...f, text, hash: r.hash, size: r.size };
        live.current.file = next;
        live.current.clean = text;
        setFile(next);
        api.current?.markClean(text);
        setKeepMine(false);
        setNote('');
        setSavedN((n) => n + 1);
        onSaved?.();
        return true;
      }
      if (r.reason === 'changed') setConflict({ disk: r.disk ?? null });
      else if (r.reason === 'gone') setConflict({ disk: null });
      else
        setNote(
          r.reason === 'binary' ? 'Not saved: the file on disk is binary now'
          : r.reason === 'encoding' ? 'Not saved: the file on disk is not UTF-8 text'
          : r.reason === 'moved' ? "Not saved: the session's project folder changed since this file opened"
          : 'Not saved: the file on disk is over 1 MB now',
        );
      return false;
    } catch (e) {
      setNote(`Not saved: ${friendlyError(String((e as Error).message ?? e))}`);
      return false;
    } finally {
      setSaving(false);
      live.current.saving = false;
      if (live.current.recheckAfter) {
        live.current.recheckAfter = false;
        recheck();
      }
    }
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    openEditors.set(key, {
      save: () => saveRef.current(),
      discard: () => {
        live.current.discard = true; // so unmounting doesn't keep the edits
        api.current?.replace(live.current.clean);
      },
    });
    return () => void openEditors.delete(key);
  }, [key]);
  const reload = () => {
    const d = conflict?.disk;
    if (d && api.current) {
      api.current.replace(d.text);
      live.current.clean = d.text;
      live.current.file = d;
      setFile(d);
    }
    setConflict(null);
    setCompare(null);
    setKeepMine(false);
    setNote('');
  };
  const keep = () => {
    setConflict(null);
    setCompare(null);
    setKeepMine(true);
    setNote('');
  };
  const tryClose = () => {
    if (!onClose) return;
    if (!dirty) return onClose();
    setAsk(() => onClose);
  };
  const closeWithout = (go: () => void) => {
    live.current.discard = true; // so unmounting doesn't keep the edits
    unsaved.delete(key);
    setAsk(null);
    go();
  };

  const lines = file && !file.binary ? textLines(file.text) : [];
  const width = String(lines.length).length;

  // ---- the change gutter: this turn's lines, and the rest of what changed since the last commit
  const turnKey = JSON.stringify(turnEdits ?? null);
  const changeLines = React.useMemo((): ChangeLines | null => {
    const t = turnEdits?.length ? turnLines(turnEdits) : { lines: [], all: false };
    const count = file && !file.binary ? textLines(file.text).length : 0;
    const now = t.all ? Array.from({ length: Math.min(count, 5000) }, (_, i) => i + 1) : t.lines;
    let earlier: number[] = [];
    if (diff?.kind === 'diff') earlier = parseHunks(diff.text).flatMap((h) => h.rows.filter((r) => r.kind === 'add').map((r) => r.n!));
    else if (diff?.kind === 'new') earlier = Array.from({ length: Math.min(count, 5000) }, (_, i) => i + 1);
    return now.length || earlier.length ? { now, earlier } : null;
  }, [turnKey, diff, file?.hash]);
  const changeRef = useRef(changeLines);
  changeRef.current = changeLines;
  useEffect(() => {
    api.current?.changes(changeLines);
  }, [changeLines, start]);

  // ---- Changes: per-hunk Revert / its undo (main checks the file is still the version the diff was read on)
  const revertHunk = async (req: { at: number; expect: string[]; put: string[]; hash: string; note: string; undoOf?: string }): Promise<string | { hash: string }> => {
    if (!laneId) return 'No session';
    if (live.current.dirty) return 'Save or discard your unsaved edits to this file first';
    try {
      const r = await window.quill.revertHunk(laneId, rel, { ...req, root: openRoot.current });
      setSavedN((n) => n + 1); // re-read the diff either way (a refusal usually means it is stale)
      if (r.ok) {
        onSaved?.();
        return { hash: r.hash }; // the record keeps it, so Undo can check nothing changed since
      }
      return r.reason === 'changed' || r.reason === 'mismatch' ? 'The file changed since this diff was read; it has been refreshed, try again'
        : r.reason === 'demo' ? 'Not reverted: demo runs never write files'
        : r.reason === 'follow' ? 'Not reverted: this session follows a terminal conversation (read-only)'
        : r.reason === 'moved' ? "Not reverted: the session's project folder changed since this file opened"
        : r.reason === 'gone' ? 'Not reverted: the file was deleted'
        : 'Not reverted: the file on disk is binary, over 1 MB or not UTF-8';
    } catch (e) {
      return `Not reverted: ${friendlyError(String((e as Error).message ?? e))}`;
    }
  };
  const lang = langForPath(rel);
  const gone = diff?.kind === 'deleted' || /ENOENT/.test(error);

  // Read-only previews (files over 1 MB) are never coloured: the first 1 MB is past the ~400 KB limit.
  const [tokens, setTokens] = useState<ThemedToken[][] | null>(null);
  useEffect(() => {
    setTokens(null);
    if (!file || file.binary || !readOnly(file) || file.text.length > 400_000) return;
    let alive = true;
    tokenize(file.text.replace(/\r\n/g, '\n'), lang).then((t) => alive && setTokens(t), () => {});
    return () => {
      alive = false;
    };
  }, [file, lang]);
  // A link with a line into a read-only preview: bring it into view once the file is shown.
  useEffect(() => {
    if (!line || view !== 'file' || !lines.length || editable) return;
    body.current?.querySelector<HTMLElement>(`[data-ln="${line}"]`)?.scrollIntoView({ block: 'center' });
  }, [line, view, lines.length > 0]);

  // The Diff view's rows and counts: a new file is all added lines.
  const parsed = diff && (diff.kind === 'diff' || diff.kind === 'deleted') ? parseDiff(diff.text) : null;
  const newRows: Row[] | null = diff?.kind === 'new' ? lines.map((l, i) => ({ cls: 'add', text: l, n: i + 1 })) : null;
  const diffOff = diff?.kind === 'none' ? 'No changes since the last commit' : diff?.kind === 'nogit' ? `${diff.text}, so there is nothing to compare with` : '';
  const truncEnd = file?.truncated && <div className="faint trunc">Showing the first 1 MB of {humanSize(file.size)}</div>;

  let meta: React.ReactNode = null;
  if (view === 'changes') {
    if (parsed?.binary || (diff?.kind === 'new' && file?.binary)) meta = 'Binary';
    else if (parsed) meta = (<><span className="ok">+{parsed.add}</span> <span className="err">{'−'}{parsed.del}</span></>);
    else if (diff?.kind === 'new' && file) meta = <span className="ok">+{lines.length} new</span>;
  } else if (file) {
    meta = file.binary ? `Binary · ${humanSize(file.size)}` : !lines.length && !editable ? 'Empty file' : `${lang ?? 'text'} · ${lines.length} ${lines.length === 1 ? 'line' : 'lines'} · ${humanSize(file.size)}`;
  }
  const showEditor = view === 'file' && editable && !!start;
  const notes = [
    claudeWants && 'Claude wants to edit this file',
    follow && editable && 'The terminal session may also be editing files',
    keepMine && 'Saving will overwrite the newer version on disk',
    !sameRoot(openRoot.current, root) && `The session's project is now ${root}; this file is from ${openRoot.current} and won't reload or save`,
    note,
  ].filter(Boolean) as string[];

  return (
    <div
      className="preview"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        if (ask) {
          e.preventDefault();
          e.stopPropagation();
          return setAsk(null);
        }
        if (compare !== null) {
          e.preventDefault();
          e.stopPropagation();
          return setCompare(null);
        }
        if (!onClose) return;
        e.preventDefault();
        e.stopPropagation();
        tryClose();
      }}
    >
      <div className="preview-head" data-mode={view === 'changes' ? 'diff' : editable ? 'edit' : 'file'} data-dirty={dirty || undefined} data-follow={followEdits || undefined}>
        <span className="path" title={rel}>
            {rel.includes('/') && <span className="st-path-dir">{rel.slice(0, rel.lastIndexOf('/') + 1)}</span>}
            {rel.slice(rel.lastIndexOf('/') + 1)}
          </span>
        {dirty && <span className="ed-dirty" title="Unsaved changes">{'●'}</span>}
        {meta && <span className="meta">{meta}</span>}
        <span className="seg">
          <button className={view === 'file' ? 'on' : ''} onClick={() => setView('file')}>File</button>
          <button
            className={`${view === 'changes' ? 'on' : ''}${diffOff ? ' off' : ''}`}
            aria-disabled={!!diffOff}
            title={diffOff || undefined}
            onClick={() => !diffOff && setView('changes')}
          >
            Diff
          </button>
        </span>
        {editable && (
          <button className="chip" aria-disabled={!dirty || saving} onClick={() => dirty && void save()} title="Save (Ctrl+S)">
            Save
          </button>
        )}
        {!gone && <button className="chip" onClick={onMention} title="Add @path to the prompt">@ mention</button>}
        {onFollowEdits && (
          <button
            className={`chip fe-toggle${followEdits ? ' fe-on' : ''}`}
            aria-pressed={!!followEdits}
            onClick={onFollowEdits}
            title={followEdits ? 'On: each file Claude edits opens here with the change landing. Click to stay on this file (Ctrl+Shift+F)' : 'Off: the column stays on the file you chose. Click to follow Claude\'s edits (Ctrl+Shift+F)'}
          >
            <span className="fe-dot" aria-hidden="true" />
            {followEdits ? 'Following edits' : 'Follow edits'}
          </button>
        )}
        {onClose && <button className="icon-btn fpcol-close" onClick={tryClose} aria-label="Close preview" title="Close preview (Esc)">{Icon.close(10)}</button>}
      </div>
      {followEdits && onFollowEdits && (followTrail?.length ?? 0) > 1 && (
        <div className="fe-trail" title={followTrail!.join('\n')}>
          Followed:{' '}
          {followTrail!.slice(-3).map((f, i, a) => (
            <React.Fragment key={i}>
              <span className={i === a.length - 1 ? 'fe-trail-now' : undefined}>{f.split('/').pop()}</span>
              {i < a.length - 1 && ' → '}
            </React.Fragment>
          ))}
        </div>
      )}
      {notes.length > 0 && <div className="ed-notes" title={notes.join('\n')}>{notes.join(' · ')}</div>}
      {ask && (
        <div className="ed-bar" role="alertdialog" aria-label="Save changes?">
          <span className="ed-bar-text">Save changes to {rel.split('/').pop()}?</span>
          <button className="btn" onClick={() => void save().then((ok) => ok && (setAsk(null), ask()))}>Save</button>
          <button className="btn" onClick={() => closeWithout(ask)}>{"Don't save"}</button>
          <button className="btn" onClick={() => setAsk(null)}>Cancel</button>
        </div>
      )}
      {conflict && view === 'file' && (
        <div className="ed-bar ed-bar-warn" role="alert">
          <span className="ed-bar-text">{conflict.disk ? 'Changed on disk' : conflict.unusable ? "Can't be edited on disk any more" : 'Deleted on disk'}</span>
          {conflict.disk && <button className="btn" onClick={reload} title="Load the disk version and drop your edits">Reload (discard mine)</button>}
          {!conflict.unusable && <button className="btn" onClick={keep} title={conflict.disk ? 'Keep your edits; Save overwrites the disk version' : 'Keep your edits; Save writes the file again'}>Keep mine</button>}
          {conflict.disk && (
            <button className="btn" onClick={() => setCompare(compare === null ? api.current?.text() ?? '' : null)}>
              {compare === null ? 'Compare' : 'Back to editing'}
            </button>
          )}
        </div>
      )}
      <div className={`preview-body${showEditor ? ' ed-body' : ''}`} ref={body}>
        {view === 'changes' &&
          (!diff ? (
            <div className="faint">checking changes...</div>
          ) : parsed?.binary || (newRows && file?.binary) ? (
            <div className="faint">Binary file changed</div>
          ) : parsed && review && diff?.kind === 'diff' ? (
            <ChangesReview
              rel={rel}
              laneId={laneId}
              hunks={parseHunks(diff.text)}
              hash={diff.hash}
              canRevert={!!laneId && !follow && !dirty && !moved() && !!file && !readOnly(file)}
              why={follow ? 'This session follows a terminal conversation (read-only)' : dirty ? 'Save or discard your unsaved edits first' : 'This file cannot be written from here'}
              onRevert={revertHunk}
              total={lines.length}
            />
          ) : parsed ? (
            <DiffRows rows={parsed.rows} />
          ) : newRows ? (
            newRows.length ? <><DiffRows rows={newRows} />{truncEnd}</> : <div className="faint">Empty file</div>
          ) : null)}
        {view === 'file' && error && !editable && <div className={gone ? 'faint' : 'err'}>{gone ? 'This file was deleted.' : friendlyError(error)}</div>}
        {view === 'file' && file?.binary && <div className="faint">Binary file, no preview</div>}
        {editable && start && (
          // Kept mounted under Diff / Compare so the cursor, undo and edits survive switching views.
          <div className="ed-wrap" hidden={!showEditor || compare !== null}>
            <CodeEditor path={rel} initial={start.initial} clean={start.clean} line={line} onDirty={setDirty} onSave={() => void save()} onReady={editorReady} onCursor={pos.set} apiRef={api} />
            <EdPos pos={pos} />
          </div>
        )}
        {showEditor && compare === null && changeLines && (
          <div className="fe-legend" aria-label="Change marks">
            {changeLines.now.length > 0 && <span><i className="fe-key fe-gm-now" /> changed this turn</span>}
            {changeLines.earlier.some((n) => !changeLines.now.includes(n)) && <span title="Changed since the last commit, before this turn"><i className="fe-key fe-gm-before" /> changed earlier</span>}
          </div>
        )}
        {showEditor && compare !== null && conflict?.disk && (
          <div className="ed-wrap">
            <div className="ed-compare-key">Red: on disk · Green: yours</div>
            <CompareView path={rel} disk={conflict.disk.text} mine={compare} />
          </div>
        )}
        {view === 'file' && file && readOnly(file) && !file.binary && (
          <>
            <div className="faint">{file.truncated ? 'Read-only: files over 1 MB open as a preview' : 'Read-only: not UTF-8 text, so saving from here would change every non-ASCII character'}</div>
            <pre className="code">
              {lines.map((l, i) => (
                <div key={i} className={`code-line${line === i + 1 ? ' hl' : ''}`} data-ln={i + 1}>
                  <span className="ln">{String(i + 1).padStart(width)}</span>
                  <span className="code-tx">
                    {tokens?.[i]
                      ? tokens[i].map((t, j) => <span key={j} style={tokenStyle(t)}>{t.content}</span>)
                      : l || ' '}
                  </span>
                </div>
              ))}
            </pre>
            {truncEnd}
          </>
        )}
      </div>
    </div>
  );
}
