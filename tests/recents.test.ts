import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asOpened, closedRoom, closedWhen, historyWhen, laneOrderOf, monogram, openOrder, reopenMoves, sidebarModel, type SidebarInput } from '../src/core/recents';

type Open = SidebarInput['open'][number];
type Past = SidebarInput['past'][number];
const lane = (id: string, openedAt: number, fields: Partial<Open> = {}): Open => ({ id, folder: '', openedAt, ...fields });
const past = (id: string, modified: number, fields: Partial<Past> = {}): Past => ({ id, title: id, modified, ...fields });
const ids = (rows: readonly { id: string }[]) => rows.map(({ id }) => id);
const model = (input: Partial<SidebarInput> = {}) => sidebarModel({ open: [], past: [], projects: [], ...input });

test('empty input', () => {
  assert.deepEqual(model(), { open: [], closed: [], earlier: 0, projects: [], loose: [] });
});

test('pins keep their order and workers follow their orchestrator within the same pin partition', () => {
  const open = [lane('w', 9, { orchestratorId: 'a' }), lane('p', 2, { pinned: true }), lane('b', 3),
    lane('q', 10, { pinned: true }), lane('a', 1), lane('x', 4, { orchestratorId: 'p' }),
    lane('v', 2, { orchestratorId: 'a' }), lane('y', 5, { pinned: true, orchestratorId: 'p' })];
  assert.deepEqual(model({ open }).open, ['p', 'y', 'q', 'x', 'b', 'a', 'w', 'v']);
  assert.deepEqual(ids(open), ['w', 'p', 'b', 'q', 'a', 'x', 'v', 'y']);
});

test('status and activity do not reorder sessions, and opening-time ties keep input order', () => {
  const open = [lane('a', 1), lane('b', 2), lane('c', 2)].map((session) => ({ ...session, status: 'idle', startedAt: 0 }));
  const updated = open.map((session) => session.id === 'a' ? { ...session, status: 'working', startedAt: 100 } : session);
  assert.deepEqual(model({ open }).open, ['b', 'c', 'a']);
  assert.deepEqual(model({ open: updated }).open, ['b', 'c', 'a']);
});

test('closed excludes open and archived conversations even when fewer than the limit remain', () => {
  const open = [lane('a', 1, { conversationId: 'b' })];
  const rows = [past('b', 4), past('c', 3, { archived: true }), past('a', 2), past('d', 1)];
  assert.deepEqual(model({ open, past: rows }), {
    open: ['a'], closed: [rows[2], rows[3]], earlier: 0, projects: [], loose: [],
  });
});

test('closed defaults to four and earlier counts the eligible remainder', () => {
  const rows = [past('a', 1), past('b', 4), past('c', 2), past('d', 5), past('e', 3), past('f', 6)];
  const result = model({ past: rows });
  assert.deepEqual(ids(result.closed), ['f', 'd', 'b', 'e']);
  assert.equal(result.earlier, 2);
  assert.deepEqual(ids(result.loose), ['c', 'a']);
});

test('a session closed just now is first, however old its last turn', () => {
  const rows = [past('a', 5), past('b', 9), past('c', 1, { closedAt: 20 }), past('d', 8, { closedAt: 7 })];
  assert.deepEqual(ids(model({ past: rows }).closed), ['c', 'b', 'd', 'a']);
});

