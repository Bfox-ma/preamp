import assert from 'node:assert/strict';
import { test } from 'node:test';
import { add, beside, canDrop, changeLayout, close, closeWindow, find, focusAfterClose, focusTracks, follow, fromSlots, joins, meters, normalize, packSlots, pair, paneDrop, pick, quadArea, settle, slotCells, tabMoves, unfold, visible } from '../src/core/panes';
import type { Panes, Slots } from '../src/core/panes';

const nameOf = (id?: string) => id?.toUpperCase() ?? 'session';

test('meters keeps the visible tab when every tab shares its engine', () => {
  const tabs: Record<string, { engine: string; ctxPct: number }> = {
    a: { engine: 'claude', ctxPct: 20 }, b: { engine: 'claude', ctxPct: 80 },
  };
  assert.deepEqual(meters(['a', 'b'], 'a', (id) => tabs[id]), [
    { id: 'a', engine: 'claude', pct: 20 },
  ]);
});

test('meters includes both engines', () => {
  const tabs: Record<string, { engine: string; ctxPct: number }> = {
    a: { engine: 'claude', ctxPct: 20 }, b: { engine: 'codex', ctxPct: 30 },
  };
  assert.deepEqual(meters(['a', 'b'], 'a', (id) => tabs[id]), [
    { id: 'a', engine: 'claude', pct: 20 }, { id: 'b', engine: 'codex', pct: 30 },
  ]);
});

test('meters picks the highest percentage, keeping engine order and breaking ties by stack order', () => {
  const tabs: Record<string, { engine: string; ctxPct: number }> = {
    a: { engine: 'codex', ctxPct: 10 },
    b: { engine: 'claude', ctxPct: 40 },
    c: { engine: 'codex', ctxPct: 80 },
    d: { engine: 'codex', ctxPct: 80 },
  };
  assert.deepEqual(meters(['a', 'b', 'c', 'd'], null, (id) => tabs[id]), [
    { id: 'c', engine: 'codex', pct: 80 }, { id: 'b', engine: 'claude', pct: 40 },
  ]);
});

test('meters ranks missing percentages below zero and retains engines without a percentage', () => {
  const tabs: Record<string, { engine: string; ctxPct?: number | null }> = {
    a: { engine: 'codex', ctxPct: null },
    b: { engine: 'claude', ctxPct: null },
    c: { engine: 'antigravity' },
    d: { engine: 'codex', ctxPct: 0 },
  };
  assert.deepEqual(meters(['a', 'b', 'c', 'd'], null, (id) => tabs[id]), [
    { id: 'd', engine: 'codex', pct: 0 },
    { id: 'b', engine: 'claude', pct: null },
    { id: 'c', engine: 'antigravity', pct: null },
  ]);
});

test('meters skips unknown ids, including an unknown visible tab', () => {
  assert.deepEqual(meters(['missing', 'a', 'unknown'], 'missing', (id) => (
    id === 'a' ? { engine: 'claude', ctxPct: 20 } : undefined
  )), [{ id: 'a', engine: 'claude', pct: 20 }]);
});

test('meters puts a later visible tab first', () => {
  const tabs: Record<string, { engine: string; ctxPct: number }> = {
    a: { engine: 'claude', ctxPct: 20 }, b: { engine: 'codex', ctxPct: 30 },
  };
  assert.deepEqual(meters(['a', 'b'], 'b', (id) => tabs[id]), [
    { id: 'b', engine: 'codex', pct: 30 }, { id: 'a', engine: 'claude', pct: 20 },
  ]);
});

test('meters returns an empty array for an empty stack', () => {
  assert.deepEqual(meters([], 'a', () => ({ engine: 'claude', ctxPct: 20 })), []);
});

test('packSlots fills the default quadrants and caps the list at four', () => {
  assert.deepEqual(packSlots([]), [null, null, null, null]);
  assert.deepEqual(packSlots(['a']), ['a', null, null, null]);
  assert.deepEqual(packSlots(['a', 'b']), ['a', 'b', null, null]);
  assert.deepEqual(packSlots(['a', 'b', 'c']), ['a', 'b', null, 'c']);
  assert.deepEqual(packSlots(['a', 'a', 'c', 'd', 'e']), ['a', 'a', 'c', 'd']);
});

