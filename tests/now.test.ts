import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffLine, nowSummary, planLine, resultText } from '../src/core/now';

test('empty sections are quiet and have no summary lines', () => {
  assert.deepEqual(nowSummary({}, 0), {
    plan: null, agents: [], agentCount: 0, servers: [], crashed: [], changes: null, needsYou: false, quiet: true,
  });
  assert.equal(nowSummary({ taskList: [], ports: [], files: [] }, 0).quiet, true);
  assert.equal(planLine(null), '');
  assert.equal(diffLine(null), '');
});

test('plan keeps task order and the first in-progress task wins', () => {
  const summary = nowSummary({
    taskList: [
      { id: 'a', subject: 'Read', status: 'completed' },
      { id: 'b', subject: 'Draft', status: 'pending' },
      { id: 'c', subject: 'Edit', activeForm: 'Editing', status: 'in_progress' },
      { id: 'd', subject: 'Test', status: 'in_progress' },
    ],
    todos: [{ content: 'Check', status: 'pending' }],
  }, 0);
  assert.deepEqual(summary.plan, {
    done: 1, total: 4, step: 3, current: 'Editing',
    items: [
      { id: 'a', text: 'Read', state: 'done' },
      { id: 'b', text: 'Draft', state: 'next' },
      { id: 'c', text: 'Editing', state: 'current' },
      { id: 'd', text: 'Test', state: 'next' },
    ],
  });
  assert.equal(planLine(summary.plan), 'Step 3 of 4');
  assert.equal(summary.quiet, false);
});

test('an all-completed task list is still a plan', () => {
  const { plan, quiet } = nowSummary({
    taskList: [{ id: 'a', subject: 'Read', activeForm: 'Reading', status: 'completed' }],
  }, 0);
  assert.deepEqual(plan, {
    done: 1, total: 1, step: null, current: null, items: [{ id: 'a', text: 'Read', state: 'done' }],
  });
  assert.equal(planLine(plan), '1 of 1 complete');
  assert.equal(quiet, false);
});

test('the structured TodoWrite checklist supplies a plan when the task list is empty', () => {
  const { plan } = nowSummary({ taskList: [], todos: [{ content: 'Read', status: 'in_progress' }] }, 0);
  assert.deepEqual(plan, {
    done: 0, total: 1, step: 1, current: 'Read', items: [{ id: '1', text: 'Read', state: 'current' }],
  });
});

test('agents are oldest first and elapsed time excludes gaps between runs', () => {
  const summary = nowSummary({
    agents: [
      { id: 'b', name: 'Plan', description: 'Draft tests', lastTool: 'Reading a.ts', startedAt: 700, status: 'running' },
      { id: 'c', name: 'Explore', description: 'Read docs', startedAt: 0, status: 'done' },
      { id: 'a', name: 'Explore', given: 'Scout', description: 'Find files', summary: 'Two files left', lastTool: 'Reading b.ts', startedAt: 100, runFrom: 900, priorMs: 200, status: 'running' },
    ],
  }, 1000);
  assert.deepEqual(summary.agents, [
    { id: 'a', name: 'Scout', task: 'Find files', step: 'Two files left', ms: 300 },
    { id: 'b', name: 'Plan', task: 'Draft tests', step: 'Reading a.ts', ms: 300 },
  ]);
  assert.equal(summary.agentCount, 2);
  assert.equal(summary.quiet, false);
});

test('an agent with no step yet has only its task', () => {
  const { agents } = nowSummary({ agents: [{ id: 'a', name: 'Explore', description: 'Find files', summary: '', startedAt: 0, status: 'running' }] }, 0);
  assert.deepEqual(agents, [{ id: 'a', name: 'Explore', task: 'Find files', ms: 0 }]);
});

test('a lane count can report active agents without individual rows', () => {
  const summary = nowSummary({ agents: 2 }, 0);
  assert.equal(summary.agentCount, 2);
  assert.deepEqual(summary.agents, []);
  assert.equal(summary.quiet, false);
});

test('live servers and crashes are apart, and only numeric nonzero exits are crashes', () => {
  const { servers, crashed, quiet } = nowSummary({
    servers: [
      { id: 'a', name: 'dev', port: 5170, status: 'exited', code: 1 },
      { id: 'b', name: 'build', port: 5171, status: 'exited', code: 0 },
      { id: 'c', name: 'preview', port: 5172, status: 'starting' },
      { id: 'd', name: 'api', port: 8000, status: 'running', url: 'http://localhost:8000/' },
    ],
    crashed: [
      { server: 'e', name: 'dev', port: 5173, code: null },
      { server: 'f', name: 'dev', port: 5174 },
      { server: 'g', name: 'dev', port: 5175, code: 0 },
      { server: 'h', name: 'api', port: 8001, code: 2 },
    ],
  }, 0);
  assert.deepEqual(servers, [
    { id: 'c', name: 'preview', port: 5172, state: 'starting' },
    { id: 'd', name: 'api', port: 8000, url: 'http://localhost:8000/', state: 'running' },
  ]);
  assert.deepEqual(crashed, [
    { id: 'a', name: 'dev', port: 5170, state: 'crashed' },
    { id: 'h', name: 'api', port: 8001, state: 'crashed' },
  ]);
  assert.equal(quiet, false);
});

