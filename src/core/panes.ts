// Deliberate: see docs/decisions/0005-two-panes-by-drag.md, amended by 0043.
export const MAX_PANES = 4;

/** By quadrant: top left, top right, bottom left, bottom right. */
export type Slots = (string | null)[];
/** `slots[q]` is the visible tab of `stacks[q]`; an id is in one stack at most. */
export type Panes = { slots: Slots; stacks: string[][] };
export type PaneArea = { r0: number; r1: number; c0: number; c1: number };
export type PaneDrop = { next: Panes; area: PaneArea; label: string; key: string; swap?: { area: PaneArea; on: boolean } };

export const packSlots = (ids: string[]): Slots => {
  const [a = null, b = null, c = null, d = null] = ids.slice(0, MAX_PANES);
  return ids.length >= 4 ? [a, b, c, d] : ids.length === 3 ? [a, b, null, c] : [a, b, null, null];
};

const slotIds = (sl: Slots) => sl.filter((x): x is string => !!x);

export const slotCells = (sl: Slots): (string | null)[] => {
  const ids = slotIds(sl);
  if (ids.length <= 1) return [0, 1, 2, 3].map(() => ids[0] ?? null);
  return sl.map((id, q) => id ?? sl[q ^ 2] ?? sl[q ^ 1] ?? null);
};

// 1-based grid lines, with divider tracks between quadrant tracks.
export const quadArea = (qs: number[]): PaneArea => {
  const rows = qs.map((q) => q >> 1);
  const cols = qs.map((q) => q & 1);
  return { r0: Math.min(...rows) * 2 + 1, r1: Math.max(...rows) * 2 + 2, c0: Math.min(...cols) * 2 + 1, c1: Math.max(...cols) * 2 + 2 };
};

export const cellsOf = (cells: (string | null)[], id: string) => cells.flatMap((c, q) => (c === id ? [q] : []));

/** Focus mode: the large window's share of an axis, across and down. */
const LARGE = { x: 0.66, y: 0.68 };
/** Column and row shares (of the left column, the top row) with `id`'s window large. An axis it spans is even: there is nothing beside it to take room from. */
export function focusTracks(slots: Slots, id: string): { x: number; y: number } {
  const qs = cellsOf(slotCells(slots), id);
  const share = (large: number, side: (q: number) => number) => {
    const at = new Set(qs.map(side));
    return at.size !== 1 ? 0.5 : at.has(0) ? large : 1 - large;
  };
  return { x: share(LARGE.x, (q) => q & 1), y: share(LARGE.y, (q) => q >> 1) };
}

/** A drop counts only when this app's own drag (`dragged`) started it and that session is still open. */
export const canDrop = (known: ReadonlySet<string>, dragged: string, id = dragged): boolean => id === dragged && known.has(dragged);

/** How far down a window its swap band starts; the drawn band (.pnx-swap in custom.css) is the rest. */
export const SWAP_FROM = 0.72;

/** What dropping `id` does. `at`: a quadrant, or a third of a lone window. `low`: over the swap band of the window there. */
export function paneDrop(p: Panes, id: string, at: number | 'here' | 'right' | 'below', low: boolean, nameOf: (id?: string) => string): PaneDrop | undefined {
  const from = find(p, id);
  if (typeof at !== 'number') {
    const cur = visible(p);
    const q = p.slots.findIndex(Boolean);
    if (cur.length !== 1) return undefined;
    if (at === 'here') return from === q ? undefined : { next: add(p, q, id), area: quadArea([0, 1, 2, 3]), label: 'Open as a tab', key: at };
    if (from === q && p.stacks[q].length === 1) return undefined;
    const lone = settle(p);
    return at === 'right'
      ? { next: add(lone, 1, id), area: quadArea([1, 3]), label: 'Split right', key: at }
      : { next: add(lone, 2, id), area: quadArea([2, 3]), label: 'Split below', key: at };
  }
  const cells = slotCells(p.slots);
  const there = cells[at];
  if (!there) return undefined;
  const to = p.slots.indexOf(there);
  const key = `${at}`;
  const whole = quadArea(cellsOf(cells, there));
  const swap = from >= 0 && from !== to ? { area: whole, on: low } : undefined;
  if (swap?.on) {
    const next = copy(p);
    [next.slots[to], next.slots[from]] = [next.slots[from], next.slots[to]];
    [next.stacks[to], next.stacks[from]] = [next.stacks[from], next.stacks[to]];
    return { next, area: whole, label: `Swap places with ${nameOf(there)}`, key: `${to}s`, swap };
  }
  if (to === at) {
    if (from === at) return undefined;
    if (!swap) return { next: add(p, at, id), area: whole, label: 'Open as a tab', key };
    return { next: settle(add(p, at, id)), area: whole, label: 'Move here as a tab', key, swap };
  }
  if (from === to && p.stacks[to].length === 1) return undefined;
  const next = add(p, at, id);
  if (visible(next).length < 2) return undefined;
  const below = to === (at ^ 2);
  const word = below ? (at >> 1 ? 'below' : 'above') : at & 1 ? 'right of' : 'left of';
  return { next, area: quadArea([at]), label: `${from >= 0 ? 'Move' : 'Add'} ${word} ${nameOf(next.slots[to]!)}`, key, ...(swap && { swap }) };
}

