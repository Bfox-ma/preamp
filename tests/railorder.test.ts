import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canDropBeside, inOrder, movedBeside, sortLanes, validRailSort, workerRows } from '../src/core/railorder';
import type { RailLane, RailSort } from '../src/core/railorder';

const lane = (id: string, o: Partial<RailLane> = {}): RailLane => ({ id, name: id, status: 'idle', unread: false, agents: 0, shells: 0, ...o });
const ids = (l: RailLane[]) => l.map((x) => x.id).join(' ');

test('manual keeps the order whatever the states do', () => {
  const l = [lane('a'), lane('b', { status: 'done' }), lane('c')];
  assert.equal(ids(sortLanes(l)), 'a b c');
  assert.equal(ids(sortLanes(l.map((x) => (x.id === 'c' ? { ...x, status: 'waiting' as const, startedAt: 9 } : x)))), 'a b c');
  assert.equal(ids(l), 'a b c');
});

test('pinned sessions come first in every sort', () => {
  const l = [lane('a', { status: 'waiting', startedAt: 9 }), lane('z', { pinned: true }), lane('b'), lane('y', { pinned: true })];
  for (const s of ['manual', 'recent', 'status', 'name'] as RailSort[]) assert.deepEqual(sortLanes(l, s).slice(0, 2).map((x) => x.id).sort(), ['y', 'z'], s);
  assert.equal(ids(sortLanes(l)), 'z y a b');
  assert.equal(ids(sortLanes(l, 'name')), 'y z a b');
});

test('recent: active now, then the latest start or finish, ties manual', () => {
  const l = [lane('never'), lane('old', { status: 'done', startedAt: 1, finishedAt: 5 }), lane('new', { status: 'done', startedAt: 2, finishedAt: 50 }), lane('run', { status: 'working', startedAt: 3 }), lane('bg', { status: 'done', shells: 1, startedAt: 1, finishedAt: 4 }), lane('never2')];
  assert.equal(ids(sortLanes(l, 'recent')), 'bg run new old never never2');
});

test('status: needs you, working (background too), error, unread, seen, idle', () => {
  const l = [lane('idle'), lane('seen', { status: 'done' }), lane('unread', { status: 'done', unread: true }), lane('err', { status: 'error' }), lane('bg', { status: 'done', agents: 1 }), lane('run', { status: 'working' }), lane('ask', { status: 'waiting' })];
  assert.equal(ids(sortLanes(l, 'status')), 'ask bg run err unread seen idle');
});

test('name ignores case, ties manual', () => {
  const l = [lane('1', { name: 'beta' }), lane('2', { name: 'Alpha' }), lane('3', { name: 'alpha' }), lane('4', { name: 'Gamma' })];
  assert.equal(ids(sortLanes(l, 'name')), '2 3 1 4');
});

test('manual puts workers under their orchestrator, in the same partition only', () => {
  const l = [lane('w1', { orchestratorId: 'boss' }), lane('x'), lane('boss'), lane('y'), lane('w2', { orchestratorId: 'boss' }), lane('lost', { orchestratorId: 'gone' })];
  assert.equal(ids(sortLanes(l)), 'x boss w1 w2 y lost');
  assert.equal(ids(sortLanes(l.map((x) => (x.id === 'boss' ? { ...x, pinned: true } : x)))), 'boss w1 x y w2 lost');
  assert.deepEqual([...workerRows(sortLanes(l))], ['w1', 'w2']);
  assert.deepEqual([...workerRows([lane('x'), lane('w1', { orchestratorId: 'boss' })])], []);
});

test('a drop only shows a line where the session would stay', () => {
  const l = [lane('a', { projectId: 'p' }), lane('b', { projectId: 'q' }), lane('pin', { pinned: true }), lane('boss'), lane('w1', { orchestratorId: 'boss' }), lane('w2', { orchestratorId: 'boss' })];
  assert.equal(canDropBeside(l, 'a', 'b', true), true);
  assert.equal(canDropBeside(l, 'a', 'a', true), false);
  assert.equal(canDropBeside(l, 'a', 'pin', true), false);
  assert.equal(canDropBeside(l, 'w1', 'w2', true), true);
  assert.equal(canDropBeside(l, 'w1', 'boss', true), false);
  assert.equal(canDropBeside(l, 'a', 'w1', true), false);
  assert.equal(canDropBeside(l, 'w1', 'a', true), true); // another project: it leaves its orchestrator
  assert.equal(canDropBeside(l, 'w1', 'a', false), false); // the flat list is one group
});

test('moving and applying an order', () => {
  assert.deepEqual(movedBeside(['a', 'b', 'c'], 'a', 'c', true), ['b', 'c', 'a']);
  assert.deepEqual(movedBeside(['a', 'b', 'c'], 'c', 'a', false), ['c', 'a', 'b']);
  assert.deepEqual(movedBeside(['a', 'b'], 'x', 'a', false), ['a', 'b']);
  assert.equal(ids(inOrder([lane('a'), lane('b'), lane('c'), lane('d')], ['c', 'a', 'gone'])), 'c a b d');
  assert.equal(validRailSort('size'), 'manual');
});
