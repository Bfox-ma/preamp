/** Conflicts between sessions (files two sessions edited), a pending edit's hunks, and the away recap. */
import type { Conflict, Recap } from './wire';
import type { Hunk } from '../core/session';
import { conflictMemo, type Lane, laneName, lanes } from './index';
import { pendingEditHunks } from '../core/tools';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// ---------------------------------------------------------------- conflicts between lanes

/** resolve() + lowercase, remembered: the overlap checks below run for every lane on every push. */
const normed = new Map<string, string>();
export const normPath = (p: string) => {
  let n = normed.get(p);
  if (n === undefined) {
    if (normed.size > 20_000) normed.clear();
    normed.set(p, (n = resolve(p).toLowerCase()));
  }
  return n;
};
/** A lane's edited files, normalised; rebuilt only when its touched list is replaced or grows (it only appends). */
const touchedSets = new WeakMap<string[], { n: number; set: Set<string> }>();
function touchedSet(l: Lane): Set<string> {
  const t = l.session.state.touched;
  let c = touchedSets.get(t);
  if (!c || c.n !== t.length) touchedSets.set(t, (c = { n: t.length, set: new Set(t.map(normPath)) }));
  return c.set;
}
/** Files this lane edited that another open lane has edited too. */
export function conflictsOf(l: Lane): Conflict[] {
  const memo = conflictMemo?.get(l.id);
  if (memo) return memo;
  const mine = touchedSet(l);
  const out: Conflict[] = [];
  if (mine.size)
    for (const o of lanes) {
      if (o === l || !o.session.state.touched.length) continue;
      for (const f of o.session.state.touched) if (mine.has(normPath(f))) out.push({ file: f, lane: laneName(o), id: o.id });
    }
  conflictMemo?.set(l.id, out);
  return out;
}
/** For a pending edit: which other lane already edited that file. */
/** For a Write card: does it replace a file (and how long is it)? Read once per request. */
const writeTargets = new WeakMap<object, number | null>();
export function existingLines(p: { tool: string; input: Record<string, unknown> }): number | null | undefined {
  if (p.tool !== 'Write' || typeof p.input.file_path !== 'string') return undefined;
  if (!writeTargets.has(p)) {
    let n: number | null = null;
    try {
      const text = readFileSync(p.input.file_path, 'utf8');
      n = text ? text.replace(/\r?\n$/, '').split('\n').length : 0;
    } catch {
      n = null;
    }
    writeTargets.set(p, n);
  }
  return writeTargets.get(p);
}

export const editHunkCache = new WeakMap<object, Hunk[] | undefined>();
/** An Edit / MultiEdit request as hunks against the file now (3 lines of context, real line numbers). Read once per request. */
export function editHunks(p: { tool: string; input: Record<string, unknown> }): Hunk[] | undefined {
  if ((p.tool !== 'Edit' && p.tool !== 'MultiEdit') || typeof p.input.file_path !== 'string') return undefined;
  if (!editHunkCache.has(p)) {
    let h: Hunk[] | undefined;
    try {
      const str = (v: unknown) => (typeof v === 'string' ? v : '');
      const raw = p.tool === 'Edit' ? [p.input] : Array.isArray(p.input.edits) ? (p.input.edits as Record<string, unknown>[]) : [];
      const edits = raw.map((x) => ({ old: str(x.old_string), new: str(x.new_string), all: x.replace_all === true }));
      h = edits.length ? pendingEditHunks(readFileSync(p.input.file_path, 'utf8'), edits) : undefined;
    } catch {
      h = undefined;
    }
    editHunkCache.set(p, h);
  }
  return editHunkCache.get(p);
}

export function pendingConflict(l: Lane): string | undefined {
  const p = l.session.state.pending;
  const target = p && (p.input.file_path ?? p.input.notebook_path);
  if (typeof target !== 'string') return undefined;
  const t = normPath(target);
  const o = lanes.find((x) => x !== l && touchedSet(x).has(t));
  return o ? laneName(o) : undefined;
}

// ---------------------------------------------------------------- away recap

/** A plain summary of entries since you last looked: no model call, instant and free. */
export function recapOf(l: Lane): Recap | undefined {
  const entries = l.session.state.entries;
  const from = l.seen ?? entries.length;
  if (from >= entries.length) return undefined;
  const fresh = entries.slice(from);
  const turns = fresh.filter((e) => e.kind === 'turn').length;
  const calls = fresh.flatMap((e) => (e.kind === 'tools' ? e.calls : []));
  const edited = [...new Set(calls.filter((c) => ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(c.name)).map((c) => c.summary))];
  const shell = calls.filter((c) => c.name === 'Bash' || c.name === 'PowerShell').length;
  const errors = fresh.filter((e) => e.kind === 'error').length;
  const s = l.session.state;
  // A waiting card already shows right under the recap, so it doesn't repeat what it asks.
  const now = s.pending ? '' : s.busy ? 'still working' : errors ? 'stopped with an error' : 'finished';
  const bits = [
    turns ? `${turns} ${turns === 1 ? 'turn' : 'turns'}` : '',
    edited.length ? `edited ${edited.slice(0, 4).join(', ')}${edited.length > 4 ? ` +${edited.length - 4}` : ''}` : '',
    shell ? `${shell} ${shell === 1 ? 'command' : 'commands'}` : '',
    now,
  ].filter(Boolean);
  const first = fresh.find((e) => e.id !== undefined);
  return first?.id !== undefined ? { fromId: first.id, text: bits.join(' · ') } : undefined;
}
/** You stopped looking at a lane: remember how far you'd read. */
export function markSeen(l: Lane | undefined) {
  if (!l) return;
  l.seen = l.session.state.entries.length;
  l.recap = undefined;
}
