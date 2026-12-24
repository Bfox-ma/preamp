// Goals (src/core/goal.ts): what is read out of a plan, the words the Lead gets, the sign-off gate, rounds and toasts.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/core/goal';

const goal = (o: Partial<g.Goal> = {}): g.Goal => ({
  ...(g.newGoal({ objective: 'Search works', criteria: ['Hits are ranked', 'Empty query says so'] }, { id: 'g1', leadId: 'a', root: 'C:/r', at: 1 }) as g.Goal),
  ...o,
});

describe('extractGoalFromText', () => {
  test('a heading and a numbered list', () => {
    assert.deepEqual(g.extractGoalFromText('Sure.\n\n## Plan: Faster **search**\n\n1. Add an index\n2) Rank `hits`\n   - by date\n'), { objective: 'Faster search', criteria: ['Add an index', 'Rank hits'] });
  });
  test('bullets under prose: the first sentence is the objective; checkboxes and links are cleaned', () => {
    assert.deepEqual(g.extractGoalFromText('Make search fast. It is slow now.\n\n- [ ] Add an index\n* See [the doc](http://x)\n'), { objective: 'Make search fast.'.replace(/\.$/, ''), criteria: ['Add an index', 'See the doc'] });
  });
  test('prose alone has no criteria', () => {
    assert.deepEqual(g.extractGoalFromText('Make search fast. It is slow.'), { objective: 'Make search fast', criteria: [] });
    assert.deepEqual(g.extractGoalFromText(''), { objective: '', criteria: [] });
  });
  test('at most six, each once, and nothing out of a code block', () => {
    const r = g.extractGoalFromText(`# Big\n\n\`\`\`sh\n- not this\n\`\`\`\n${['a', 'a', 'b', 'c', 'd', 'e', 'f', 'g'].map((x) => `- ${x}`).join('\n')}`);
    assert.deepEqual(r.criteria, ['a', 'b', 'c', 'd', 'e', 'f']);
  });
});

describe('newGoal', () => {
  test('needs an objective and a criterion', () => {
    const o = { id: 'x', leadId: 'a', root: 'r', at: 1 };
    assert.match(g.newGoal({ objective: ' ', criteria: ['a'] }, o) as string, /objective/);
    assert.match(g.newGoal({ objective: 'a', criteria: [' '] }, o) as string, /criterion/);
  });
  test('rounds stay within 1 and 6, 3 by default', () => assert.deepEqual([0, 9, 2, undefined, NaN].map(g.clampRounds), [1, 6, 2, 3, 3]));
});

describe('the words', () => {
  const standards = ['Tests for every endpoint'];
  test('goalBriefText: roles, criteria, standards, the check, and the plan step only when asked for', () => {
    const t = g.goalBriefText(goal(), { standards, check: 'npm test' });
    assert.match(t, /^\[Goal\] Search works\n/);
    for (const want of [/user is the Director, you are the engineering manager/, /1\. Hits are ranked\n2\. Empty/, /- Tests for every endpoint/, /`npm test` passing on the final code/, /At most 3 revision rounds/, /Never merge or push/]) assert.match(t, want);
    assert.doesNotMatch(t, /propose_goal_plan/);
    assert.match(g.goalBriefText(goal({ planGate: true }), { standards: [] }), /propose_goal_plan once/);
    assert.doesNotMatch(g.goalBriefText(goal({ requireCheck: false }), { standards: [], check: 'npm test' }), /npm test/);
  });
  test('goalStateHeader: status, evidence, the check result; and it is cut from what the chat shows', () => {
    const h = g.goalStateHeader(goal({ rounds: 2, criteria: [{ text: 'A', status: 'met', evidence: 'a.ts' }] }), { standards, check: { cmd: 'npm test', ok: false } });
    assert.match(h, /^<goal-state>\n.*round 2\/3/);
    assert.match(h, /1\. \[met\] A \(a\.ts\)/);
    assert.match(h, /`npm test`: FAILED/);
    assert.match(h, /<\/goal-state>$/);
    assert.equal(g.withoutGoalState(`Hello\n\n${h}\n${g.goalReviewWakeNote(goal(), 'W', standards)}`), 'Hello');
  });
  test('goalReviewWakeNote: a skeptical inspection, and the cap once it is reached', () => {
    const t = g.goalReviewWakeNote(goal(), 'Builder', standards);
    assert.match(t, /inspect "Builder"/);
    assert.match(t, /each of the 2 criteria and the standard/);
    assert.doesNotMatch(t, /no more rounds/);
    assert.match(g.goalReviewWakeNote(goal({ rounds: 3 }), 'Builder', []), /3 of 3: no more rounds[\s\S]*escalate_goal/);
  });
});

