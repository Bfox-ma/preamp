// A session's record (docs/systems/sessions-and-panes.md, design G1 2026-12-09): the Changes tab's timeline of what the
// session built (its commits, read from its own git commit calls), what you decided (with your words and what was turned
// down), and where the direction changed, grouped under milestones. Decisions, changes of direction and milestone names
// come from the same Haiku pass that reads each finished turn (outcomes.ts); "Read this conversation" runs it over a
// session that started before the record existed. Kept per conversation id in %APPDATA%/quill/record.json.
import { readFileSync, writeFileSync } from 'node:fs';

export type RecordItem = {
  at: number;
  kind: 'commit' | 'decision' | 'turn';
  /** commit: its subject; decision: what was decided; turn: the new direction. */
  text: string;
  /** decision: options turned down; turn: what was dropped. */
  dropped?: string[];
  /** Your own words. */
  said?: string;
  hash?: string;
  files?: number;
  milestone: string;
};
/** milestones: in the order they started, with when. read: the whole conversation has been read once. */
export type SessionRecord = { items: RecordItem[]; milestones: { name: string; at: number }[]; read?: boolean };

let file = '';
let all: Record<string, SessionRecord> = {};
let writable = true;

export function loadRecords(path: string, canWrite: boolean) {
  file = path;
  writable = canWrite;
  try {
    all = JSON.parse(readFileSync(path, 'utf8')) as Record<string, SessionRecord>;
  } catch {
    all = {};
  }
}

function save() {
  const ids = Object.keys(all);
  if (ids.length > 1500) {
    const last = (id: string) => all[id].items.at(-1)?.at ?? 0;
    for (const id of ids.sort((a, b) => last(a) - last(b)).slice(0, ids.length - 1500)) delete all[id];
  }
  if (!writable || !file) return;
  try {
    writeFileSync(file, JSON.stringify(all));
  } catch {
    /* next write tries again */
  }
}

export const recordOf = (id: string): SessionRecord => all[id] ?? { items: [], milestones: [] };

/** Milestone names in the order they started. */
export const milestonesOf = (id: string): string[] => recordOf(id).milestones.map((m) => m.name);

/** Add items (commits already there by hash are skipped), kept in time order; milestone: the work the latest turn
 *  belongs to, started now when it is new. read marks a whole-conversation read. */
export function addRecord(id: string, items: RecordItem[], read?: boolean, milestone?: string, at = Date.now()) {
  const r = all[id] ?? { items: [], milestones: [] };
  r.milestones ??= [];
  const mark = (name: string, when: number) => {
    if (name && !r.milestones.some((m) => m.name === name)) r.milestones.push({ name, at: when });
  };
  for (const i of [...items].sort((a, b) => a.at - b.at)) mark(i.milestone, i.at);
  if (milestone) mark(milestone, at);
  r.milestones.sort((a, b) => a.at - b.at);
  const have = new Set(r.items.filter((i) => i.hash).map((i) => i.hash));
  for (const i of items) if (!i.hash || !have.has(i.hash)) r.items.push(i);
  r.items.sort((a, b) => a.at - b.at);
  if (r.items.length > 600) r.items = r.items.slice(-600);
  if (read) r.read = true;
  all[id] = r;
  save();
}

/** A shell call that ran git commit: its hash, subject and file count, from git's own '[branch abc1234] subject' line. */
export function commitOf(arg: string, out: string): { hash: string; text: string; files?: number } | undefined {
  if (!/\bgit\b[^\n]*\bcommit\b/.test(arg)) return undefined;
  const m = /\[[^\]\s]+ (?:\(root-commit\) )?([0-9a-f]{7,12})\] ([^\n]+)/.exec(out);
  if (!m) return undefined;
  const f = /(\d+) files? changed/.exec(out);
  return { hash: m[1], text: m[2].trim(), files: f ? Number(f[1]) : undefined };
}

export type TurnText = { ask: string; before: string; reply: string };

/** What the Haiku pass adds for the record, after the outcome fields (outcomePrompt). */
export function recordAsk(milestones: string[]): string {
  return `- milestone: the piece of work these turns belong to, 2 to 4 plain words ("Expanded rail", "Account switching").
  Earlier milestones in this session, oldest first: ${milestones.length ? milestones.map((m) => `"${m}"`).join(', ') : 'none yet'}.
  Reuse the last one, exactly, while the same piece of work goes on; a new name only when the work clearly moved on.
- decisions: choices the USER made in their message: picked an option the previous reply offered ("g1", "do 5", "yeah
  that one"), settled how something should be, approved a plan. {"decided": short plain statement of what was chosen,
  under 14 words, "turned_down": the other options that were on the table (short, at most 3), "said": the user's own
  words, at most 15}. Not requests for new work ("add X", "fix Y"). Usually empty or one.
- turn: when the USER changed direction: dropped an approach, reversed earlier work, reframed what the thing is for.
  {"changed": the new direction, under 14 words, "dropped": what was given up (at most 3), "said": the user's words,
  at most 15}, else null. Rare.`;
}

type Raw = { milestone?: unknown; decisions?: unknown; turn?: unknown };
const strs = (x: unknown, n: number) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string' && !!s.trim()).map((s) => s.trim()).slice(0, n) : []);
const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');

/** The record's part of the answer: the milestone and the decision / turn items, stamped at the user's message. */
export function parseRecord(j: Raw, at: number, fallback: string): { milestone: string; items: RecordItem[] } {
  const milestone = str(j.milestone).slice(0, 40) || fallback || 'This session';
  const items: RecordItem[] = [];
  if (Array.isArray(j.decisions))
    for (const d of j.decisions.slice(0, 3) as Record<string, unknown>[]) {
      const text = str(d?.decided);
      if (text) items.push({ at, kind: 'decision', text, dropped: strs(d.turned_down, 3), said: str(d.said) || undefined, milestone });
    }
  const t = j.turn as Record<string, unknown> | null | undefined;
  if (t && str(t.changed)) items.push({ at: at + 1, kind: 'turn', text: str(t.changed), dropped: strs(t.dropped, 3), said: str(t.said) || undefined, milestone });
  return { milestone, items };
}

/** Reading a whole conversation: one prompt per stretch of turns, answering per turn. */
export function backfillPrompt(turns: TurnText[], milestones: string[]): string {
  return `These are turns of a coding session, in order. For EACH turn answer one object, in a JSON array of ${turns.length}: {"milestone": ..., "decisions": [...], "turn": ...}. JSON only.
${recordAsk(milestones)}
(Within the array, a later turn may reuse a milestone an earlier turn in it named.)

${turns
  .map(
    (t, i) => `=== Turn ${i + 1}
The reply before (its end): ${t.before.slice(-900) || '(none)'}
The user said: ${t.ask.slice(0, 700)}
The reply (start): ${t.reply.slice(0, 500)}`,
  )
  .join('\n\n')}`;
}
