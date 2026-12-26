// What the app called the sessions you closed. A rename in the app and a generated name live only in lanes.json, so
// a closed session would otherwise be listed, and reopened, under its transcript's first prompt.
import { app } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitSwatch } from '../core/title';
import type { SessionSummary } from './conversations';
import { DEMO, SNAPSHOT } from './index';
import { laterWriter } from './ports';

type Names = { name?: string; autoName?: string };
const KEEP = 500;
const file = () => join(app.getPath('userData'), 'closed-names.json');
let names: Map<string, Names> | undefined;
export const closedNamesWriter = laterWriter(file, () => JSON.stringify([...load()].slice(-KEEP)), 300);

function load(): Map<string, Names> {
  if (names) return names;
  names = new Map();
  if (DEMO || SNAPSHOT) return names;
  try {
    const raw: unknown = JSON.parse(readFileSync(file(), 'utf8'));
    if (Array.isArray(raw)) for (const x of raw) if (Array.isArray(x) && typeof x[0] === 'string' && x[1] && typeof x[1] === 'object') names.set(x[0], x[1] as Names);
  } catch {
    /* none yet */
  }
  return names;
}

export function keepClosedName(conversationId: string | undefined, { name, autoName }: Names) {
  if (!conversationId) return;
  const all = load();
  if (!name && !autoName && !all.has(conversationId)) return;
  all.delete(conversationId); // to the end: KEEP drops the oldest
  if (name || autoName) all.set(conversationId, { name, autoName });
  if (!DEMO && !SNAPSHOT) closedNamesWriter.schedule();
}
export const closedName = (conversationId: string): Names => load().get(conversationId) ?? {};

/** The list under the names the sessions had, in pickName()'s order, each with its swatch (ADR 0041: only from a title you or your hook set). */
export const named = (list: SessionSummary[]): SessionSummary[] =>
  list.map((x) => {
    const { name, autoName } = closedName(x.id);
    const title = name || (x.custom ? x.title : autoName || x.title);
    const swatch = name || x.custom ? splitSwatch(title).swatch : '';
    return { ...x, title, ...(swatch ? { swatch } : {}) };
  });
