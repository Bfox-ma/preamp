import assert from 'node:assert/strict';
import { test } from 'node:test';
import { add, changeLayout, close, find, fromSlots, meters, normalize, packSlots, paneDrop, pick, quadArea, slotCells, tidySlots, visible } from '../src/core/panes';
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

test('tidySlots drops rejected, repeated and falsy ids while keeping occupied quadrants', () => {
  const slots = [null, 'a', 'b', 'a'];
  assert.deepEqual(tidySlots(slots, () => true), [null, 'a', 'b', null]);
  assert.deepEqual(tidySlots(slots, (id) => id !== 'b'), ['a', null, null, null]);
  assert.deepEqual(tidySlots(slots, () => false), [null, null, null, null]);
  assert.deepEqual(tidySlots(['', null, null, 'b'], () => true), ['b', null, null, null]);
  assert.deepEqual(slots, [null, 'a', 'b', 'a']);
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

test('paneDrop gives solo replacement and split previews', () => {
  const slots = [null, null, 'a', null];
  assert.deepEqual(paneDrop(slots, 'b', 'here', nameOf), {
    slots: ['b', null, null, null], area: { r0: 1, r1: 4, c0: 1, c1: 2 }, label: 'Open here', key: 'here',
  });
  assert.deepEqual(paneDrop(slots, 'b', 'right', nameOf), {
    slots: ['a', 'b', null, null], area: quadArea([1, 3]), label: 'Split right', key: 'right',
  });
  assert.deepEqual(paneDrop(slots, 'b', 'below', nameOf), {
    slots: ['a', null, 'b', null], area: quadArea([2, 3]), label: 'Split below', key: 'below',
  });
  assert.equal(paneDrop(slots, 'a', 'right', nameOf), undefined);
  assert.equal(paneDrop(packSlots([]), 'a', 'here', nameOf), undefined);
  assert.equal(paneDrop(packSlots(['a', 'b']), 'c', 'here', nameOf), undefined);
});

test('paneDrop swaps or replaces an anchored pane and previews its full span', () => {
  const slots = ['a', 'b', null, null];
  assert.deepEqual(paneDrop(slots, 'a', 1, nameOf), {
    slots: ['b', 'a', null, null], area: quadArea([1, 3]), label: 'Swap with B', key: '1',
  });
  assert.deepEqual(paneDrop(slots, 'c', 1, nameOf), {
    slots: ['a', 'c', null, null], area: quadArea([1, 3]), label: 'Replace B', key: '1',
  });
  assert.equal(paneDrop(slots, 'b', 3, nameOf), undefined);
  assert.equal(paneDrop(slots, 'c', 4, nameOf), undefined);
  assert.deepEqual(paneDrop(packSlots(['a']), 'b', 3, nameOf), {
    slots: ['a', null, null, 'b'], area: quadArea([3]), label: 'Add right of A', key: '3',
  });
  assert.deepEqual(slots, ['a', 'b', null, null]);
});

test('paneDrop adds or moves into an empty quadrant and previews only that quadrant', () => {
  const slots = ['a', 'b', null, null];
  assert.deepEqual(paneDrop(slots, 'c', 2, nameOf), {
    slots: ['a', 'b', 'c', null], area: quadArea([2]), label: 'Add below A', key: '2',
  });
  assert.deepEqual(paneDrop(slots, 'a', 3, nameOf), {
    slots: [null, 'b', null, 'a'], area: quadArea([3]), label: 'Move below B', key: '3',
  });
  assert.equal(paneDrop([null, 'a', null, 'b'], 'c', 0, nameOf)?.label, 'Add left of A');
  assert.equal(paneDrop([null, null, 'a', 'b'], 'c', 0, nameOf)?.label, 'Add above A');
  assert.equal(paneDrop(['a', null, 'b', null], 'c', 1, nameOf)?.label, 'Add right of A');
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