test('slotCells fills an empty or solo grid and favours vertical neighbours', () => {
  assert.deepEqual(slotCells([null, null, null, null]), [null, null, null, null]);
  assert.deepEqual(slotCells([null, null, null, 'a']), ['a', 'a', 'a', 'a']);
  assert.deepEqual(slotCells(['a', 'b', null, null]), ['a', 'b', 'a', 'b']);
  assert.deepEqual(slotCells(['a', null, 'b', null]), ['a', 'a', 'b', 'b']);
  assert.deepEqual(slotCells(['a', null, null, 'b']), ['a', 'b', 'a', 'b']);
  assert.deepEqual(slotCells(['a', 'b', null, 'c']), ['a', 'b', 'a', 'c']);
});

test('quadArea bounds cells across divider tracks and preserves the empty result', () => {
  assert.deepEqual(quadArea([3]), { r0: 3, r1: 4, c0: 3, c1: 4 });
  assert.deepEqual(quadArea([2, 0]), { r0: 1, r1: 4, c0: 1, c1: 2 });
  assert.deepEqual(quadArea([3, 0]), { r0: 1, r1: 4, c0: 1, c1: 4 });
  assert.deepEqual(quadArea([]), { r0: Infinity, r1: -Infinity, c0: Infinity, c1: -Infinity });
});

const win = (...stacks: (string[] | null)[]): Panes => ({ slots: [0, 1, 2, 3].map((q) => stacks[q]?.[0] ?? null), stacks: [0, 1, 2, 3].map((q) => stacks[q] ?? []) });

test('paneDrop on a lone window: a tab, or a split beside or below it', () => {
  const p = win(null, null, ['a', 'h']);
  assert.deepEqual(paneDrop(p, 'b', 'here', false, nameOf), {
    next: { slots: [null, null, 'b', null], stacks: [[], [], ['a', 'h', 'b'], []] }, area: quadArea([0, 1, 2, 3]), label: 'Open as a tab', key: 'here',
  });
  assert.deepEqual(paneDrop(p, 'b', 'right', false, nameOf), { next: win(['a', 'h'], ['b']), area: quadArea([1, 3]), label: 'Split right', key: 'right' });
  assert.deepEqual(paneDrop(p, 'b', 'below', false, nameOf), { next: win(['a', 'h'], null, ['b']), area: quadArea([2, 3]), label: 'Split below', key: 'below' });
  assert.deepEqual(paneDrop(p, 'a', 'right', false, nameOf)?.next, win(['h'], ['a']));
  assert.equal(paneDrop(p, 'a', 'here', false, nameOf), undefined);
  assert.equal(paneDrop(p, 'h', 'here', false, nameOf), undefined);
  assert.equal(paneDrop(win(['a']), 'a', 'right', false, nameOf), undefined);
  assert.equal(paneDrop(fromSlots([]), 'a', 'here', false, nameOf), undefined);
  assert.equal(paneDrop(win(['a'], ['b']), 'c', 'here', false, nameOf), undefined);
});

test('paneDrop on a window adds a tab; its low band trades places with the whole window', () => {
  const p = win(['a', 'h'], ['b'], null, ['c']);
  assert.deepEqual(paneDrop(p, 'x', 0, true, nameOf), {
    next: { slots: ['x', 'b', null, 'c'], stacks: [['a', 'h', 'x'], ['b'], [], ['c']] }, area: quadArea([0, 2]), label: 'Open as a tab', key: '0',
  });
  assert.deepEqual(paneDrop(p, 'h', 1, false, nameOf), {
    next: { slots: ['a', 'h', null, 'c'], stacks: [['a'], ['b', 'h'], [], ['c']] }, area: quadArea([1]), label: 'Move here as a tab', key: '1', swap: { area: quadArea([1]), on: false },
  });
  assert.deepEqual(paneDrop(p, 'b', 0, true, nameOf), {
    next: win(['b'], ['a', 'h'], null, ['c']), area: quadArea([0, 2]), label: 'Swap places with A', key: '0s', swap: { area: quadArea([0, 2]), on: true },
  });
  assert.equal(paneDrop(p, 'h', 0, false, nameOf), undefined);
  assert.equal(paneDrop(p, 'a', 4, false, nameOf), undefined);
});

