import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capClosed, type ClosedRecord, mergeClosed, pruneClosed, readClosed } from '../src/core/closed';

const rec = (closedAt: number, more: Partial<ClosedRecord> = {}): ClosedRecord => ({ closedAt, at: closedAt, ...more });

test('malformed entries are dropped, good ones kept', () => {
  assert.equal(readClosed({ a: 1 }).size, 0);
  assert.equal(readClosed('x').size, 0);
  const m = readClosed([
    ['a', { name: 'Kept', closedAt: 1, at: 1 }],
    ['../../b', { name: 'Path', closedAt: 1, at: 1 }],
    ['c', { name: 'No time' }],
    ['d', { name: { html: 1 }, autoName: '  Auto ', closedAt: 2, at: 2, engine: 'codex', extra: true }],
    ['e', null],
    ['f', { closedAt: 'x', at: 1 }],
    [7, { closedAt: 1, at: 1 }],
    'g',
  ]);
  assert.deepEqual([...m], [['a', { name: 'Kept', closedAt: 1, at: 1 }], ['d', { autoName: 'Auto', closedAt: 2, at: 2, engine: 'codex' }]]);
});

test('the cap keeps those closed last', () => {
  const m = new Map([['a', rec(3)], ['b', rec(1)], ['c', rec(2)]]);
  assert.deepEqual([...capClosed(m, 2).keys()].sort(), ['a', 'c']);
  assert.equal(readClosed(Array.from({ length: 700 }, (_, i) => [`s${i}`, rec(i + 1)])).size, 500);
});

test('two windows: each keeps what the other wrote, the newer record wins', () => {
  const disk = new Map([['a', rec(1, { at: 5, name: 'Renamed there' })], ['b', rec(2)]]);
  const mine = new Map([['a', rec(1, { name: 'Old' })], ['c', rec(3)]]);
  const m = mergeClosed(disk, mine);
  assert.deepEqual([...m.keys()].sort(), ['a', 'b', 'c']);
  assert.equal(m.get('a')?.name, 'Renamed there');
});

test('a deleted transcript takes its record along; another Claude folder takes nothing', () => {
  const m = new Map([['a', rec(1)], ['b', rec(2)], ['x', rec(3, { engine: 'codex' })]]);
  assert.deepEqual([...pruneClosed(m, new Set(['a'])).keys()], ['a', 'x']);
  assert.equal(pruneClosed(m, new Set(['other'])), m);
  assert.equal(pruneClosed(m, new Set(['a', 'b'])), m);
});

test('what this run pruned does not come back from the file', () => {
  const disk = new Map([['a', rec(1)], ['b', rec(2)]]);
  assert.deepEqual([...mergeClosed(disk, new Map([['a', rec(1)]]), new Set(['b'])).keys()], ['a']);
});
