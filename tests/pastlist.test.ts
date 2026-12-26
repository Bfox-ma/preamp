import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PastList, type PastItem, type PastReply, type ReopenReply } from '../src/core/pastlist';

type Item = PastItem;
const item = (id: string, modified: number, more: Partial<Item> = {}): Item => ({ id, modified, ...more });
/** A main whose answers are given by hand. */
function main() {
  const asked: { others: boolean; answer: (list: Item[], rev: number) => Promise<void> }[] = [];
  const fetch = (others: boolean) =>
    new Promise<PastReply<Item>>((res) =>
      asked.push({ others, answer: async (list, rev) => (res({ list, defaultFolder: 'C:/Dev', rev }), void (await new Promise((r) => setImmediate(r)))) }));
  return { asked, fetch };
}
const ids = (p: PastList<Item>) => p.state.list.map((x) => x.id);

test('the quick answer shows first and keeps the slow agents of the last read', async () => {
  const m = main();
  const p = new PastList<Item>(m.fetch);
  void p.read();
  await m.asked[0].answer([item('a', 1)], 0);
  assert.deepEqual(ids(p), ['a']);
  await m.asked[1].answer([item('a', 1), item('x', 2, { engine: 'codex' })], 0);
  void p.read();
  await m.asked[2].answer([item('b', 3)], 1);
  assert.deepEqual(ids(p), ['b', 'x']);
});

test('a slow answer to an old question changes nothing, and its second question is not asked', async () => {
  const m = main();
  const p = new PastList<Item>(m.fetch);
  void p.read();
  p.changed(1);
  assert.equal(m.asked.length, 2);
  await m.asked[1].answer([item('new', 2)], 1);
  await m.asked[0].answer([item('old', 1)], 0);
  assert.deepEqual(ids(p), ['new']);
  assert.deepEqual(m.asked.map((a) => a.others), [false, false, true]);
});

test('a deletion main announces takes the row away; a revision already read is not read again', async () => {
  const m = main();
  const p = new PastList<Item>(m.fetch);
  void p.read();
  await m.asked[0].answer([item('a', 1), item('b', 2)], 4);
  await m.asked[1].answer([item('a', 1), item('b', 2)], 4);
  p.changed(4);
  assert.equal(m.asked.length, 2);
  p.changed(5);
  await m.asked[2].answer([item('a', 1)], 5);
  assert.deepEqual(ids(p), ['a']);
});

test('a session that closes is dated now, before main has read anything', async () => {
  const m = main();
  const p = new PastList<Item>(m.fetch, () => 900);
  void p.read();
  await m.asked[0].answer([item('a', 1), item('b', 500)], 0);
  p.open([{ id: 'l1', sessionId: 'a' }]);
  p.open([]);
  assert.equal(p.state.list.find((x) => x.id === 'a')?.closedAt, 900);
  assert.equal(p.state.list.find((x) => x.id === 'b')?.closedAt, undefined);
});

test('a conversation that moved to another session did not close', async () => {
  const m = main();
  const p = new PastList<Item>(m.fetch, () => 900);
  void p.read();
  await m.asked[0].answer([item('a', 1)], 0);
  p.open([{ id: 'l1', sessionId: 'a' }]);
  p.open([{ id: 'l2', sessionId: 'a' }]);
  assert.equal(p.state.list[0].closedAt, undefined);
});

const reopening = () => {
  const p = new PastList<Item>(main().fetch);
  let reply!: (r: ReopenReply) => void;
  const done = p.reopen('a', () => new Promise((r) => (reply = r)));
  return { p, done, reply: (r: ReopenReply) => (reply(r), done) };
};

test('a reopened row waits for its own session, however late', async () => {
  const { p, reply } = reopening();
  assert.equal(p.state.opening.length, 1);
  await reply({ ok: true, laneId: 'l7' });
  p.open([{ id: 'l6' }]);
  assert.equal(p.state.opening.length, 1);
  p.open([{ id: 'l6' }, { id: 'l7' }]);
  assert.equal(p.state.opening.length, 0);
});

test('closed before the window ever drew it: no row is left behind, whichever word comes first', async () => {
  const late = reopening();
  late.p.changed(1, 'l7');
  await late.reply({ ok: true, laneId: 'l7' });
  assert.equal(late.p.state.opening.length, 0);
  const early = reopening();
  await early.reply({ ok: true, laneId: 'l7' });
  early.p.changed(1, 'l7');
  assert.equal(early.p.state.opening.length, 0);
});

test('a refusal puts the row back and says why; a second click while it opens does nothing', async () => {
  const { p, reply } = reopening();
  assert.equal(await p.reopen('a', () => assert.fail('asked twice')), undefined);
  assert.deepEqual(await reply({ ok: false, why: 'folder' }), { ok: false, why: 'folder' });
  assert.equal(p.state.opening.length, 0);
  assert.deepEqual(await p.reopen('b', () => Promise.reject(new Error('gone'))), { ok: false, why: 'load' });
});