export function meters(
  stack: readonly string[],
  visibleId: string | null,
  of: (id: string) => { engine: string; ctxPct?: number | null } | undefined,
): { id: string; engine: string; pct: number | null }[] {
  const active = visibleId !== null && stack.includes(visibleId) ? of(visibleId) : undefined;
  const byEngine = new Map<string, { id: string; engine: string; pct: number | null }>();
  for (const id of stack) {
    if (id === visibleId) continue;
    const tab = of(id);
    if (!tab || tab.engine === active?.engine) continue;
    const pct = tab.ctxPct ?? null;
    const best = byEngine.get(tab.engine);
    if (!best || (pct !== null && (best.pct === null || pct > best.pct))) {
      byEngine.set(tab.engine, { id, engine: tab.engine, pct });
    }
  }
  const others = [...byEngine.values()];
  return active && visibleId !== null
    ? [{ id: visibleId, engine: active.engine, pct: active.ctxPct ?? null }, ...others]
    : others;
}

export function normalize(p: Panes, known?: ReadonlySet<string>): Panes {
  const slots = Array.from({ length: MAX_PANES }, (_, q) => p.slots[q] ?? null);
  const owners = new Map<string, number>();
  const isKnown = (id: string) => !known || known.has(id);

  // Reserve visible tabs before deduping hidden tabs.
  slots.forEach((id, q) => {
    if (id !== null && isKnown(id) && !owners.has(id)) owners.set(id, q);
  });

  const seen = new Set<string>();
  const stacks = slots.map((id, q) => {
    if (id === null) return [];
    const stack = [...(p.stacks[q] ?? [])];
    if (!stack.includes(id)) stack.push(id);
    const at = stack.indexOf(id);
    let before: string | null = null;
    let after: string | null = null;
    const kept = stack.filter((tab, i) => {
      if (!isKnown(tab) || seen.has(tab) || (owners.has(tab) && owners.get(tab) !== q)) return false;
      seen.add(tab);
      if (i < at) before = tab;
      if (i > at) after ??= tab;
      return true;
    });
    slots[q] = kept.includes(id) ? id : after ?? before;
    return kept;
  });
  return { slots, stacks };
}

export function fromSlots(slots: readonly (string | null)[]): Panes {
  return normalize({ slots: [...slots], stacks: [] });
}

export function visible(p: Panes): string[] {
  return p.slots.filter((id): id is string => id !== null);
}

export function find(p: Panes, id: string): number {
  return p.stacks.findIndex((stack) => stack.includes(id));
}

function copy(p: Panes): Panes {
  return { slots: [...p.slots], stacks: p.stacks.map((stack) => [...stack]) };
}

function removeTab(p: Panes, q: number, id: string): void {
  const stack = p.stacks[q];
  const at = stack.indexOf(id);
  stack.splice(at, 1);
  if (p.slots[q] === id) p.slots[q] = stack[at] ?? stack[at - 1] ?? null;
}

export function pick(p: Panes, q: number, id: string): Panes {
  const next = copy(p);
  if (next.stacks[q]?.includes(id)) next.slots[q] = id;
  return next;
}

export function add(p: Panes, q: number, id: string): Panes {
  const next = copy(p);
  if (!next.stacks[q]) return next;
  const from = find(next, id);
  if (from >= 0) removeTab(next, from, id);
  next.stacks[q].push(id);
  next.slots[q] = id;
  return next;
}

export function close(p: Panes, id: string): Panes {
  const next = copy(p);
  const q = find(next, id);
  if (q >= 0) removeTab(next, q, id);
  return next;
}

export function changeLayout(p: Panes, n: number, open: readonly string[]): Panes {
  const ids = visible(p);
  const stacks = p.stacks.filter((_, q) => p.slots[q] !== null).map((stack) => [...stack]);
  const kept = stacks.slice(0, n);
  if (stacks.length > n) kept[n - 1].push(...stacks.slice(n).flat());
  ids.splice(n);

  const used = new Set(stacks.flat());
  while (ids.length < n) {
    let id = open.find((tab) => !used.has(tab));
    if (id === undefined) {
      const largest = kept.reduce((best, stack, q) => stack.length > (kept[best]?.length ?? 1) ? q : best, -1);
      if (largest === -1) break;
      const stack = kept[largest];
      const at = stack.length - (stack.at(-1) === ids[largest] ? 2 : 1);
      [id] = stack.splice(at, 1);
    }
    used.add(id);
    ids.push(id);
    kept.push([id]);
  }

  const slots = packSlots(ids);
  let window = 0;
  return { slots, stacks: slots.map((id) => id === null ? [] : kept[window++]) };
}