test('paneDrop: the swap band is at the bottom of a window that spans two quadrants, not of its own', () => {
  const p = win(['a', 'h'], ['b']);
  const swap = (on: boolean) => ({ area: quadArea([1, 3]), on });
  assert.deepEqual(paneDrop(p, 'a', 3, true, nameOf), {
    next: win(['b'], ['a', 'h']), area: quadArea([1, 3]), label: 'Swap places with B', key: '1s', swap: swap(true),
  });
  assert.deepEqual(paneDrop(p, 'a', 3, false, nameOf), {
    next: win(['h'], ['b'], null, ['a']), area: quadArea([3]), label: 'Move below B', key: '3', swap: swap(false),
  });
  assert.equal(paneDrop(p, 'c', 3, true, nameOf)?.label, 'Add below B');
  assert.equal(paneDrop(p, 'a', 2, true, nameOf)?.label, 'Move below H');
});

test('canDrop takes only a live session that this app is dragging', () => {
  const known = new Set(['a', 'b']);
  assert.equal(canDrop(known, 'a'), true);
  assert.equal(canDrop(known, 'a', 'a'), true);
  assert.equal(canDrop(known, 'a', 'b'), false);
  assert.equal(canDrop(known, '', 'a'), false);
  assert.equal(canDrop(known, ''), false);
  assert.equal(canDrop(known, 'gone', 'gone'), false);
});

test('paneDrop: the last tab out of a window removes it, and a lone window left over fills the area', () => {
  assert.deepEqual(paneDrop(win(['a'], ['b']), 'a', 1, false, nameOf)?.next, { slots: ['a', null, null, null], stacks: [['b', 'a'], [], [], []] });
});

test('paneDrop on an empty quadrant splits the window that spans it', () => {
  const p = win(['a', 'h'], ['b']);
  assert.deepEqual(paneDrop(p, 'c', 2, false, nameOf), { next: win(['a', 'h'], ['b'], ['c']), area: quadArea([2]), label: 'Add below A', key: '2' });
  assert.deepEqual(paneDrop(p, 'a', 2, false, nameOf), { next: win(['h'], ['b'], ['a']), area: quadArea([2]), label: 'Move below H', key: '2' });
  assert.equal(paneDrop(p, 'b', 3, false, nameOf), undefined);
  assert.equal(paneDrop(win(null, ['a'], null, ['b']), 'c', 0, false, nameOf)?.label, 'Add left of A');
  assert.equal(paneDrop(win(null, null, ['a'], ['b']), 'c', 0, false, nameOf)?.label, 'Add above A');
  assert.equal(paneDrop(win(['a'], null, ['b']), 'c', 1, false, nameOf)?.label, 'Add right of A');
  assert.deepEqual(p, win(['a', 'h'], ['b']));
});

test('settle drops unknown ids and moves a lone window to quadrant 0', () => {
  assert.deepEqual(settle(win(null, ['a'], null, ['b', 'c'])), win(null, ['a'], null, ['b', 'c']));
  assert.deepEqual(settle(win(null, ['a'], null, ['b', 'c']), new Set(['b', 'c'])), win(['b', 'c']));
  assert.deepEqual(settle(win(['a']), new Set()), fromSlots([]));
});

test('follow shows a tab where it is, and adds any other session to the window that had the focus', () => {
  const p = win(['a', 'h'], ['b']);
  assert.deepEqual(follow(p, 'h', 'b').slots, ['h', 'b', null, null]);
  assert.deepEqual(follow(p, 'c', 'b'), { slots: ['a', 'c', null, null], stacks: [['a', 'h'], ['b', 'c'], [], []] });
  assert.deepEqual(follow(p, 'c', 'gone').stacks, [['a', 'h', 'c'], ['b'], [], []]);
  assert.deepEqual(follow(fromSlots([]), 'a', ''), win(['a']));
});

test('follow puts the session that replaces a gone one in its place in the strip', () => {
  const p: Panes = { slots: ['x', 'b', null, null], stacks: [['a', 'x', 'h'], ['b'], [], []] };
  assert.deepEqual(follow(p, 'n', 'x', new Set(['a', 'b', 'h', 'n'])), { slots: ['n', 'b', null, null], stacks: [['a', 'n', 'h'], ['b'], [], []] });
  assert.deepEqual(follow(win(['x']), 'n', 'x', new Set(['n'])), win(['n']));
});

