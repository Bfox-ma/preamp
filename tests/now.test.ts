import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffLine, nowSummary, planLine, resultText, showsAll } from '../src/core/now';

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

const said = (text: string) => ({ kind: 'assistant', text });

test('resultText: the newest reply as plain text, two sentences of it', () => {
  assert.equal(resultText([]), '');
  assert.equal(resultText([{ kind: 'user', text: 'go' }, said('First.'), said('**Done:** both groups use `StoryCard`.'), { kind: 'turn', text: '4s' }]), 'Done: both groups use StoryCard.');
  assert.equal(resultText([said('Both use the card. The tests pass! Nothing else changed.')]), 'Both use the card. The tests pass!');
  assert.equal(resultText([said('Notes for 2.4 are in docs/2.4.md, e.g. the export. Read them. Then publish.')]), 'Notes for 2.4 are in docs/2.4.md, e.g. the export. Read them.');
  assert.equal(resultText([said('Kept.'), said('```\nonly code\n```'), undefined]), 'Kept.', 'a reply with nothing to say is skipped');
});

test('resultText: headings, list items and tables', () => {
  assert.equal(resultText([said('### Two changes\n\n- [The label](a/b.ts#L4) moved\n- Headline is shorter')]), 'Two changes. The label moved.');
  assert.equal(resultText([said('1. First, `a`\n2) Second\n3. Third')]), 'First, a. Second.');
  assert.equal(resultText([said('- [x] Built\n- [ ] Shipped')]), 'Built. Shipped.');
  assert.equal(resultText([said('## Ready?\n| a | b |\n|---|---|\n| 1 | 2 |\nYes.')]), 'Ready? Yes.');
});

test('resultText: fenced code goes, whatever the fence', () => {
  assert.equal(resultText([said('Before.\n```tsx\nconst a = 1;\n```\nAfter.')]), 'Before. After.');
  assert.equal(resultText([said('Before.\n~~~sh\nrm -rf dist\n```\n~~~\nAfter.')]), 'Before. After.', 'tildes, with backticks inside');
  assert.equal(resultText([said('Before.\n```\nstill streaming')]), 'Before.', 'unclosed');
  assert.equal(resultText([said('Before.\n~~~\nstill streaming')]), 'Before.', 'unclosed tildes');
  assert.equal(resultText([said('Before.\n```')]), 'Before.', 'an opening alone');
});

test('resultText: about 200 characters', () => {
  const long = `Word ${'word '.repeat(59).trim()}`;
  const t = resultText([said(long)]);
  assert.ok(t.length <= 201 && t.endsWith('word\u2026'), t.slice(-12));
  assert.equal(resultText([said(`Short one. ${long}.`)]), 'Short one.', 'the second only if both fit');
});

test('showsAll: answerable on a card only with everything on it', () => {
  const ask = { cut: 0 };
  const bash = (command: string, body = command) => showsAll('Bash', { command }, { ...ask, body });
  assert.equal(bash('npm test'), true);
  assert.equal(bash('x'.repeat(700), 'x'.repeat(600)), false, 'cut by main');
  assert.equal(bash('npm test\nrm -rf /', 'npm test'), false);
  assert.equal(showsAll('Write', { content: 'a\nb' }, { ...ask, body: 'a\nb' }), true);
  assert.equal(showsAll('Write', { content: 'a\n'.repeat(40) }, { ...ask, body: 'a\n'.repeat(13) + 'a' }), false);
  assert.equal(showsAll('Edit', {}, { hunks: [{}], cut: 0 }), true);
  assert.equal(showsAll('Edit', {}, { hunks: [{}], cut: 3 }), false);
  assert.equal(showsAll('Edit', {}, ask), false, 'the text was not found in the file');
  assert.equal(showsAll('Grep', { pattern: 'a' }, ask), true);
  assert.equal(showsAll('WebFetch', { url: 'https://a.example', prompt: 'x' }, { ...ask, body: 'https://a.example' }), false, 'its prompt is not on the card');
  for (const tool of ['NotebookEdit', 'EnterPlanMode', 'mcp__linear__create_issue', 'spawn_agent']) assert.equal(showsAll(tool, {}, ask), false, tool);
});
