const MAX_PANES = 4;

export type Slots = (string | null)[];
export type PaneArea = { r0: number; r1: number; c0: number; c1: number };
export type PaneDrop = { slots: Slots; area: PaneArea; label: string; key: string };

export const packSlots = (ids: string[]): Slots => {
  const [a = null, b = null, c = null, d = null] = ids.slice(0, MAX_PANES);
  return ids.length >= 4 ? [a, b, c, d] : ids.length === 3 ? [a, b, null, c] : [a, b, null, null];
};

const slotIds = (sl: Slots) => sl.filter((x): x is string => !!x);

export const tidySlots = (sl: Slots, keep: (id: string) => boolean): Slots => {
  const seen = new Set<string>();
  const out = sl.map((id) => (id && keep(id) && !seen.has(id) ? (seen.add(id), id) : null));
  const ids = slotIds(out);
  return ids.length <= 1 ? [ids[0] ?? null, null, null, null] : out;
};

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

const cellsOf = (cells: (string | null)[], id: string) => cells.flatMap((c, q) => (c === id ? [q] : []));

export function paneDrop(sl: Slots, id: string, at: number | 'here' | 'right' | 'below', nameOf: (id?: string) => string): PaneDrop | undefined {
  const ids = slotIds(sl);
  const cells = slotCells(sl);
  if (typeof at !== 'number') {
    const cur = ids[0];
    if (!cur || ids.length > 1 || cur === id) return undefined;
    if (at === 'here') return { slots: [id, null, null, null], area: quadArea([0, 2]), label: 'Open here', key: at };
    if (at === 'right') return { slots: [cur, id, null, null], area: quadArea([1, 3]), label: 'Split right', key: at };
    return { slots: [cur, null, id, null], area: quadArea([2, 3]), label: 'Split below', key: at };
  }
  const there = cells[at];
  if (!there || there === id) return undefined;
  const next = [...sl];
  const key = `${at}`;
  if (sl[at]) {
    if (ids.includes(id)) {
      next[sl.indexOf(id)] = sl[at];
      next[at] = id;
      return { slots: next, area: quadArea(cellsOf(cells, there)), label: `Swap with ${nameOf(there)}`, key };
    }
    next[at] = id;
    return { slots: next, area: quadArea(cellsOf(cells, there)), label: `Replace ${nameOf(there)}`, key };
  }
  if (ids.includes(id)) next[sl.indexOf(id)] = null;
  next[at] = id;
  const tidy = tidySlots(next, () => true);
  if (slotIds(tidy).length < 2) return undefined;
  const below = sl[at ^ 2] === there;
  const word = below ? (at >> 1 ? 'below' : 'above') : at & 1 ? 'right of' : 'left of';
  return { slots: tidy, area: quadArea([at]), label: ids.includes(id) ? `Move ${word} ${nameOf(there)}` : `Add ${word} ${nameOf(there)}`, key };
}

export type Panes = { slots: (string | null)[]; stacks: string[][] };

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

  // Reserve visible tabs before deduping hidden tabs, as in sync().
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