/** The window with `id`, else the first one. */
const windowOf = (p: Panes, id: string) => Math.max(0, find(p, id) >= 0 ? find(p, id) : p.slots.findIndex(Boolean));

/** normalize(), then a lone window moves to quadrant 0: splitting it counts from there. */
export function settle(p: Panes, known?: ReadonlySet<string>): Panes {
  const next = normalize(p, known);
  const q = next.slots.findIndex((id) => id !== null);
  if (q <= 0 || visible(next).length > 1) return next;
  return { slots: [next.slots[q], null, null, null], stacks: [next.stacks[q], [], [], []] };
}

/**
 * The focus rule: `id` becomes the visible tab of the window it is in; in no window, a tab of the window that had
 * the focus (`was`). When `was` is gone (closed, or a blank session given a project), `id` takes its place in the strip.
 */
export function follow(p: Panes, id: string, was: string, known?: ReadonlySet<string>): Panes {
  const at = find(p, id);
  if (at >= 0) return settle(pick(p, at, id), known);
  const q = windowOf(p, was);
  if (!known || known.has(was) || !p.stacks[q].includes(was)) return settle(add(p, q, id), known);
  const next = copy(p);
  next.stacks[q][next.stacks[q].indexOf(was)] = id;
  next.slots[q] = id;
  return settle(next, known);
}

/**
 * Continue on another agent: `id` in front in the window of `from`, the session it continues, whichever window has the
 * focus by then. `p` itself when `id` has a place already or `from` has none: the focus rule decides.
 */
export const putWith = (p: Panes, id: string, from: string, known?: ReadonlySet<string>): Panes =>
  find(p, id) < 0 && find(p, from) >= 0 ? follow(p, id, from, known) : p;

/** Show `id` in another window than `was`: where it already is, else a new one beside a lone window, else a tab in the last other one. */
export function beside(p: Panes, id: string, was: string): Panes {
  const from = find(p, id);
  const mine = windowOf(p, was);
  if (from >= 0 && from !== mine) return pick(p, from, id);
  if (p.slots[mine] === null || p.slots[mine] === id) return follow(p, id, was);
  if (visible(p).length === 1) return add(settle(p), 1, id);
  return add(p, [3, 2, 1, 0].find((q) => p.slots[q] !== null && q !== mine)!, id);
}

/** Tabs that came into or left a window that is still there: what its strip animates. `at`: the place in the strip it had. Another number of windows moves whole windows instead. */
export function tabMoves(was: Panes, now: Panes): { opened: string[]; closed: { id: string; q: number; at: number }[] } {
  const opened: string[] = [];
  const closed: { id: string; q: number; at: number }[] = [];
  if (visible(was).length === visible(now).length) {
    now.stacks.forEach((stack, q) => {
      const old = was.stacks[q] ?? [];
      if (!old.some((id) => stack.includes(id))) return;
      opened.push(...stack.filter((id) => !old.includes(id)));
      old.forEach((id, at) => stack.includes(id) || closed.push({ id, q, at }));
    });
  }
  return { opened, closed };
}

/** Two sessions side by side, each in front of the tabs already there; more than two windows shrink to two. */
export function pair(p: Panes, a: string, b: string): Panes {
  const two = settle(changeLayout(p, Math.min(2, visible(p).length), []));
  return add(add(two, 0, a), 1, b);
}

export function closeWindow(p: Panes, q: number): Panes {
  const next = copy(p);
  next.slots[q] = null;
  next.stacks[q] = [];
  return settle(next);
}

/** Undo a fold to one window: `was` as it stood, without tabs closed since; tabs opened since join `focus`'s window. */
export function unfold(was: Panes, now: Panes, focus: string): Panes | undefined {
  const tabs = now.stacks.flat();
  const back = settle(was, new Set(tabs));
  if (visible(back).length < 2) return undefined;
  const q = windowOf(back, focus);
  for (const id of tabs) if (find(back, id) < 0) back.stacks[q].push(id);
  return back;
}

/**
 * Where focus goes when a session closes: the next tab in its window, else closeLane()'s rule in src/main/index.ts
 * (another visible session, else its neighbour in `order`). Main has no tabs, so tell it the focus before the close.
 */
export function focusAfterClose(p: Panes, order: readonly string[], id: string, gone: readonly string[] = []): string | undefined {
  const live = (x: string) => x !== id && !gone.includes(x) && order.includes(x);
  const stack = p.stacks[find(p, id)] ?? [];
  const at = stack.indexOf(id);
  const near = stack.slice(at + 1).find(live) ?? stack.slice(0, at).reverse().find(live) ?? visible(p).find(live);
  if (near) return near;
  const rest = order.filter(live);
  return rest[Math.min(Math.max(order.indexOf(id), 0), rest.length - 1)];
}
