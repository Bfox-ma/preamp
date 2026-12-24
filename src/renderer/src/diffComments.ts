// Comments on the hunks of a session's diff (the Changes tab, docs/systems/files-and-editor.md): kept per session until
// they are sent or cleared, for this window only. No React and no DOM, so the unit tests load it.

export type DiffComment = {
  id: number;
  /** The file, as the Changes tab names it (relative to the session's folder). */
  rel: string;
  /** Its lines in the file as it was when commented (both ends included). */
  start: number;
  end: number;
  /** The hunk it was made on (its two sides), so it stays under that hunk while the hunk is unchanged. */
  sig: string;
  text: string;
  /** The hunk's changed lines, as a diff. */
  snippet: string;
};
type Row = { kind: 'ctx' | 'add' | 'del'; text: string };

const MAX_LINES = 14;
const MAX_WIDTH = 200;

/** A hunk's changed lines as a short diff: runs of unchanged lines dropped, long hunks and lines cut. */
export function hunkSnippet(rows: Row[], max = MAX_LINES): string {
  const changed = rows.filter((r) => r.kind !== 'ctx');
  const out = changed.slice(0, max).map((r) => `${r.kind === 'add' ? '+' : '-'}${r.text.length > MAX_WIDTH ? `${r.text.slice(0, MAX_WIDTH)}…` : r.text}`);
  if (changed.length > max) out.push(`… ${changed.length - max} more changed lines`);
  return out.join('\n');
}

export const whereOf = (c: Pick<DiffComment, 'rel' | 'start' | 'end'>) => `${c.rel}:${c.start}${c.end > c.start ? `-${c.end}` : ''}`;

/** A code fence longer than any run of backticks inside it. */
function fence(text: string) {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  return '`'.repeat(Math.max(3, longest + 1));
}

/** All comments as one message: by file, then by line, each with where it is, its words and the lines it is about. */
export function formatComments(list: DiffComment[]): string {
  if (!list.length) return '';
  const files = [...new Set(list.map((c) => c.rel))];
  const sorted = files.flatMap((f) => list.filter((c) => c.rel === f).sort((a, b) => a.start - b.start || a.id - b.id));
  const parts = sorted.map((c, i) => {
    const f = fence(c.snippet);
    return `${i + 1}. ${whereOf(c)}\n${c.text.trim()}${c.snippet ? `\n${f}diff\n${c.snippet}\n${f}` : ''}`;
  });
  return `Review comments on your uncommitted changes (${list.length}). Line numbers are the file's when I wrote them.\n\n${parts.join('\n\n')}`;
}

// ---- the draft lists, one per session

const NONE: DiffComment[] = [];
const drafts = new Map<string, DiffComment[]>();
const subs = new Set<() => void>();
let seq = 1;
const set = (laneId: string, list: DiffComment[]) => {
  if (list.length) drafts.set(laneId, list);
  else drafts.delete(laneId);
  for (const f of subs) f();
};
export const subscribeComments = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
/** A session's comments; the same array until they change. */
export const commentsOf = (laneId?: string) => (laneId ? drafts.get(laneId) ?? NONE : NONE);
export function addComment(laneId: string, c: Omit<DiffComment, 'id'>) {
  if (c.text.trim()) set(laneId, [...commentsOf(laneId), { ...c, text: c.text.trim(), id: seq++ }]);
}
export const dropComment = (laneId: string, id: number) => set(laneId, commentsOf(laneId).filter((c) => c.id !== id));
export const clearComments = (laneId: string) => set(laneId, []);