test('project history uses the closest folder with Windows normalization and path boundaries', () => {
  const projects = [
    { id: 'a', name: 'Alpha', folders: ['C:/dev/alpha'] },
    { id: 'b', name: 'Beta', folders: ['C:\\Dev\\Alpha\\Beta\\'] },
    { id: 'c', name: 'Empty', folders: [] },
  ];
  const open = [lane('x', 1, { projectId: 'a', folder: 'C:/dev/alpha/beta' }), lane('y', 2, { folder: 'C:/dev/alpha' })];
  const result = model({ projects, open, options: { closedShown: 0 }, past: [
    past('a1', 2, { cwd: 'c:\\DEV\\alpha\\src' }), past('b1', 3, { cwd: 'c:/DEV/alpha/bETA/lib' }),
    past('a2', 4, { cwd: 'C:/dev/alpha/' }), past('x1', 5, { cwd: 'C:/dev/alphabet' }), past('x2', 6),
  ] });
  assert.deepEqual(result.projects.map(({ id, name, openCount, history }) => [id, name, openCount, ids(history)]), [
    ['a', 'Alpha', 1, ['a2', 'a1']], ['b', 'Beta', 0, ['b1']], ['c', 'Empty', 0, []],
  ]);
  assert.equal(result.earlier, 5);
  assert.deepEqual(ids(result.loose), ['x2', 'x1']);
});

test('the default session folder itself is unsorted', () => {
  const result = model({
    defaultFolder: 'C:/dev/default', options: { closedShown: 0 },
    projects: [{ id: 'a', name: 'Alpha', folders: ['C:/dev/default'] }],
    past: [past('a', 2, { cwd: 'c:\\DEV\\default\\' }), past('b', 1, { cwd: 'C:/dev/default/alpha' })],
  });
  assert.deepEqual(ids(result.loose), ['a']);
  assert.deepEqual(ids(result.projects[0].history), ['b']);
});

test('no conversation id occurs across open, closed, project history or loose', () => {
  const open = [lane('x', 1, { conversationId: 'a' })];
  const rows = [past('a', 9), past('a', 8, { cwd: 'C:/dev/alpha' }), past('b', 7, { cwd: 'C:/dev/alpha' }),
    past('b', 6), past('c', 5, { cwd: 'C:/dev/alpha' }), past('c', 4), past('d', 3), past('e', 10, { archived: true })];
  const result = model({ open, past: rows, options: { closedShown: 1 }, projects: [{ id: 'p', name: 'Alpha', folders: ['C:/dev/alpha'] }] });
  const visible = [open[0].conversationId, ...ids(result.closed), ...result.projects.flatMap(({ history }) => ids(history)), ...ids(result.loose)];
  assert.deepEqual(visible, ['a', 'b', 'c', 'd']);
  assert.equal(new Set(visible).size, visible.length);
  assert.equal(result.earlier, 2);
});

test('reopening from closed promotes the newest remaining row and preserves the pin boundary', () => {
  const result = model({
    open: [lane('x', 1), lane('y', 2, { pinned: true })], options: { closedShown: 1 },
    projects: [{ id: 'p', name: 'Alpha', folders: ['C:/dev/alpha'] }],
    past: [past('a', 3, { cwd: 'C:/dev/alpha' }), past('b', 2), past('c', 1, { cwd: 'C:/dev/alpha' })],
  });
  const next = reopenMoves(result, 'a', 'z');
  assert.deepEqual(next.open, ['y', 'z', 'x']);
  assert.deepEqual(ids(next.closed), ['b']);
  assert.equal(next.earlier, 1);
  assert.deepEqual(ids(next.projects[0].history), ['c']);
  assert.equal(next.projects[0].openCount, 1);
  assert.deepEqual(next.loose, []);
  assert.deepEqual(result.open, ['y', 'x']);
  assert.deepEqual(ids(result.closed), ['a']);
  assert.equal(result.projects[0].openCount, 0);
});