test('beside never covers the window you are in', () => {
  assert.deepEqual(beside(win(['a']), 'c', 'a'), win(['a'], ['c']));
  assert.deepEqual(beside(win(['a', 'h']), 'h', 'a'), win(['a'], ['h']));
  assert.deepEqual(beside(win(['a'], ['b', 'h']), 'h', 'a').slots, ['a', 'h', null, null]);
  assert.deepEqual(beside(win(['a', 'h'], ['b'], null, ['c']), 'h', 'a').stacks, [['a'], ['b'], [], ['c', 'h']]);
  assert.deepEqual(beside(win(['a'], ['b']), 'x', 'b').stacks, [['a', 'x'], ['b'], [], []]);
  assert.deepEqual(beside(win(['a']), 'a', 'a'), win(['a']));
  assert.deepEqual(beside(fromSlots([]), 'a', ''), win(['a']));
});

test('pair shows two racers side by side and keeps every other tab', () => {
  for (const p of [win(['x']), win(['x', 'a']), win(['a'], ['b']), win(['b'], ['a']), win(['x', 'b', 'a']), win(['x'], null, ['y']), win(['x'], ['y'], ['a'], ['z', 'b'])]) {
    const next = pair(p, 'a', 'b');
    assert.deepEqual(next.slots, ['a', 'b', null, null]);
    assert.deepEqual(next.stacks.flat().sort(), [...new Set([...p.stacks.flat(), 'a', 'b'])].sort());
    assert.deepEqual(normalize(next), next);
  }
});

test('closeWindow takes its tabs away and leaves the other windows', () => {
  assert.deepEqual(closeWindow(win(['a', 'h'], ['b'], null, ['c']), 0), win(null, ['b'], null, ['c']));
  assert.deepEqual(closeWindow(win(['a', 'h'], ['b']), 0), win(['b']));
});

test('unfold brings the layout back without tabs closed since, and keeps ones opened since', () => {
  const was = win(['a', 'h'], null, ['b', 'k']);
  const folded = changeLayout(was, 1, []);
  assert.deepEqual(unfold(was, folded, 'b'), was);
  assert.deepEqual(unfold(was, close(add(folded, 0, 'n'), 'h'), 'b'), win(['a'], null, ['b', 'k', 'n']));
  assert.equal(unfold(was, close(close(folded, 'b'), 'k'), 'a'), undefined);
  assert.equal(unfold(fromSlots([]), folded, ''), undefined);
});

test('focusAfterClose: the next tab, the one before, another window, then the neighbour in the list', () => {
  const order = ['z', 'a', 'h', 'b', 'c'];
  const p: Panes = { slots: ['h', 'b', null, null], stacks: [['a', 'h', 'c'], ['b'], [], []] };
  assert.equal(focusAfterClose(p, order, 'h'), 'c');
  assert.equal(focusAfterClose(p, order, 'h', ['c']), 'a');
  assert.equal(focusAfterClose(p, order, 'h', ['c', 'a']), 'b');
  assert.equal(focusAfterClose(p, order, 'b'), 'h');
  assert.equal(focusAfterClose(win(['h']), order, 'h'), 'b');
  assert.equal(focusAfterClose(win(['c']), order, 'c'), 'b');
  assert.equal(focusAfterClose(win(['c']), ['c'], 'c'), undefined);
});

test('fromSlots uses the old quadrant positions and makes one tab per distinct id', () => {
  const slots: Slots = [null, 'b', 'a', 'b'];
  const p = fromSlots(slots);
  assert.deepEqual(p, { slots: [null, 'b', 'a', null], stacks: [[], ['b'], ['a'], []] });
  assert.deepEqual(visible(p), ['b', 'a']);
  assert.deepEqual(fromSlots(['a', null, null, 'd', 'e']), {
    slots: ['a', null, null, 'd'], stacks: [['a'], [], [], ['d']],
  });
  assert.deepEqual(fromSlots([]), { slots: [null, null, null, null], stacks: [[], [], [], []] });
  assert.deepEqual(fromSlots(['']).slots, ['', null, null, null]);
  assert.deepEqual(visible(fromSlots([''])), ['']);
  assert.deepEqual(slots, [null, 'b', 'a', 'b']);
});

