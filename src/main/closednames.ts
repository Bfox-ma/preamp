// The names and close times of the conversations whose sessions you closed (core/closed.ts), in closed-names.json. A
// rename in the app and a generated name live only in lanes.json: without this a closed session would be listed, and
// reopened, under its transcript's first prompt. Only ever in the running profile's own userData.
import { app } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ClosedRecords, capClosed, mergeClosed, pruneClosed, readClosed } from '../core/closed';
import { splitSwatch } from '../core/title';
import type { SessionSummary } from './conversations';
import { DEMO, SNAPSHOT } from './index';
import { laterWriter } from './laterwriter';

const file = () => join(app.getPath('userData'), 'closed-names.json');
const onDisk = (): ClosedRecords => {
  if (DEMO || SNAPSHOT) return new Map();
  try {
    return readClosed(JSON.parse(readFileSync(file(), 'utf8')));
  } catch {
    return new Map(); // none yet, or not JSON
  }
};
let records: ClosedRecords | undefined;
const load = () => (records ??= onDisk());
/** Pruned in this run: still in the file until the next write, and another window may write them back. */
const dropped = new Set<string>();
/** Read again at each write: another window of the app may have added its own. */
export const closedNamesWriter = laterWriter(file, () => JSON.stringify([...(records = mergeClosed(onDisk(), load(), dropped))]), 300, { whole: true });
const keep = (next: ClosedRecords) => {
  records = capClosed(next);
  if (!DEMO && !SNAPSHOT) closedNamesWriter.schedule();
};

export function keepClosed(id: string | undefined, { name, autoName, engine }: { name?: string; autoName?: string; engine?: 'codex' | 'antigravity' }) {
  if (!id) return;
  const now = Date.now();
  dropped.delete(id);
  keep(new Map(load()).set(id, { name, autoName, engine, closedAt: now, at: now }));
}
/** A newer title was given elsewhere (/resume): the ones it closed with no longer count. */
export function dropClosedName(id: string) {
  const r = load().get(id);
  if (r) keep(new Map(load()).set(id, { closedAt: r.closedAt, engine: r.engine, at: Date.now() }));
}
export function pruneClosedNames(ids: { has(id: string): boolean }) {
  const next = pruneClosed(load(), ids);
  if (next === load()) return;
  for (const id of load().keys()) if (!next.has(id)) dropped.add(id);
  keep(next);
}
/** Whether a record's conversation is missing from a list, which is capped: then the transcripts themselves have to be asked. */
export const closedMissing = (list: SessionSummary[]) => {
  const ids = new Set(list.map((x) => x.id));
  return [...load()].some(([id, r]) => !r.engine && !ids.has(id));
};
export const closedName = (id: string): { name?: string; autoName?: string } => {
  const { name, autoName } = load().get(id) ?? {};
  return { name, autoName };
};

/** The list under the names the sessions had, in pickName()'s order, each with its swatch (ADR 0041: only from a title you or your hook set), and when each closed. */
export const named = (list: SessionSummary[]): SessionSummary[] =>
  list.map((x) => {
    const { name, autoName, closedAt } = load().get(x.id) ?? {};
    const title = name || (x.custom ? x.title : autoName || x.title);
    const swatch = name || x.custom ? splitSwatch(title).swatch : '';
    return { ...x, title, ...(swatch ? { swatch } : {}), ...(closedAt ? { closedAt } : {}) };
  });
