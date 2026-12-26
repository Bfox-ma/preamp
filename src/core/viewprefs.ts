// The Details rack (docs/systems/sessions-and-panes.md, Details): which units it has, their order, which are off or
// folded, the display's size, and the presets. Pure: src/renderer/src/viewPrefs.ts keeps it per machine.

export const DETAILS_UNITS = ['tasks', 'git', 'work', 'scripts', 'limits', 'notes', 'files', 'outline', 'coord', 'session', 'actions', 'project'] as const;
export type DetailsUnit = (typeof DETAILS_UNITS)[number];
/** Off the menu: the Now block (DetailsNow.tsx) draws all of these. They stay units, as stored racks name them. */
export const IN_NOW: readonly DetailsUnit[] = ['tasks'];
export const DETAILS_DISPLAYS = ['full', 'slim', 'off'] as const;
export type DetailsDisplay = (typeof DETAILS_DISPLAYS)[number];

export type DetailsRack = { order: DetailsUnit[]; hidden: DetailsUnit[]; folds: DetailsUnit[]; display: DetailsDisplay };

const isUnit = (x: unknown): x is DetailsUnit => (DETAILS_UNITS as readonly unknown[]).includes(x);
/** Only units that exist, each once ('context' and other old sections drop out). */
const units = (v: unknown): DetailsUnit[] => (Array.isArray(v) ? [...new Set(v.filter(isUnit))] : []);

export type DetailsPreset = 'studio' | 'builder' | 'orchestrator' | 'minimal';
const HIDDEN: DetailsUnit[] = ['actions'];
/** Studio's folds before the Now block. Compared as text: the new list keeps these four in another order, so unfolding
 *  down to them is not mistaken for it. */
const OLD_FOLDS = 'files,outline,session,project';
export const DETAILS_PRESETS: Record<DetailsPreset, DetailsRack> = {
  studio: { display: 'full', order: [...DETAILS_UNITS], hidden: HIDDEN, folds: ['git', 'work', 'scripts', 'limits', 'notes', 'project', 'session', 'coord', 'outline', 'files'] },
  builder: { display: 'slim', order: ['git', 'work', 'scripts', 'files', 'tasks', 'notes', 'actions', 'outline', 'limits', 'coord', 'session', 'project'], hidden: [], folds: ['outline', 'limits', 'coord', 'session', 'project'] },
  orchestrator: { display: 'full', order: ['coord', 'limits', 'tasks', 'git', 'work', 'notes', 'scripts', 'outline', 'files', 'session', 'actions', 'project'], hidden: HIDDEN, folds: ['scripts', 'outline', 'files', 'session', 'project'] },
  minimal: { display: 'slim', order: ['git', 'work', 'tasks', 'scripts', 'limits', 'notes', 'files', 'outline', 'coord', 'session', 'actions', 'project'], hidden: ['scripts', 'limits', 'notes', 'files', 'outline', 'coord', 'session', 'actions', 'project'], folds: [] },
};
/** The presets as they were before Git, Scripts, Limits, Files and Outline (2026-12-23): a rack left on one moves to
 *  that preset as it is now, but for folds of your own. */
const BEFORE: Record<DetailsPreset, { order: string; hidden: DetailsUnit[]; folds: DetailsUnit[] }> = {
  studio: { order: 'tasks,work,coord,session,notes,actions,project', hidden: HIDDEN, folds: ['project'] },
  builder: { order: 'work,tasks,notes,actions,coord,session,project', hidden: [], folds: ['session', 'project'] },
  orchestrator: { order: 'coord,tasks,work,session,notes,actions,project', hidden: HIDDEN, folds: ['project'] },
  minimal: { order: 'work,tasks,coord,session,notes,actions,project', hidden: ['coord', 'session', 'notes', 'actions', 'project'], folds: [] },
};
/** Units added then: never offered to a rack stored before them. */
const ADDED: DetailsUnit[] = DETAILS_UNITS.filter((u) => !BEFORE.studio.order.split(',').includes(u));

export const validDisplayMode = (v: unknown): DetailsDisplay => ((DETAILS_DISPLAYS as readonly unknown[]).includes(v) ? (v as DetailsDisplay) : 'full');
/** Units a stored order does not name (added since, or a damaged value) go after the one they usually follow. */
export function validOrder(v: unknown): DetailsUnit[] {
  const order = units(v);
  if (!order.length) return [...DETAILS_UNITS];
  DETAILS_UNITS.forEach((u, i) => {
    if (!order.includes(u)) order.splice(i ? order.indexOf(DETAILS_UNITS[i - 1]!) + 1 : 0, 0, u);
  });
  return order;
}
/**
 * The rack from what was stored (each value parsed, undefined when never stored). A unit the stored order does not
 * name has never been offered on this machine, so it starts as it does by default (Actions off, the rest folded).
 * Studio exactly as it was before the Now block moves to Studio.
 */
export function detailsRack(stored: { order?: unknown; hidden?: unknown; folds?: unknown; display?: unknown }): DetailsRack {
  const offered = units(stored.order);
  const hidden = units(stored.hidden);
  const display = validDisplayMode(stored.display);
  const was = (Object.keys(BEFORE) as DetailsPreset[]).find((k) => BEFORE[k].order === offered.join() && same(BEFORE[k].hidden, hidden) && DETAILS_PRESETS[k].display === display);
  if (was) {
    const now = DETAILS_PRESETS[was];
    const mine = units(stored.folds);
    if (!Array.isArray(stored.folds) || same(mine, BEFORE[was].folds)) return now;
    return { ...now, folds: [...mine, ...now.folds.filter((u) => ADDED.includes(u))] };
  }
  const { studio } = DETAILS_PRESETS;
  if (offered.join() === studio.order.join() && same(studio.hidden, hidden) && display === studio.display && units(stored.folds).join() === OLD_FOLDS) return studio;
  const start = studio.folds;
  return {
    order: validOrder(stored.order),
    hidden: [...hidden, ...HIDDEN.filter((u) => !offered.includes(u) && !hidden.includes(u))],
    folds: Array.isArray(stored.folds) ? [...new Set([...units(stored.folds), ...start.filter((u) => ADDED.includes(u) && !offered.includes(u))])] : [...start],
    display,
  };
}
/** The order with one unit a place up (-1) or down (1), past the ones the menu does not show; the same order at an end. */
export function movedUnit(order: DetailsUnit[], id: DetailsUnit, dir: -1 | 1, skip: readonly DetailsUnit[] = IN_NOW): DetailsUnit[] {
  const i = order.indexOf(id);
  let j = i + dir;
  while (skip.includes(order[j]!)) j += dir;
  if (i < 0 || j < 0 || j >= order.length) return order;
  const next = [...order];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
/** The preset the rack matches, folding aside. */
export const presetOf = (r: DetailsRack): DetailsPreset | undefined =>
  (Object.keys(DETAILS_PRESETS) as DetailsPreset[]).find((k) => {
    const p = DETAILS_PRESETS[k];
    return p.display === r.display && p.order.join() === r.order.join() && same(p.hidden, r.hidden);
  });

/** The open rail's and Details' widths in px (dragged at their inner edge): the default and the limits. */
export const COLUMN_WIDTHS = { rail: { def: 256, min: 216, max: 340 }, details: { def: 240, min: 200, max: 380 } } as const;
export type Column = keyof typeof COLUMN_WIDTHS;
/** A stored or dragged width within its limits; the default for anything that is not a number. */
export const columnWidth = (c: Column, v: unknown): number => {
  const { def, min, max } = COLUMN_WIDTHS[c];
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.round(Math.min(max, Math.max(min, n))) : def;
};