test('normalize reserves visible ids and deduplicates hidden ids in quadrant order', () => {
  const p: Panes = {
    slots: ['a', 'd', 'a', null],
    stacks: [['a', 'b', 'b', 'd'], ['b', 'e', 'd', 'e'], ['f', 'a', 'g'], ['h']],
  };
  const next = normalize(p);
  assert.deepEqual(next, {
    slots: ['a', 'd', 'g', null], stacks: [['a', 'b'], ['e', 'd'], ['f', 'g'], []],
  });
  assert.deepEqual(normalize(next), next);
  assert.deepEqual(p.stacks, [['a', 'b', 'b', 'd'], ['b', 'e', 'd', 'e'], ['f', 'a', 'g'], ['h']]);
});

test('normalize removes unknown ids, searches forward before backward and clears empty windows', () => {
  const p: Panes = {
    slots: ['b', 'j', 'k', 'l'],
    stacks: [['a', 'b', 'c', 'd', 'e'], ['f', 'g', 'j', 'i'], ['k'], ['m']],
  };
  const known = new Set(['a', 'd', 'e', 'f', 'g', 'm']);
  const next = normalize(p, known);
  assert.deepEqual(next, { slots: ['d', 'g', null, 'm'], stacks: [['a', 'd', 'e'], ['f', 'g'], [], ['m']] });
  assert.deepEqual(normalize(next, known), next);
  assert.deepEqual(normalize(next, new Set()), fromSlots([]));
  assert.deepEqual(normalize(p).stacks[3], ['m', 'l']);
});

test('find locates hidden tabs and pick only accepts a tab in the requested window', () => {
  const p = add(fromSlots(['a', 'b']), 0, 'c');
  assert.equal(find(p, 'a'), 0);
  assert.equal(find(p, 'b'), 1);
  assert.equal(find(p, 'd'), -1);
  assert.deepEqual(visible(pick(p, 0, 'a')), ['a', 'b']);
  assert.deepEqual(pick(p, 0, 'b'), p);
  assert.deepEqual(pick(p, 2, 'a'), p);
  assert.deepEqual(pick(p, 4, 'a'), p);
});

test('add appends tabs, including an existing tab reordered within the same window', () => {
  const p = add(add(fromSlots(['a']), 0, 'b'), 0, 'c');
  assert.deepEqual(add(p, 0, 'a'), { slots: ['a', null, null, null], stacks: [['b', 'c', 'a'], [], [], []] });
  assert.deepEqual(add(p, 3, 'd'), { slots: ['c', null, null, 'd'], stacks: [['a', 'b', 'c'], [], [], ['d']] });
});

test('add moves visible, hidden and last tabs between quadrants', () => {
  const p: Panes = { slots: ['b', 'd', 'e', null], stacks: [['a', 'b', 'c'], ['d'], ['e'], []] };
  assert.deepEqual(add(p, 1, 'b'), { slots: ['c', 'b', 'e', null], stacks: [['a', 'c'], ['d', 'b'], ['e'], []] });
  assert.deepEqual(add(pick(p, 0, 'c'), 1, 'c'), {
    slots: ['b', 'c', 'e', null], stacks: [['a', 'b'], ['d', 'c'], ['e'], []],
  });
  assert.deepEqual(add(p, 2, 'a'), { slots: ['b', 'd', 'a', null], stacks: [['b', 'c'], ['d'], ['e', 'a'], []] });
  assert.deepEqual(add(p, 3, 'd'), { slots: ['b', null, 'e', 'd'], stacks: [['a', 'b', 'c'], [], ['e'], ['d']] });
});