test('withCriteria: by number from 1; a wrong number changes nothing', () => {
  const x = goal();
  assert.match(g.withCriteria(x, [{ index: 0, status: 'met' }]) as string, /numbered 1 to 2/);
  const next = g.withCriteria(x, [{ index: 2, status: 'met', evidence: ' b.ts ' }]) as g.GoalCriterion[];
  assert.deepEqual(next[1], { text: 'Empty query says so', status: 'met', evidence: 'b.ts' });
  assert.equal(x.criteria[1].status, 'open');
});

test('countRound: a message and the logged review of one turn are one round, in either order', () => {
  const run = (...by: ('message' | 'review')[]) => by.reduce<{ n: number; s: g.ReviewState }>((a, b) => { const r = g.countRound(a.s, b); return { n: a.n + (r.counts ? 1 : 0), s: r.next }; }, { n: 0, s: 'open' }).n;
  assert.equal(run('message'), 1);
  assert.equal(run('message', 'review'), 1);
  assert.equal(run('review', 'message'), 1);
  assert.equal(run('message', 'message', 'review'), 1);
  assert.equal(g.countRound(undefined, 'message').counts, false, 'a follow-up before it finished anything is no round');
});

describe('validateCompletion', () => {
  const met = () => goal({ criteria: [{ text: 'A', status: 'met', evidence: 'a.ts' }] });
  const ok: g.CompletionCheck = { checkRequired: true, checkFreshOk: true, activeWorkers: [], dirtyWorkers: [], mergeConflicts: [], workerEdited: true, inspectedAfterEdit: true, reviewedFiles: ['a.ts'] };
  const no = (o: Partial<g.CompletionCheck>, x = met()) => g.validateCompletion(x, { ...ok, ...o });
  test('passes when everything holds', () => assert.equal(no({}), undefined));
  test('an open or blocked criterion', () => assert.match(no({}, goal({ criteria: [{ text: 'A', status: 'met', evidence: 'a' }, { text: 'B', status: 'blocked' }] }))!, /2 \(blocked\)/));
  test('a criterion without evidence', () => assert.match(no({}, goal({ criteria: [{ text: 'A', status: 'met', evidence: ' ' }] }))!, /No evidence for criterion 1/));
  test('a worker still at it', () => assert.match(no({ activeWorkers: ['Builder (working)'] })!, /Not settled yet: Builder/));
  test('uncommitted changes', () => assert.match(no({ dirtyWorkers: ['Builder'] })!, /Uncommitted changes/));
  test('changes not looked at', () => assert.match(no({ inspectedAfterEdit: false, uninspected: ['Builder'] })!, /latest changes of Builder/));
  test('no reviewed files', () => assert.match(no({ reviewedFiles: [' '] })!, /reviewed_files is empty/));
  test('a branch that does not merge', () => assert.match(no({ mergeConflicts: ['wt/a into main'] })!, /do not merge: wt\/a into main/));
  test('no fresh green check, with its output', () => assert.match(no({ checkFreshOk: false, checkWhy: '2 failing' })!, /has not passed on the final code: 2 failing/));
  test('nothing to inspect when no worker edited, no check when none is required', () => assert.equal(no({ workerEdited: false, inspectedAfterEdit: false, reviewedFiles: [], checkRequired: false, checkFreshOk: false }), undefined));
});

test('doneToast: quiet in a running goal, unless the Lead stopped with nobody to wake it', () => {
  const o = { lead: true, teamBusy: false, saidThisTurn: false };
  assert.equal(g.doneToast(o), 'toast');
  assert.equal(g.doneToast({ ...o, goal: 'active', teamBusy: true }), undefined);
  assert.equal(g.doneToast({ ...o, goal: 'active', lead: false }), undefined);
  assert.equal(g.doneToast({ ...o, goal: 'active' }), 'stalled');
  assert.equal(g.doneToast({ ...o, goal: 'escalated' }), undefined);
  assert.equal(g.doneToast({ ...o, goal: 'ready', saidThisTurn: true }), undefined);
  assert.equal(g.doneToast({ ...o, goal: 'ready' }), 'toast');
});