test('reopening from history keeps closed full and can be repeated without a fetch', () => {
  const result = model({
    projects: [{ id: 'p', name: 'Alpha', folders: ['C:/dev/alpha'] }], options: { closedShown: 1 },
    past: [past('a', 3), past('b', 2, { cwd: 'C:/dev/alpha' }), past('c', 1)],
  });
  const historyOpened = reopenMoves(result, 'b', 'x');
  assert.deepEqual(historyOpened.open, ['x']);
  assert.deepEqual(ids(historyOpened.closed), ['a']);
  assert.deepEqual(historyOpened.projects[0].history, []);
  assert.equal(historyOpened.projects[0].openCount, 1);
  const recentOpened = reopenMoves(historyOpened, 'a', 'y');
  assert.deepEqual(recentOpened.open, ['y', 'x']);
  assert.deepEqual(ids(recentOpened.closed), ['c']);
  assert.equal(recentOpened.earlier, 0);
  const allOpened = reopenMoves(recentOpened, 'c', 'z');
  assert.deepEqual(allOpened.open, ['z', 'y', 'x']);
  assert.deepEqual(allOpened.closed, []);
  assert.equal(reopenMoves(allOpened, 'a', 'q'), allOpened);
  assert.equal(reopenMoves(result, 'unknown', 'q'), result);
  assert.equal(reopenMoves(historyOpened, 'a', 'x'), historyOpened);
});

test('monogram skips punctuation, handles Unicode digits and keeps one grapheme', () => {
  assert.equal(monogram('  - alpha'), 'A');
  assert.equal(monogram('\u{1F4A1} 7 sessions'), '7');
  assert.equal(monogram('…\u0665'), '\u0665');
  assert.equal(monogram('e\u0301lan'), 'E\u0301');
  assert.equal(monogram('!\u{10428}'), '\u{10400}');
  assert.equal(monogram('ßeta'), 'S');
  assert.equal(monogram(' .?! '), '?');
  assert.equal(monogram(''), '?');
});

test('openOrder: the newest session on top, pinned ones first, workers under the session that started them', () => {
  const lanes = [{ id: 'a' }, { id: 'b', pinned: true }, { id: 'c' }, { id: 'd', pinned: true }, { id: 'w', orchestratorId: 'a' }];
  assert.deepEqual(ids(openOrder(lanes)), ['d', 'b', 'c', 'a', 'w']);
  assert.equal(openOrder(lanes)[3], lanes[0]);
});

test('a dragged order survives the way to main and back', () => {
  const lanes = [{ id: 'a' }, { id: 'b', pinned: true }, { id: 'c' }, { id: 'w', orchestratorId: 'c' }, { id: 'd' }];
  const byId = new Map(lanes.map((l) => [l.id, l]));
  for (const shown of [['b', 'd', 'c', 'w', 'a'], ['b', 'a', 'c', 'w', 'd'], ['b', 'c', 'w', 'a', 'd']]) {
    assert.deepEqual(ids(openOrder(laneOrderOf(shown).map((id) => byId.get(id)!))), shown);
  }
});

test('openOrder is the order sidebarModel draws', () => {
  const lanes = [{ id: 'a', folder: '' }, { id: 'b', folder: '', pinned: true }, { id: 'c', folder: '' }];
  assert.deepEqual(model({ open: asOpened(lanes) }).open, ids(openOrder(lanes)));
});

test('closedWhen and historyWhen', () => {
  const now = new Date(2026, 11, 26, 12, 0).getTime();
  const back = (minutes: number) => now - minutes * 60_000;
  assert.deepEqual([0, 5, 59, 60, 23 * 60, 24 * 60, 5 * 1440, 6 * 1440].map((m) => closedWhen(back(m), now)), ['now', '5m', '59m', '1h', '23h', 'Fri', 'Mon', 'Dec 20']);
  assert.equal(closedWhen(new Date(2025, 10, 3).getTime(), now), 'Nov 3, 2025');
  assert.equal(historyWhen(back(60), now), 'Today');
  assert.equal(historyWhen(back(24 * 60), now), 'Dec 25');
});

test('a short window gives up closed rows first: 4, then 2, then none', () => {
  // 9 open, one of them asking: 92 + 9 * 32 + 14 = 394 before any closed row.
  assert.deepEqual([522, 521, 458, 457, 100].map((h) => closedRoom(h, 9, 1)), [4, 2, 2, 0, 0]);
});