test('close selects the following tab at the start and middle, then the previous tab at the end', () => {
  const p = add(add(fromSlots(['a']), 0, 'b'), 0, 'c');
  assert.deepEqual(close(pick(p, 0, 'a'), 'a'), { slots: ['b', null, null, null], stacks: [['b', 'c'], [], [], []] });
  assert.deepEqual(close(pick(p, 0, 'b'), 'b'), { slots: ['c', null, null, null], stacks: [['a', 'c'], [], [], []] });
  assert.deepEqual(close(p, 'c'), { slots: ['b', null, null, null], stacks: [['a', 'b'], [], [], []] });
  assert.deepEqual(close(p, 'a'), { slots: ['c', null, null, null], stacks: [['b', 'c'], [], [], []] });
  assert.deepEqual(close(p, 'd'), p);
  assert.deepEqual(close(fromSlots([null, null, null, 'd']), 'd'), fromSlots([]));
});

test('changeLayout shrinks 4 to 1, merging removed windows in order without changing the kept tab', () => {
  const p: Panes = {
    slots: ['a', 'd', 'e', 'g'],
    stacks: [['a', 'b'], ['c', 'd'], ['e'], ['f', 'g']],
  };
  assert.deepEqual(changeLayout(p, 1, ['h']), {
    slots: ['a', null, null, null], stacks: [['a', 'b', 'c', 'd', 'e', 'f', 'g'], [], [], []],
  });
  assert.deepEqual(changeLayout(p, 3, []), {
    slots: ['a', 'd', null, 'e'], stacks: [['a', 'b'], ['c', 'd'], [], ['e', 'f', 'g']],
  });
});

test('changeLayout grows 1 to 4 with unused open ids in their given order', () => {
  const p = pick(add(fromSlots(['a']), 0, 'b'), 0, 'a');
  const open = ['b', 'e', 'e', 'd', 'c'];
  assert.deepEqual(changeLayout(p, 2, open), { slots: ['a', 'e', null, null], stacks: [['a', 'b'], ['e'], [], []] });
  assert.deepEqual(changeLayout(p, 3, open), { slots: ['a', 'e', null, 'd'], stacks: [['a', 'b'], ['e'], [], ['d']] });
  assert.deepEqual(changeLayout(p, 4, open), { slots: ['a', 'e', 'd', 'c'], stacks: [['a', 'b'], ['e'], ['d'], ['c']] });
});

test('changeLayout grows 1 to 4 without spares by taking the last non-visible tabs', () => {
  const p: Panes = { slots: ['d', null, null, null], stacks: [['a', 'b', 'c', 'd'], [], [], []] };
  assert.deepEqual(changeLayout(p, 4, ['a', 'd']), {
    slots: ['d', 'c', 'b', 'a'], stacks: [['d'], ['c'], ['b'], ['a']],
  });
});

test('changeLayout chooses the largest stack each time, breaks ties in pane order and stops when full of singletons', () => {
  const p: Panes = {
    slots: [null, 'a', 'd', null], stacks: [[], ['a', 'b'], ['c', 'd', 'e'], []],
  };
  assert.deepEqual(changeLayout(p, 4, []), {
    slots: ['a', 'd', 'e', 'b'], stacks: [['a'], ['c', 'd'], ['e'], ['b']],
  });
  assert.deepEqual(changeLayout(fromSlots(['a']), 4, ['b']), fromSlots(['a', 'b']));
  assert.deepEqual(changeLayout(fromSlots([]), 4, ['a']), fromSlots(['a']));
  assert.deepEqual(changeLayout(fromSlots([]), 4, []), fromSlots([]));
});

test('pane operations return independent arrays and round-trip through normalize', () => {
  const p = add(fromSlots(['a', 'b']), 1, 'c');
  Object.freeze(p);
  Object.freeze(p.slots);
  Object.freeze(p.stacks);
  p.stacks.forEach(Object.freeze);
  const results = [
    normalize(p), pick(p, 1, 'b'), pick(p, 1, 'a'), add(p, 0, 'b'),
    close(p, 'c'), close(p, 'd'), changeLayout(p, 1, []), changeLayout(p, 2, []), changeLayout(p, 4, ['d']),
  ];
  for (const next of results) {
    assert.notEqual(next, p);
    assert.notEqual(next.slots, p.slots);
    assert.notEqual(next.stacks, p.stacks);
    for (const stack of next.stacks) assert.ok(!p.stacks.includes(stack));
    assert.deepEqual(normalize(next), next);
  }
  assert.deepEqual(p, { slots: ['a', 'c', null, null], stacks: [['a'], ['b', 'c'], [], []] });
});

