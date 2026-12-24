// Teams (src/main/team.ts) on fake sessions: watches wake once and stop at the cap, links, budgets, Stop all.
// Zero tokens: npx tsx --experimental-test-module-mocks --test scripts/check-team.ts
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const src = (p: string) => pathToFileURL(resolve('src', p)).href;
type Any = any;
const lanes: Any[] = [];
const calls: Record<string, Any> = {};
const asked: string[] = [];
let answer: string | undefined;
const byId = (id: string) => lanes.find((l) => l.id === id);
mock.module(src('main/index.ts'), { namedExports: { alertGoal() {}, byId, DEMO: false, SNAPSHOT: undefined, engineOf: () => undefined, laneName: (l: Any) => l.name, lanes, push() {}, save() {}, statusOf: (l: Any) => (l.session.state.busy ? 'working' : 'done') } });
mock.module(src('main/ipc-files.ts'), { namedExports: { gitAt: () => async (a: string[]) => (a[0] === 'log' ? 'abc123\x1fAdd x\x1fnow' : '') } });
mock.module(src('main/ipc-servers.ts'), { namedExports: { notice() {} } });
mock.module(src('main/ipc.ts'), { namedExports: { handle: (k: string, f: never) => (calls[k] = f), on: (k: string, f: never) => (calls[k] = f) } });
mock.module(src('main/goals.ts'), { namedExports: { goalOf: () => undefined, goalPrompted() {}, goalWakeBlock: () => '', moveGoals() {} } });
mock.module(src('main/orchestrate.ts'), { namedExports: { gate: async (_l: Any, what: string) => (asked.push(what), answer), markPending() {} } });

const lane = (id: string): Any => {
  const l: Any = { id, name: id, finishedAt: 1, meta: { cwd: 'C:/r', root: 'C:/r', branch: 'main' }, sent: [], notes: [], told: [], stops: 0 };
  const state: Any = { busy: false, entries: [{ kind: 'assistant', at: new Date(), text: `reply of ${id}` }], queue: [], touched: [] };
  l.session = {
    state, send: async (t: string) => void l.sent.push(t), note: (t: string) => l.notes.push(t), tellClaude: (t: string) => l.told.push(t),
    interrupt: () => (l.stops++, (state.busy = false)), unqueue: (i: number) => state.queue.splice(i, 1), cancelAutoContinue() {}, runningInBackground: () => 0,
  };
  return l;
};
const settle = () => new Promise((r) => setTimeout(r, 1600));
const fresh = (...ids: string[]) => (lanes.splice(0, lanes.length, ...ids.map(lane)), (asked.length = 0), (answer = undefined), lanes as Any[]);

test('teams', async (t) => {
  const team = await import(src('main/team.ts'));
  const done = (l: Any) => (l.finishedAt++, team.watchEvent(l, 'done', `turn:${l.finishedAt}`), team.watchEvent(l, 'done', `turn:${l.finishedAt}`));

  await t.test('a finished turn wakes the observer once, with the reply and commit', async () => {
    const [a, b] = fresh('a', 'b');
    assert.equal((await team.watchTool(a, { kind: 'watch', session: 'b', active: true })).ok, true);
    assert.equal(asked.length, 1);
    done(b);
    await settle();
    assert.equal(a.sent.length, 1);
    assert.match(a.sent[0], /^\[Watching b\][\s\S]*abc123 Add x[\s\S]*reply of b/);
    assert.match((await team.watchTool(b, { kind: 'watch', session: 'a', active: true })).text, /circles/);
  });
  await t.test('quiet for a stopped turn, and for one whose next turn already runs', async () => {
    const [a, b] = fresh('a', 'b');
    team.startWatch(a, b);
    b.stopped = true;
    done(b);
    b.stopped = undefined;
    done(b);
    b.session.state.busy = true;
    await settle();
    assert.equal(a.sent.length, 0);
  });
  await t.test('at the cap: one note, then nothing until you write', async () => {
    const [a, b] = fresh('a', 'b');
    team.startWatch(a, b);
    a.watchWakes = 11;
    for (let i = 0; i < 3; i++) done(b), await settle();
    assert.equal(a.sent.length, 1);
    assert.equal(a.notes.length, 1);
    assert.equal(team.teamEvents().at(-1).kind, 'budget');
    assert.equal(team.teamWire(a).watchPaused, true);
    calls.resumeWatches('a');
    assert.equal(team.teamWire(a).watchWakes, undefined);
    done(b);
    await settle();
    assert.equal(a.sent.length, 2);
    const e = team.teamEvents().at(-1);
    assert.deepEqual([e.kind, e.from, e.to, e.summary, e.tone], ['watch', 'b', 'a', 'Finished its turn', 'ok']);
  });
  await t.test('a refused box links nothing; peers linked by a third join its team', async () => {
    const [a, b, c] = fresh('a', 'b', 'c');
    answer = 'No';
    assert.equal((await team.linkTool(a, { kind: 'link', sessions: ['b', 'c'], mode: 'peers' })).ok, false);
    assert.equal(b.peers, undefined);
    answer = undefined;
    assert.equal((await team.linkTool(a, { kind: 'link', sessions: ['b', 'c'], mode: 'peers' })).ok, true);
    assert.deepEqual([b.peers, c.peers, b.orchestratorId, c.orchestratorId], [['c'], ['b'], 'a', 'a']);
    assert.match(b.told[0], /- c/);
    for (let i = 0; i < 6; i++) assert.equal(team.spendHop(i % 2 ? b : c, i % 2 ? c : b), true);
    assert.equal(team.spendHop(b, c), false);
    team.humanPrompt(a);
    assert.equal(team.spendHop(b, c), true);
    team.noteTool(b, { kind: 'note', action: 'append', content: 'from b' });
    assert.match(team.noteTool(c, { kind: 'note', action: 'read' }).text, /^\[b \u00b7 \d\d:\d\d\]\nfrom b$/);
    assert.equal(team.noteTool(b, { kind: 'note', action: 'set', content: 'x' }).ok, false);
  });
  await t.test('Stop all: the team stops, agents\u2019 queued messages go, yours stays, a watched outsider runs on', async () => {
    const [a, b, c, d] = fresh('a', 'b', 'c', 'd');
    b.orchestratorId = c.orchestratorId = 'a';
    team.startWatch(a, b);
    team.startWatch(a, d);
    for (const l of lanes) l.session.state.busy = true;
    b.session.state.queue.push('[From a] more', 'mine', '[Watching x] y');
    calls.stopTeam('b');
    assert.deepEqual(lanes.map((l) => l.stops), [1, 1, 1, 0]);
    assert.deepEqual(b.session.state.queue, ['mine']);
    d.session.state.busy = false;
    done(b);
    done(d);
    await settle();
    assert.equal(a.sent.length, 0);
    assert.equal(team.spendHop(b, c), false);
  });
  await t.test('Send & watch: sent as from that session, then wakes it', async () => {
    const [a, b] = fresh('a', 'b');
    await calls.sendToSession('a', 'b', 'Look at this', true);
    assert.equal(b.sent[0], '[From a] Look at this');
    assert.deepEqual(team.teamEvents().slice(-2).map((e: Any) => [e.kind, e.fromId, e.toId]), [['link', 'a', 'b'], ['message', 'a', 'b']]);
    for (let i = 0; i < 130; i++) team.recordTeamEvent({ kind: 'note', from: a, summary: String(i) });
    assert.equal(team.teamEvents().length, 60);
    assert.equal(team.teamEvents().at(-1).summary, '129');
    done(b);
    await settle();
    assert.equal(a.sent.length, 1);
  });
});
