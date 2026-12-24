// The turns of a conversation (docs/systems/chat-transcript.md, The pinned prompt): each of your prompts with what
// happened under it, for the pinned prompt bar, its hover card and the turn index; and quoting a passage into the prompt.
// No DOM, no Electron: used by the renderer and by tests/turns.test.ts.
import { agentLine, parseAgentMessage } from './orchestration.js';
import type { Entry, ToolCall } from './state.js';

export type UserTurn = {
  /** The prompt's entry id, as its row's data-eid. */
  eid: string;
  /** 1-based. */
  n: number;
  /** One line. */
  text: string;
  /** Another session sent it: 'From Opus', 'Watch Opus', 'Brief'. */
  from?: string;
  at?: Date;
  /** Files changed under it (each once). */
  files: number;
  /** An error ended it or was printed in it. */
  error: boolean;
};

export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

const EDITS = /^(Edit|MultiEdit|Write|NotebookEdit)$/;

/** Every prompt in order. Holes (entries still on their way to the window) are skipped. */
export function userTurnsOf(entries: readonly (Entry | undefined)[]): UserTurn[] {
  const out: UserTurn[] = [];
  let files = new Set<string>();
  for (const e of entries) {
    if (!e) continue;
    if (e.kind === 'user') {
      files = new Set();
      const agent = parseAgentMessage(e.text);
      const line = agent && agentLine(agent);
      out.push({ eid: String(e.id), n: out.length + 1, text: oneLine(line?.text ?? e.text), ...(line && { from: line.tag }), at: e.at, files: 0, error: false });
      continue;
    }
    const t = out[out.length - 1];
    if (!t) continue;
    if (e.kind === 'error') t.error = true;
    else if (e.kind === 'tools') {
      for (const c of e.calls) if (EDITS.test(c.name) && c.status === 'ok') files.add(c.arg ?? c.summary);
      t.files = files.size;
    }
  }
  return out;
}

export type TurnInfo = {
  /** Tool calls (the to-do list's own aside). */
  calls: number;
  /** The running call, else the last one. */
  step?: ToolCall;
  /** How long it took, once it ended ('1m 32s'). */
  took?: string;
};
/** What happened under one prompt (its entry id), up to the next one; no id: under the last prompt. */
export function turnInfo(entries: readonly (Entry | undefined)[], eid?: string): TurnInfo {
  let from = entries.length;
  let to = entries.length;
  const at = eid ? entries.findIndex((e) => e?.kind === 'user' && String(e.id) === eid) : -1;
  if (at >= 0) {
    from = to = at + 1;
    while (to < entries.length && entries[to]?.kind !== 'user') to++;
  } else while (from > 0 && entries[from - 1]?.kind !== 'user') from--;
  const calls: ToolCall[] = [];
  let took: string | undefined;
  for (let i = from; i < to; i++) {
    const e = entries[i];
    if (e?.kind === 'tools') calls.push(...e.calls.filter((c) => c.name !== 'TodoWrite'));
    else if (e?.kind === 'turn') took = e.text;
  }
  return { calls: calls.length, step: [...calls].reverse().find((c) => c.status === 'running') ?? calls[calls.length - 1], took };
}

/** Your prompt the view stands under: `tops` where each prompt row begins, in order, `viewTop` where the transcript does
 *  (both in the same space). Following the bottom it is always the latest; scrolled up, the last one at or above the top
 *  (a jump leaves a row PIN_GAP below it); above the first, the first. -1 only when there are none. */
export const PIN_GAP = 8;
export function activeTurnIndex(tops: readonly number[], viewTop: number, pinned: boolean): number {
  return activeTurnAt(tops.length, (i) => tops[i], viewTop, pinned);
}
/** The same, asking for a row's place only when it needs it (each is a layout read): about log2(n) of them. */
export function activeTurnAt(n: number, topAt: (i: number) => number, viewTop: number, pinned: boolean): number {
  if (pinned || n < 2) return n - 1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (topAt(mid) <= viewTop + PIN_GAP) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const PREVIEW_CAP = 140;
/** One line of thinking for a row: marks and blanks dropped, cut at a word. */
export function thoughtLine(text: string): string {
  const t = oneLine(text.replace(/\*\*|^#+\s+/gm, ''));
  if (t.length <= PREVIEW_CAP) return t;
  const cut = t.slice(0, PREVIEW_CAP);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), PREVIEW_CAP - 30)).trimEnd()}\u2026`;
}
/** What it is thinking now, from the text so far: the last finished sentence or line (one still being written would
 *  grow and jump), or the unfinished one while it is the only one. */
export function thoughtPreview(text: string): string {
  const parts = text.slice(-1200).split(/(?<=[.!?:])\s+|\n+/).filter((p) => p.trim());
  const open = parts.length > 1 && !/[.!?:]\s*$|\n\s*$/.test(text);
  return thoughtLine(parts[parts.length - (open ? 2 : 1)] ?? '');
}

/** A passage as a markdown quote: blank edges trimmed, every line marked. Empty for nothing but blanks. */
export function formatQuote(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd());
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.map((l) => (l ? `> ${l}` : '>')).join('\n');
}
/** The prompt with the passage quoted at its end and a blank line to answer on. */
export function withQuote(draft: string, text: string): string {
  const q = formatQuote(text);
  if (!q) return draft;
  return `${draft.trim() ? `${draft.trimEnd()}\n\n` : ''}${q}\n\n`;
}

/** Tool calls that hold a search, so what is folded can open for it: `rows`, calls whose output has it; `groups`, those
 *  and the ones whose head line has it (the group they are folded into opens). */
export function findInCalls(entries: readonly (Entry | undefined)[], query: string): { groups: string[]; rows: string[] } {
  const q = query.toLowerCase();
  const groups: string[] = [];
  const rows: string[] = [];
  // One letter is in everything.
  if (q.trim().length < 2) return { groups, rows };
  for (const e of entries) {
    if (e?.kind !== 'tools') continue;
    for (const c of e.calls) {
      const out = [c.result?.summary ?? '', ...(c.result?.body ?? [])].some((l) => l.toLowerCase().includes(q));
      if (out) rows.push(c.id);
      if (out || `${c.label ?? c.name} ${c.arg ?? c.summary}`.toLowerCase().includes(q)) groups.push(c.id);
    }
  }
  return { groups, rows };
}