test('focusTracks: four windows, each quadrant', () => {
  const slots: Slots = ['a', 'b', 'c', 'd'];
  const near = (id: string, x: number, y: number) => {
    const t = focusTracks(slots, id);
    assert.ok(Math.abs(t.x - x) < 1e-9 && Math.abs(t.y - y) < 1e-9, `${id}: ${t.x} ${t.y}`);
  };
  near('a', 0.66, 0.68);
  near('b', 0.34, 0.68);
  near('c', 0.66, 0.32);
  near('d', 0.34, 0.32);
});

test('focusTracks: a window that spans an axis leaves it even', () => {
  const x = (slots: Slots, id: string) => { const t = focusTracks(slots, id); return [t.x, t.y].map((v) => +v.toFixed(2)); };
  assert.deepEqual(x(['a', 'b', null, null], 'a'), [0.66, 0.5], 'side by side, left');
  assert.deepEqual(x(['a', 'b', null, null], 'b'), [0.34, 0.5], 'side by side, right');
  assert.deepEqual(x(['a', null, 'c', null], 'a'), [0.5, 0.68], 'stacked, top');
  assert.deepEqual(x(['a', null, 'c', null], 'c'), [0.5, 0.32], 'stacked, bottom');
  assert.deepEqual(x(['a', 'b', null, 'd'], 'a'), [0.66, 0.5], 'one tall and two: the tall one');
  assert.deepEqual(x(['a', 'b', null, 'd'], 'b'), [0.34, 0.68], 'one tall and two: top right');
  assert.deepEqual(x(['a', 'b', null, 'd'], 'd'), [0.34, 0.32], 'one tall and two: bottom right');
});

test('focusTracks: a lone window, or one that is not shown, changes nothing', () => {
  assert.deepEqual(focusTracks(['a', null, null, null], 'a'), { x: 0.5, y: 0.5 });
  assert.deepEqual(focusTracks(['a', 'b', null, null], 'z'), { x: 0.5, y: 0.5 });
});

test('tabMoves: only tabs of a window that stays', () => {
  const two: Panes = { slots: ['a', 'x', null, null], stacks: [['a', 'b'], ['x'], [], []] };
  const none = { opened: [], closed: [] };
  assert.deepEqual(tabMoves(two, two), none);
  assert.deepEqual(tabMoves(two, add(two, 0, 'c')), { opened: ['c'], closed: [] });
  assert.deepEqual(tabMoves(two, close(two, 'a')), { opened: [], closed: [{ id: 'a', q: 0, at: 0 }] });
  assert.deepEqual(tabMoves(two, add(two, 1, 'b')), { opened: ['b'], closed: [{ id: 'b', q: 0, at: 1 }] }, 'moved across');
  assert.deepEqual(tabMoves(fromSlots(['a']), fromSlots(['z'])), none, 'a blank session replaced');
  assert.deepEqual(tabMoves(two, closeWindow(two, 1)), none, 'fewer windows');
});

test('joins: Continue on another agent opens in the window of the session it continues', () => {
  const p: Panes = { slots: ['a', 'c', null, null], stacks: [['a', 'b'], ['c'], [], []] };
  const land = (id: string, was: string, from?: string, known?: Set<string>) => follow(p, id, joins(p, id, was, from), known);
  assert.deepEqual(land('n', 'c', 'a'), { slots: ['n', 'c', null, null], stacks: [['a', 'b', 'n'], ['c'], [], []] }, 'you moved to another window meanwhile');
  assert.deepEqual(land('n', 'c', 'b').stacks, [['a', 'b', 'n'], ['c'], [], []], 'from a tab behind');
  assert.deepEqual(land('n', 'c', 'z').stacks, [['a', 'b'], ['c', 'n'], [], []], 'from a session in no window');
  assert.deepEqual(land('n', 'c').stacks, [['a', 'b'], ['c', 'n'], [], []], 'an ordinary new session');
  assert.deepEqual(land('b', 'c', 'c').slots, ['b', 'c', null, null], 'already a tab: shown where it is');
  assert.deepEqual(land('n', 'c', 'a', new Set(['b', 'c', 'n'])).stacks, [['n', 'b'], ['c'], [], []], 'the first one closed: its place');
});