test('one row per port prefers live server records and the best available listener name', () => {
  const { servers, crashed } = nowSummary({
    servers: [{ id: 'a', name: 'dev', port: 5170, status: 'starting' }],
    ports: [
      { port: 5170, name: 'node', server: 'a' },
      { port: 5171, name: 'node' },
      { port: 5171, name: 'preview', server: 'b' },
      { port: 8000 },
      { port: 8000, name: 'api' },
    ],
    crashed: [{ server: 'c', name: 'old', port: 5171, code: 1 }],
  }, 0);
  assert.deepEqual(servers, [
    { id: 'a', name: 'dev', port: 5170, state: 'starting' },
    { id: 'b', name: 'preview', port: 5171, url: 'http://localhost:5171', state: 'running' },
    { id: 'port:8000', name: 'api', port: 8000, url: 'http://localhost:8000', state: 'running' },
  ]);
  assert.deepEqual(crashed, [{ id: 'c', name: 'old', port: 5171, state: 'crashed' }]);
});

test('a server the app starts stays starting; a crash outlives another listener on its port', () => {
  const now = nowSummary({
    ports: [{ port: 5170, name: 'web', server: 'a', starting: true }, { port: 8000, name: 'node' }],
    crashed: [{ server: 'b', name: 'api', port: 8000, code: 1 }, { server: 'c', name: 'api2', port: 8000, code: 2 }],
  }, 0);
  assert.deepEqual(now.servers.map((x) => [x.name, x.state]), [['web', 'starting'], ['node', 'running']]);
  assert.deepEqual(now.crashed.map((x) => x.id), ['b', 'c']);
  assert.equal(nowSummary({ crashed: [{ server: 'b', name: 'api', port: 8000, code: 1 }] }, 0).quiet, false);
});

test('changes sum line counts, sort by churn then path, and count what is not measured', () => {
  const files = [
    { path: 'c', added: 12, removed: 3 },
    { path: 'a', added: 2, removed: 13 },
    { path: 'd' },
    { path: 'b', added: 114, removed: 18 },
  ];
  const { changes, quiet } = nowSummary({ files }, 0);
  assert.deepEqual(changes, {
    files: 4, added: 128, removed: 34, unmeasured: 1,
    rows: [
      { path: 'b', added: 114, removed: 18 },
      { path: 'a', added: 2, removed: 13 },
      { path: 'c', added: 12, removed: 3 },
      { path: 'd' },
    ],
  });
  assert.deepEqual(files.map((f) => f.path), ['c', 'a', 'd', 'b']);
  assert.equal(diffLine(changes), '+128 \u221234');
  assert.equal(quiet, false);
});

test('a measured zero is not a missing count', () => {
  const zero = nowSummary({ files: [{ path: 'a', added: 0, removed: 0 }, { path: 'b' }] }, 0).changes!;
  assert.deepEqual(zero.rows, [{ path: 'a', added: 0, removed: 0 }, { path: 'b' }]);
  assert.equal(zero.unmeasured, 1);
  assert.equal(diffLine(zero), '+0 \u22120');
  assert.equal(diffLine(nowSummary({ files: [{ path: 'b' }] }, 0).changes), '');
});

test('snapshot paths are usable without separate line counts', () => {
  assert.deepEqual(nowSummary({ touched: ['a'] }, 0).changes, {
    files: 1, added: 0, removed: 0, unmeasured: 1, rows: [{ path: 'a' }],
  });
  assert.deepEqual(nowSummary({ peek: { edited: ['b'], editedN: 2 } }, 0).changes, {
    files: 2, added: 0, removed: 0, unmeasured: 2, rows: [{ path: 'b' }],
  });
});

test('a pending ask or waiting lane needs the user while empty sections stay quiet', () => {
  const pending = nowSummary({ pending: { id: 1 } }, 0);
  assert.equal(pending.needsYou, true);
  assert.equal(pending.quiet, true);
  assert.equal(nowSummary({ status: 'waiting' }, 0).needsYou, true);
  assert.equal(nowSummary({ status: 'error' }, 0).needsYou, false);
});

test('resultText: the newest reply as plain text', () => {
  const said = (text: string) => ({ kind: 'assistant', text });
  assert.equal(resultText([]), '');
  assert.equal(resultText([{ kind: 'user', text: 'go' }, said('First.'), said('**Done:** both groups use `StoryCard`.'), { kind: 'turn', text: '4s' }]), 'Done: both groups use StoryCard.');
  assert.equal(resultText([said('### Two changes\n\n- Headline is shorter\n- [The label](a/b.ts#L4) moved\n\n```tsx\n<Button />\n```\n')]), 'Two changes. Headline is shorter. The label moved.');
  assert.equal(resultText([said('## Ready?\n| a | b |\n|---|---|\nYes.')]), 'Ready? Yes.');
  assert.equal(resultText([said('Kept.'), said('```\nonly code\n```'), undefined]), 'Kept.', 'a reply with nothing to say is skipped');
});

test('resultText: cut at a word', () => {
  const t = resultText([{ kind: 'assistant', text: 'word '.repeat(200) }]);
  assert.ok(t.length <= 421 && t.endsWith('word\u2026'), t.slice(-12));
});
