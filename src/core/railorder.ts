/*
 * The session rail's order (docs/systems/sessions-and-panes.md, ADR 0004 amendment 2026-12-22): the sorts, pinned
 * sessions first, workers under the session that started them, and what a drag may do. No DOM and no store, so it is
 * tested as it is (tests/railorder.test.ts). SessionRail.tsx groups by project and calls sortLanes() per group.
 */

export type RailSort = 'manual' | 'recent' | 'status' | 'name';
export const RAIL_SORTS: { id: RailSort; label: string; short: string }[] = [
  { id: 'manual', label: 'Manual', short: '' },
  { id: 'recent', label: 'Recent', short: 'Recent' },
  { id: 'status', label: 'Status', short: 'Status' },
  { id: 'name', label: 'Name (A-Z)', short: 'A-Z' },
];
export const validRailSort = (v: unknown): RailSort => RAIL_SORTS.find((s) => s.id === v)?.id ?? 'manual';

/** What the order reads of a session (a LaneSummary has all of it). */
export type RailLane = {
  id: string;
  name: string;
  status: 'working' | 'waiting' | 'done' | 'error' | 'idle';
  pinned?: boolean;
  orchestratorId?: string;
  projectId?: string;
  startedAt?: number;
  finishedAt?: number;
  unread: boolean;
  agents: number;
  shells: number;
  workflow?: unknown;
};

/** The turn is over but sub-agents, a workflow or background shells it started still run: not done yet. */
export const bgLive = (l: Pick<RailLane, 'status' | 'agents' | 'shells' | 'workflow'>) => l.status === 'done' && (l.agents > 0 || !!l.workflow || l.shells > 0);
/** What the rail counts a session as: background work keeps it working. */
export const shownStatus = (l: Pick<RailLane, 'status' | 'agents' | 'shells' | 'workflow'>): RailLane['status'] => (bgLive(l) ? 'working' : l.status);

const active = (l: RailLane) => (['working', 'waiting'].includes(shownStatus(l)) ? 0 : 1);
const lastAt = (l: RailLane) => Math.max(l.startedAt ?? 0, l.finishedAt ?? 0);
const triage = (l: RailLane) => ({ waiting: 0, working: 1, error: 2, done: l.unread ? 3 : 4, idle: 5 })[shownStatus(l)];
const BY: Record<Exclude<RailSort, 'manual'>, (a: RailLane, b: RailLane) => number> = {
  recent: (a, b) => active(a) - active(b) || lastAt(b) - lastAt(a),
  status: (a, b) => triage(a) - triage(b),
  name: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
};

/** Workers directly under their orchestrator when both are in the list; everything else keeps its place. */
function underBoss<T extends RailLane>(lanes: T[]): T[] {
  const ids = new Set(lanes.map((l) => l.id));
  const out: T[] = [];
  const seen = new Set<string>();
  const add = (l: T) => {
    if (seen.has(l.id)) return;
    seen.add(l.id);
    out.push(l);
    for (const w of lanes) if (w.orchestratorId === l.id) add(w);
  };
  for (const l of lanes) if (!l.orchestratorId || !ids.has(l.orchestratorId)) add(l);
  for (const l of lanes) add(l); // a loop of orchestrators cannot happen; nothing is ever dropped if it did
  return out;
}

/** One group (or the flat list) in its order: pinned first, then the sort. Ties keep the manual order. */
export function sortLanes<T extends RailLane>(lanes: T[], sort: RailSort = 'manual'): T[] {
  // Array.prototype.sort is stable, so equal sessions stay in the manual order.
  const part = (l: T[]) => (sort === 'manual' ? underBoss(l) : [...l].sort(BY[sort]));
  return [...part(lanes.filter((l) => l.pinned)), ...part(lanes.filter((l) => !l.pinned))];
}

/** The rows drawn as workers: right under their orchestrator, or under another worker of it. */
export function workerRows(shown: RailLane[]): Set<string> {
  const out = new Set<string>();
  shown.forEach((l, i) => {
    const up = shown[i - 1];
    if (l.orchestratorId && up && (up.id === l.orchestratorId || (out.has(up.id) && up.orchestratorId === l.orchestratorId))) out.add(l.id);
  });
  return out;
}

/**
 * Whether a session dropped beside another stays where the line shows it. Pinned ones stay above the rest, and in one
 * group a worker stays under its orchestrator, so those drops have no line (a drop on another project still moves it).
 */
export function canDropBeside(lanes: RailLane[], id: string, target: string, grouped: boolean): boolean {
  const l = lanes.find((x) => x.id === id);
  const t = lanes.find((x) => x.id === target);
  if (!l || !t || l === t || !l.pinned !== !t.pinned) return false;
  const sameGroup = (a: RailLane, b: RailLane) => !grouped || a.projectId === b.projectId;
  const bossOf = (x: RailLane) => lanes.find((b) => b.id === x.orchestratorId && !b.pinned === !x.pinned && sameGroup(b, t));
  // Held under a boss: only among that boss's workers; not under one: never between a boss's workers.
  return bossOf(l)?.id === bossOf(t)?.id;
}

/** Ids with one taken out and put above or below another; the same list when either is missing. */
export function movedBeside(ids: string[], id: string, target: string, below: boolean): string[] {
  if (id === target || !ids.includes(id) || !ids.includes(target)) return ids;
  const next = ids.filter((x) => x !== id);
  next.splice(next.indexOf(target) + (below ? 1 : 0), 0, id);
  return next;
}

/** Items in the order of ids; the ones ids does not name keep their order at the end. */
export function inOrder<T extends { id: string }>(items: T[], ids: string[]): T[] {
  const at = new Map(ids.map((id, i) => [id, i]));
  return [...items].sort((a, b) => (at.get(a.id) ?? ids.length) - (at.get(b.id) ?? ids.length));
}
