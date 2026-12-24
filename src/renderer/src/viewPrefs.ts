/**
 * Per-machine view preferences for the work area (localStorage, like wrap in ui.tsx). Each one is a plain
 * get / set / toggle plus a React hook, so the View menu, a key and the pane all read the same value.
 *
 * - dense: 12px rows with tighter gaps and gutters (`.cli-dense` on <html>). Off by default.
 * - turnTimes: each prompt row ends with its send time, dim and right-aligned (`.cli-times` on <html>). On by default.
 * - nowHeader: the sticky prompt bar also shows the live step, turn timer and tool count, and stays up while
 *   following the bottom once the latest prompt has scrolled away. Off: the plain CLI sticky prompt. On by default.
 */
import { useSyncExternalStore } from 'react';
import { validRailSort } from '../../core/railorder';
import type { RailSort } from '../../core/railorder';
import { columnWidth, COLUMN_WIDTHS, DETAILS_PRESETS, DETAILS_UNITS, detailsRack, movedUnit } from '../../core/viewprefs';
import type { Column, DetailsDisplay, DetailsPreset, DetailsRack, DetailsUnit } from '../../core/viewprefs';

type Pref = {
  get: () => boolean;
  set: (on: boolean) => void;
  toggle: () => boolean;
  use: () => boolean;
};

function pref(key: string, fallback: boolean, rootClass?: string): Pref {
  const subs = new Set<() => void>();
  let on = (() => {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v === '1';
    } catch {
      return fallback;
    }
  })();
  if (rootClass) document.documentElement.classList.toggle(rootClass, on);
  const subscribe = (fn: () => void) => (subs.add(fn), () => void subs.delete(fn));
  const get = () => on;
  const set = (v: boolean) => {
    on = v;
    try {
      localStorage.setItem(key, v ? '1' : '0');
    } catch {
      /* per-machine convenience only */
    }
    if (rootClass) document.documentElement.classList.toggle(rootClass, v);
    subs.forEach((f) => f());
  };
  return { get, set, toggle: () => (set(!on), on), use: () => useSyncExternalStore(subscribe, get) };
}

const dense = pref('quill.dense', false, 'cli-dense');
const turnTimes = pref('quill.turnTimes', true, 'cli-times');
const nowHeader = pref('quill.nowHeader', true);
const railAuto = pref('quill.railAutoHide', false);
const detailsAuto = pref('quill.detailsAutoHide', false);

/** Compact rails (like Zen's compact mode): the rail takes no width and slides out over the work area while the
 *  pointer is at its screen edge or on it. One setting per rail, each from its right-click menu. */
export const toggleRailAutoHide = railAuto.toggle;
export const getRailAutoHide = railAuto.get;
export const getDetailsAutoHide = detailsAuto.get;
export const useRailAutoHide = railAuto.use;
export const toggleDetailsAutoHide = detailsAuto.toggle;
export const useDetailsAutoHide = detailsAuto.use;

/** Dense transcript (Ctrl+Shift+D). */
export const getDense = dense.get;
export const setDense = dense.set;
/** Flips dense and returns the new value. */
export const toggleDense = dense.toggle;
export const useDense = dense.use;

/** Send times at the end of prompt rows. */
export const getTurnTimes = turnTimes.get;
export const setTurnTimes = turnTimes.set;
export const toggleTurnTimes = turnTimes.toggle;
export const useTurnTimes = turnTimes.use;

/** The pinned 'now' header (live step, timer, tools) on the sticky prompt bar. */
export const getNowHeader = nowHeader.get;
export const setNowHeader = nowHeader.set;
export const toggleNowHeader = nowHeader.toggle;
export const useNowHeader = nowHeader.use;

/**
 * The Details rack (right-click Details, or Rack in its head): the units' order, which are off or folded, and the
 * display's size. The same for every session, open or collapsed. Shapes, defaults and presets: core/viewprefs.ts.
 */
