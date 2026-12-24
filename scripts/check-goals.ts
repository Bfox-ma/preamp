// Goals (src/main/goals.ts, orchestrate.ts, team.ts) on fake sessions in a real git repo: the brief, verify before the
// Lead is woken, rounds, the sign-off gate on real worktrees, the merge dry run, the plan, a question, tweaks.
// Zero tokens: npx tsx --experimental-test-module-mocks --test scripts/check-goals.ts
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, mock, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const src = (p: string) => pathToFileURL(resolve('src', p)).href;
type Any = any;
const lanes: Any[] = [];
const calls: Record<string, Any> = {};
const toasts: string[] = [];
const byId = (id: string) => lanes.find((l) => l.id === id);
const box = mkdtempSync(join(tmpdir(), 'goals-'));
const root = join(box, 'repo');
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const exec = (cmd: string, args: string[], o: Any = {}) => new Promise<string>((res, rej) => execFile(cmd, args, { ...o, encoding: 'utf8' }, (e, out) => (e ? rej(Object.assign(e, { stdout: out })) : res(String(out)))));
const m = (p: string, namedExports: Any) => mock.module(src(p), { namedExports });
const nothing = () => undefined;
const statusOf = (l: Any) => (l.session.state.busy ? 'working' : l.session.state.pending ? 'waiting' : 'done');
mock.module('electron', { namedExports: { app: { getPath: () => box } } });
m('main/index.ts', { alertGoal: (_l: Any, k: string, b: string) => toasts.push(`${k}: ${b}`), addLane: nothing, askSession: nothing, byId, DEMO: false, SNAPSHOT: undefined, engineOf: () => 'claude', GIT_ENV: process.env, gitRun: nothing, laneName: (l: Any) => l.name, lanes, push() {}, refreshGit: async (l: Any) => void (l.meta.worktree && (l.meta.worktree.ahead = Number(git(l.meta.cwd, 'rev-list', '--count', 'main..HEAD')))), repoRootOf: () => root, save() {}, statusOf, summary: nothing });
m('main/ipc-files.ts', { gitAt: (cwd: string) => (a: string[]) => exec('git', a, { cwd }) });
m('main/ipc-servers.ts', { notice() {} });
m('main/ipc.ts', { handle: (k: string, f: never) => (calls[k] = f), on: (k: string, f: never) => (calls[k] = f) });
m('main/exec.ts', { execOff: exec });
m('main/ports.ts', { laterWriter: () => ({ schedule() {}, flush() {} }) });
m('main/codexAccount.ts', { CODEX_ID: 'codex' });
m('main/agyAccount.ts', { AGY_ID: 'agy' });
m('main/ipc-worktrees.ts', { gitWrite: nothing });
m('main/accounts.ts', { listAccounts: () => ({ accounts: [] }) });
m('main/ipc-review.ts', { claudeAccountFor: nothing, claudeEnvFor: nothing });
m('main/agenttools.ts', {
  projectCheckRun: async (l: Any, _r: string, cmd: string) => {
    const [{ runCheck }, { workKey }] = await Promise.all([import(src('main/projectsetup.ts')), import(src('main/goals.ts'))]);
    const { key } = await workKey(l);
    const r = await runCheck(l.meta.cwd, cmd, 60_000);
    l.checked = { key, cmd, ok: r.ok, at: r.at, ms: r.ms };
    return r;
  },
});

const lane = (id: string, wt?: string): Any => {
  const l: Any = { id, name: id, finishedAt: 1, touchedAt: new Map(), sent: [], notes: [], told: [], meta: { cwd: wt ?? root, root: wt ?? root, branch: 'main', ...(wt && { worktree: { repo: root, branch: `wt/${id}`, into: 'main', ahead: 0, behind: 0, merged: false } }) } };
  const state: Any = { busy: false, entries: [{ kind: 'user', text: 'x' }, { kind: 'assistant', at: new Date(), text: `reply of ${id}` }], queue: [], touched: [], agents: [], tasks: [] };
  l.session = { state, send: async (t: string) => void l.sent.push(t), note: (t: string) => l.notes.push(t), tellClaude: (t: string) => l.told.push(t), callProgress() {}, interrupt() {}, unqueue: (i: number) => state.queue.splice(i, 1), cancelAutoContinue() {}, runningInBackground: () => 0 };
  return l;
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => unknown) => { for (let i = 0; i < 150 && !f(); i++) await wait(200); assert.ok(f(), `timed out: ${f}`); };