const RACK_KEYS = { order: 'quill.detailsOrder', hidden: 'quill.detailsHidden', folds: 'quill.detailsFolds', display: 'quill.detailsDisplay' } as const;
const rackSubs = new Set<() => void>();
const read = (key: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
};
let rack: DetailsRack = detailsRack({ order: read(RACK_KEYS.order), hidden: read(RACK_KEYS.hidden), folds: read(RACK_KEYS.folds), display: read(RACK_KEYS.display) });
function setRack(patch: Partial<DetailsRack>) {
  rack = { ...rack, ...patch };
  try {
    for (const k of Object.keys(RACK_KEYS) as (keyof DetailsRack)[]) localStorage.setItem(RACK_KEYS[k], JSON.stringify(rack[k]));
  } catch {
    /* per-machine convenience only */
  }
  rackSubs.forEach((f) => f());
}
const flip = (list: DetailsUnit[], id: DetailsUnit) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
const rackSub = (fn: () => void) => (rackSubs.add(fn), () => void rackSubs.delete(fn));

export const useDetailsRack = (): DetailsRack => useSyncExternalStore(rackSub, () => rack);
export const useDetailsOrder = () => useDetailsRack().order;
export const useDetailsHidden = () => useDetailsRack().hidden;
export const useDetailsDisplay = () => useDetailsRack().display;
export const toggleDetailsUnit = (id: DetailsUnit) => setRack({ hidden: flip(rack.hidden, id) });
export const toggleDetailsFold = (id: DetailsUnit) => setRack({ folds: flip(rack.folds, id) });
/** Ctrl T: the unit shown and open, wherever it was. */
export const showDetailsUnit = (id: DetailsUnit) => setRack({ hidden: rack.hidden.filter((x) => x !== id), folds: rack.folds.filter((x) => x !== id) });
export const foldAllDetails = (fold: boolean) => setRack({ folds: fold ? [...DETAILS_UNITS] : [] });
export const moveDetailsUnit = (id: DetailsUnit, dir: -1 | 1) => setRack({ order: movedUnit(rack.order, id, dir) });
export const setDetailsDisplay = (display: DetailsDisplay) => setRack({ display });
export const applyDetailsPreset = (preset: DetailsPreset) => setRack(DETAILS_PRESETS[preset]);
export const resetDetailsRack = () => applyDetailsPreset('studio');

const text = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const keepText = (key: string, v: string) => {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* per-machine convenience only */
  }
};

/** How the rail sorts each group (core/railorder.ts): the rail, the strip, Ctrl 1-9 and Ctrl Tab all read this one. */
const SORT_KEY = 'quill.railSort';
let railSort: RailSort = validRailSort(text(SORT_KEY));
const sortSubs = new Set<() => void>();
export const getRailSort = () => railSort;
export function setRailSort(s: RailSort) {
  railSort = s;
  keepText(SORT_KEY, s);
  sortSubs.forEach((f) => f());
}
export const useRailSort = () => useSyncExternalStore((fn) => (sortSubs.add(fn), () => void sortSubs.delete(fn)), getRailSort);

/** The open columns' widths: variables on <html>, so a drag moves the layout without rendering anything. Set here, as
 *  this loads before the first paint. */
const WIDTH_KEY: Record<Column, string> = { rail: 'quill.railWidth', details: 'quill.detailsWidth' };
const widths = { rail: columnWidth('rail', text(WIDTH_KEY.rail)), details: columnWidth('details', text(WIDTH_KEY.details)) };
const showWidth = (c: Column) => document.documentElement.style.setProperty(`--${c}-w`, `${widths[c]}px`);
showWidth('rail');
showWidth('details');
export const getColumnWidth = (c: Column) => widths[c];
/** keep: false while dragging (stored once, on release). */
export function setColumnWidth(c: Column, px: number, keep = true) {
  widths[c] = columnWidth(c, px);
  showWidth(c);
  if (keep) keepText(WIDTH_KEY[c], String(widths[c]));
}
export const resetColumnWidth = (c: Column) => setColumnWidth(c, COLUMN_WIDTHS[c].def);