mkdirSync(root);
git(root, 'init', '-b', 'main');
writeFileSync(join(root, 'a.txt'), 'one\n');
writeFileSync(join(root, 'check.js'), "process.exit(require('fs').existsSync('bad.txt') ? (console.log('bad.txt is here'), 1) : 0)");
mkdirSync(join(root, '.claude'));
writeFileSync(join(root, '.claude', 'project.json'), JSON.stringify({ check: 'node check.js', standards: ['Small files'] }));
git(root, 'add', '.');
git(root, 'commit', '-m', 'first');
const trees = ['w1', 'w2'].map((n) => join(box, n));
trees.forEach((t, i) => git(root, 'worktree', 'add', '-b', `wt/w${i + 1}`, t));
after(() => rmSync(box, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

test('goals', { timeout: 240_000 }, async (t) => {
  const goals = await import(src('main/goals.ts'));
  const orch = await import(src('main/orchestrate.ts'));
  const [lead, w1, w2] = [lane('lead'), lane('w1', trees[0]), lane('w2', trees[1])];
  lanes.push(lead, w1);
  w1.orchestratorId = 'lead';
  const goal = () => goals.goalOf(lead);
  const last = (l: Any) => l.sent.at(-1) ?? '';
  const turn = async (w: Any) => {
    w.finishedAt = Date.now();
    w.pendingTurn = undefined; // as the turn's start does
    w.session.state.touched = ['x'];
    await orch.verifyAfterTurn(w);
  };
  const complete = (o: Any = {}) => goals.goalTool(lead, { kind: 'goal', op: 'complete', summary: 'Done', criteria: [{ index: 1, status: 'met', evidence: 'a.txt' }], reviewedFiles: ['a.txt'], caughtAndFixed: ['bad.txt'], ...o });

  await t.test('without a goal the tools say so', async () => assert.match((await complete()).text, /No goal is set/));
  await t.test('starting one: the brief, orchestration without asking, the worker verified and watched', async () => {
    assert.match(await calls.startGoal('w1', { objective: 'x', criteria: ['y'] }), /worker cannot lead/);
    assert.equal(await calls.startGoal('lead', { objective: 'Change a', criteria: ['a is changed'], requireCheck: true }), undefined);
    assert.match(last(lead), /^\[Goal\] Change a[\s\S]*- Small files/);
    assert.equal(lead.allowOrchestration, true);
    assert.ok(w1.verify?.always && lead.watches.has('w1'));
  });
  await t.test('a failing check goes back to the worker and does not wake the Lead', async () => {
    const n = lead.sent.length;
    writeFileSync(join(trees[0], 'a.txt'), 'two\n');
    writeFileSync(join(trees[0], 'bad.txt'), 'x');
    assert.equal(orch.willVerify(w1), true);
    await turn(w1);
    assert.match(last(w1), /bad\.txt is here/);
    await wait(1800);
    assert.equal(lead.sent.length, n);
  });
  await t.test('a green one wakes the Lead with the result, the goal and how to review', async () => {
    const n = lead.sent.length;
    rmSync(join(trees[0], 'bad.txt'));
    await turn(w1);
    await until(() => lead.sent.length > n);
    assert.match(last(lead), /<goal-state>[\s\S]*Check `node check\.js`: passed[\s\S]*Review w1 now/);
  });
  await t.test('one round per turn sent back, however it is said', async () => {
    assert.equal(goals.goalMessaged(lead, w1), undefined);
    await goals.goalTool(lead, { kind: 'goal', op: 'update', review: { worker: 'w1', verdict: 'revise', summary: 'No test' } });
    assert.equal(goal().rounds, 1);
    assert.equal(goal().reviews.length, 1);
  });
  await t.test('the gate: committed, looked at, then signed off with its branch', async () => {
    assert.match((await complete()).text, /Uncommitted changes/);
    git(trees[0], 'commit', '-am', 'a');
    w1.inspectedKey = undefined;
    assert.match((await complete()).text, /latest changes of w1/);
    await goals.recordWorkerInspected(lead, w1);
    writeFileSync(join(trees[0], 'a.txt'), 'three\n');
    git(trees[0], 'commit', '-am', 'b');
    assert.match((await complete()).text, /latest changes of w1/, 'an edit after the look');
    await goals.recordWorkerInspected(lead, w1);
    assert.match((await complete({ reviewedFiles: [] })).text, /reviewed_files/);
    const r = await complete();
    assert.equal(r.ok, true, r.text);
    assert.equal(goal().status, 'ready');
    assert.deepEqual(goal().deliverable.branches.map((b: Any) => [b.branch, b.ahead]), [['wt/w1', 2]]);
    assert.equal(goal().deliverable.check.ok, true);
    assert.equal(lead.allowOrchestration, undefined, 'the permission ends with the goal');
    assert.equal(w1.verify, undefined);
    assert.deepEqual(toasts, ['ready: Change a']);
  });
  await t.test('tweaks: one more criterion, active again', () => {
    assert.equal(calls.replyGoal(goal().id, 'Also b'), undefined);
    assert.equal(goal().status, 'active');
    assert.equal(goal().criteria.length, 2);
    assert.match(last(lead), /asks for tweaks:\n\nAlso b/);
  });
  await t.test('a sign-off with a failing check says why', async () => {
    writeFileSync(join(trees[0], 'bad.txt'), 'x');
    git(trees[0], 'add', '.');
    git(trees[0], 'commit', '-m', 'bad');
    await goals.recordWorkerInspected(lead, w1);
    assert.match((await complete({ criteria: [1, 2].map((index) => ({ index, status: 'met', evidence: 'a' })) })).text, /has not passed[\s\S]*bad\.txt is here/);
  });
  await t.test('two branches that each merge but not together', async () => {
    writeFileSync(join(trees[1], 'a.txt'), 'other\n');
    git(trees[1], 'commit', '-am', 'c');
    const before = git(root, 'for-each-ref') + git(root, 'status', '--porcelain');
    assert.deepEqual(await goals.mergeDryRun(root, 'main', ['wt/w2']), []);
    const bad = await goals.mergeDryRun(root, 'main', ['wt/w1', 'wt/w2']);
    assert.equal(bad.length, 1);
    assert.match(bad[0], /wt\/w2 into main after the other branches \(conflicts in a\.txt\)/);
    assert.equal(git(root, 'for-each-ref') + git(root, 'status', '--porcelain'), before, 'nothing changed');
    void w2;
  });
  await t.test('a question holds the team; typing in the Lead answers it', async () => {
    assert.equal((await goals.goalTool(lead, { kind: 'goal', op: 'escalate', question: 'A or B?', options: ['A', 'B'] })).ok, true);
    assert.equal(lead.watchPaused, true);
    assert.match(goals.spawnRefusal(lead), /not answered/);
    goals.goalAnswered(lead, '/compact');
    assert.equal(goal().status, 'escalated');
    goals.goalAnswered(lead, 'A');
    assert.equal(goal().status, 'active');
    calls.dismissGoal(goal().id);
    assert.equal(goal(), undefined);
  });
  await t.test('the plan first: nothing starts until it is approved', async () => {
    await calls.startGoal('lead', { objective: 'Two', criteria: ['x'], planGate: true });
    assert.match(goals.spawnRefusal(lead), /propose_goal_plan/);
    await goals.goalTool(lead, { kind: 'goal', op: 'plan', plan: 'First this' });
    assert.equal(goal().status, 'waiting_plan');
    assert.match(goals.spawnRefusal(lead), /waits for approval/);
    assert.equal(calls.approveGoalPlan(goal().id, 'Keep it small'), undefined);
    assert.match(last(lead), /Plan approved[\s\S]*Keep it small/);
    assert.equal(goals.spawnRefusal(lead), undefined);
    assert.equal(!!lead.watchPaused, false);
  });
});
