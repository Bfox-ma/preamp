// Cross-engine orchestration (ADR 0032): the pure rules in src/core/orchestration.ts, the consult prompt, live
// progress on a running tool row, and the transcript rows of the orchestration tools.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { capDiff, cleanFiles, findByName, fromLine, inspectText, MAX_WORKERS, waitOver, waitSeconds, workerBrief } from '../src/core/orchestration';
import { consultPrompt } from '../src/core/opinion';
import { setCallProgress, type Entry, type ToolCall } from '../src/core/state';
import { cliTool, CONSULT_AGENT_TOOL, ORCH_TOOLS, PROJECT_TOOLS, SPAWN_AGENT_TOOL, WAIT_SESSIONS_TOOL, WORK_WITH_TOOL } from '../src/core/tools';

const call = (name: string, status: ToolCall['status'] = 'running'): ToolCall => ({ id: name + status, name, summary: '', at: new Date(), status });

describe('cleanFiles', () => {
  test('keeps relative paths, normalises slashes', () => {
    assert.deepEqual(cleanFiles([' src\\main\\x.ts ', 'docs/a.md']), ['src/main/x.ts', 'docs/a.md']);
  });
  test('drops absolute paths, parent hops and blanks', () => {
    assert.deepEqual(cleanFiles(['C:/x.ts', '/etc/passwd', '../up.ts', 'a/../../b', '', 'ok.ts']), ['ok.ts']);
  });
  test('caps at 20', () => {
    assert.equal(cleanFiles(Array.from({ length: 30 }, (_, i) => `f${i}.ts`)).length, 20);
  });
});

describe('consultPrompt', () => {
  test('names the author, stays read-only, wraps the question', () => {
    const p = consultPrompt('  Is the cap right?  ', 'Codex (in the session "api")', ['src/a.ts']);
    assert.match(p, /^Codex \(in the session "api"\) is working/);
    assert.match(p, /read-only/);
    assert.match(p, /Read these first: src\/a\.ts/);
    assert.match(p, /<question>\nIs the cap right\?\n<\/question>$/);
  });
  test('no file line without files', () => {
    assert.doesNotMatch(consultPrompt('q', 'A'), /Read these first/);
  });
});

describe('setCallProgress', () => {
  test('sets progress on the newest running call, matching MCP-prefixed names', () => {
    const old = call('mcp__walk__consult_agent', 'ok');
    const live = call('mcp__walk__consult_agent');
    const entries: Entry[] = [{ kind: 'tools', at: new Date(), calls: [old, live, call('Read')] }];
    assert.equal(setCallProgress(entries, 'consult_agent', 'Codex · reading'), true);
    assert.equal(live.progress, 'Codex · reading');
    assert.equal(old.progress, undefined);
    assert.equal(setCallProgress(entries, 'consult_agent', 'Codex · reading'), false, 'same line: no change');
  });
  test('no running call: no change', () => {
    const entries: Entry[] = [{ kind: 'tools', at: new Date(), calls: [call('consult_agent', 'ok')] }];
    assert.equal(setCallProgress(entries, 'consult_agent', 'x'), false);
  });
});

describe('orchestration tool rows', () => {
  test('Consult', () => {
    assert.deepEqual(cliTool(CONSULT_AGENT_TOOL, { agent: 'codex', question: 'Is\nthis right?' }), { label: 'Consult', arg: 'Codex: Is this right?' });
  });
  test('Work with', () => {
    assert.deepEqual(cliTool(WORK_WITH_TOOL, { session: 'api', action: 'message', message: 'rebase' }), { label: 'Work with', arg: '@api · message: rebase' });
    assert.equal(cliTool(WORK_WITH_TOOL, { session: 'api' }).arg, '@api · inspect');
  });
  test('Spawn', () => {
    assert.deepEqual(cliTool(SPAWN_AGENT_TOOL, { engine: 'antigravity', task: 'Fix the tests\nmore', name: '' }), { label: 'Spawn', arg: 'Antigravity · worktree · Fix the tests' });
    assert.equal(cliTool(SPAWN_AGENT_TOOL, { engine: 'codex', task: 't', name: 'w1', worktree: false }).arg, 'Codex · w1');
  });
  test('Wait', () => {
    assert.equal(cliTool(WAIT_SESSIONS_TOOL, { sessions: ['a', 'b'], mode: 'any' }).arg, '2 sessions (any)');
  });
  test('orchestration tools are app tools', () => {
    for (const t of ORCH_TOOLS) assert.ok(PROJECT_TOOLS.includes(t), t);
  });
});

describe('work_with_session helpers', () => {
  const names = ['api fixes', 'Fix the API', 'docs'];
  test('findByName: exact, then starts with, then contains', () => {
    assert.equal(findByName(names, '@Docs', (x) => x), 'docs');
    assert.equal(findByName(names, 'fix', (x) => x), 'Fix the API');
    assert.equal(findByName(names, 'fixes', (x) => x), 'api fixes');
    assert.equal(findByName(names, 'nope', (x) => x), undefined);
    assert.equal(findByName(names, '  ', (x) => x), undefined);
  });
  test('capDiff cuts at a line and says how much is left', () => {
    const d = Array.from({ length: 400 }, (_, i) => `+line ${i}`).join('\n');
    const c = capDiff(d, 1000);
    assert.ok(c.length < 1100);
    assert.match(c, /\n\.\.\. \(\d+ more characters/);
    assert.equal(capDiff('small\n'), 'small');
  });
  test('inspectText', () => {
    const t = inspectText({ name: 'w1', id: 'l3', engine: 'Codex', folder: 'C:/r', status: 'working', worktree: { branch: 'q/w1', into: 'main', ahead: 2, behind: 0 }, files: ['a.ts'], stat: ' a.ts | 2 +-' });
    assert.match(t, /^w1 \[l3\]: Codex, working/);
    assert.match(t, /worktree on q\/w1 \(2 ahead of main\)/);
    assert.match(t, /Edited: a\.ts/);
    assert.doesNotMatch(t, /Diff:/);
  });
  test('fromLine marks the sender', () => {
    assert.equal(fromLine('api', ' rebase please '), '[From api] rebase please');
  });
});

describe('spawn_agent and wait_for_sessions rules', () => {
  test('four workers at most', () => assert.equal(MAX_WORKERS, 4));
  test('waitSeconds: default 180, clamped to 5-300', () => {
    assert.equal(waitSeconds(), 180);
    assert.equal(waitSeconds(900), 300);
    assert.equal(waitSeconds(1), 5);
    assert.equal(waitSeconds(Number.NaN), 180);
  });
  test('waitOver: only done counts; a session waiting on a permission box keeps the wait going', () => {
    assert.equal(waitOver(['done', 'running'], 'all'), false);
    assert.equal(waitOver(['done', 'waiting'], 'all'), false);
    assert.equal(waitOver(['done', 'done'], 'all'), true);
    assert.equal(waitOver(['waiting', 'running'], 'any'), false);
    assert.equal(waitOver(['waiting', 'done'], 'any'), true);
    assert.equal(waitOver([], 'all'), true);
  });
  test('workerBrief: who, where, never merge, the task last', () => {
    const b = workerBrief({ orchestrator: 'api', engine: 'Claude', worktree: { branch: 'wt/x', into: 'main' }, folder: 'C:/r/.claude/worktrees/x', task: ' Fix the tests ' });
    assert.match(b, /started by "api" \(Claude\)/);
    assert.match(b, /branch wt\/x/);
    assert.match(b, /never merge it into main or push/);
    assert.match(b, /cannot start workers/);
    assert.ok(b.endsWith('Fix the tests'));
    assert.match(workerBrief({ orchestrator: 'a', engine: 'Codex', folder: 'C:/r', task: 't' }), /do not commit unless/);
  });
});

describe('multi-brain workflows', async () => {
  const o = await import('../src/core/orchestration');
  const e = await import('../src/core/engine');
  test('verdictOf takes the last verdict line, either case, bold or not', () => {
    assert.equal(o.verdictOf('Two issues.\nVERDICT: REVISE'), 'revise');
    assert.equal(o.verdictOf('verdict: ok'), 'ok');
    assert.equal(o.verdictOf('Earlier VERDICT: REVISE then fixed.\n**VERDICT: OK**'), 'ok');
    assert.equal(o.verdictOf('No verdict here'), undefined);
  });
  test('verifyFailed names the command, the attempt and the output tail', () => {
    const m = o.verifyFailed('npm test', 1, 'x'.repeat(5000) + 'FAIL foo', 2);
    assert.match(m, /`npm test` failed \(exit 1\)/);
    assert.match(m, /attempt 2 of 3/);
    assert.match(m, /FAIL foo\n<\/check-output>$/);
    assert.ok(m.length < 3400);
  });
  test('Continue on carries the work so far', () => {
    const w = e.workSoFar(['src/a.ts', 'src/b.ts'], ' src/a.ts | 2 +-\n');
    assert.match(w, /Files it edited: src\/a\.ts, src\/b\.ts/);
    assert.match(w, /Uncommitted \(git diff --stat\):\nsrc\/a\.ts \| 2 \+-$/);
    const t = e.carriedText('User: hi', 'Codex', w);
    assert.match(t, /held with Codex/);
    assert.match(t, /Where the work stands now/);
    assert.doesNotMatch(e.carriedText('User: hi'), /Where the work stands/);
    assert.equal(e.workSoFar([], ''), '');
  });
});

describe('orchestration edge cases', async () => {
  const o = await import('../src/core/orchestration');
  test('resolveRef: exact id before a fuzzy name', () => {
    const pool = [{ id: 'l12', name: 'l1 notes' }, { id: 'l1', name: 'api' }];
    const nameOf = (x: { name: string }) => x.name;
    assert.equal(o.resolveRef(pool, ' l1 ', nameOf)?.name, 'api');
    assert.equal(o.resolveRef(pool, 'notes', nameOf)?.id, 'l12');
    assert.equal(o.resolveRef(pool, 'zzz', nameOf), undefined);
  });
  test('inspectText: a worktree diffed from its merge-base says so', () => {
    const t = o.inspectText({ name: 'w', id: 'l2', engine: 'Codex', folder: 'C:/r', status: 'done', worktree: { branch: 'wt/a', into: 'main', ahead: 2, behind: 0 }, sinceBase: true, files: [], stat: ' a.ts | 4 ++--' });
    assert.match(t, /Changes on the branch \(commits and edits\) since it left main:\n a\.ts/);
    assert.doesNotMatch(t, /Uncommitted/);
    assert.match(o.inspectText({ name: 'w', id: 'l2', engine: 'Claude', folder: 'C:/r', status: 'idle', files: [], stat: 'x' }), /Uncommitted:\nx/);
  });
  test('shouldVerify: re-runs while fixing a failed check even when no new file was touched', () => {
    assert.equal(o.shouldVerify({ tries: 0, seen: 3 }, 3), false);
    assert.equal(o.shouldVerify({ tries: 0, seen: 3 }, 4), true);
    assert.equal(o.shouldVerify({ tries: 1, seen: 3 }, 3), true);
  });
});

describe('inspect v2', async () => {
  const o = await import('../src/core/orchestration');
  const at = new Date();
  const user = (text: string, steer?: boolean): Entry => ({ kind: 'user', at, text, steer });
  const say = (text: string): Entry => ({ kind: 'assistant', at, text });
  const base = { name: 'Builder', id: 'l2', engine: 'Claude', folder: 'C:/r', status: 'done', branch: 'main', files: [] };
  test('commits, and the latest one as the diff when nothing is uncommitted', () => {
    const commits = o.parseCommits('a1b2c3\x1fFix: a | b\x1f2 minutes ago\nd4e5f6\x1fOlder\x1f3 hours ago\n');
    assert.deepEqual(commits[0], { hash: 'a1b2c3', subject: 'Fix: a | b', when: '2 minutes ago' });
    const t = inspectText({ ...base, commits, headDiff: true, stat: ' a.ts | 2 +-', diff: '+x' });
    assert.match(t, /Latest commits:\na1b2c3 Fix: a \| b \(2 minutes ago\)\nd4e5f6 Older/);
    assert.match(t, /Nothing uncommitted; the latest commit changed:\n a\.ts/);
    assert.match(t, /Latest commit diff \(HEAD\):\n\+x/);
    assert.doesNotMatch(t, /Uncommitted:/);
  });
  test('the whole last reply, its end kept when long; errors of this turn only', () => {
    const long = `start ${'x'.repeat(5000)} end`;
    assert.equal(o.lastReply([say('old'), say(long)]).length, o.REPLY_CAP + 3);
    assert.match(o.lastReply([say(long)]), /^\.\.\.x+ end$/);
    const e: Entry[] = [{ kind: 'error', at, text: 'old' }, user('go'), { kind: 'error', at, text: 'API\n down' }];
    assert.deepEqual(o.recentErrors(e), ['API down']);
    assert.match(inspectText({ ...base, last: 'two\nlines', errors: ['API down'] }), /Errors: API down\nLast reply:\ntwo\nlines/);
  });
  test('turnsText: the last n turns, oldest first, steering left out, capped', () => {
    const e = [user('one'), say('1a'), user('two'), say('2a'), user('also', true), say('2b'), user('three'), say('3a')];
    assert.equal(o.turnsText(e, 2), 'Prompt: two\nReply: 2a\n\n2b\n---\nPrompt: three\nReply: 3a');
    const big = Array.from({ length: 12 }, (_, i) => [user('q'.repeat(3000)), say(`${'r'.repeat(5000)}${i}`)]).flat();
    const t = o.turnsText(big, 99);
    assert.ok(t.length <= o.TURNS_CAP, String(t.length));
    assert.equal(t.split('\n---\n').length, o.MAX_TURNS);
    assert.ok(t.endsWith('r11'));
  });
});

describe('watching', async () => {
  const o = await import('../src/core/orchestration');
  test('watchUpdateText: what happened, the commit, the reply, the note', () => {
    const t = o.watchUpdateText({ name: 'Builder', engine: 'Codex', event: 'done', branch: 'main', commit: { hash: 'a1', subject: 'Add x', when: 'now' }, stat: ' a.ts | 1 +', files: ['a.ts'], last: 'Done.', note: 'Check the tests' });
    assert.match(t, /^\[Watching Builder\] Builder \(Codex\) finished its turn\./);
    assert.match(t, /Latest commit: a1 Add x/);
    assert.match(t, /Your note for this: Check the tests/);
    assert.match(o.watchUpdateText({ name: 'B', engine: 'Claude', event: 'waiting', files: [], asks: 'Bash npm test' }), /waiting on the user\.\nAsks: Bash npm test/);
    assert.match(o.watchUpdateText({ name: 'B', engine: 'Claude', event: 'error', files: [], errors: ['boom'] }), /stopped with an error\.\nError: boom/);
  });
  test('each event once, only the ones asked for', () => {
    assert.equal(o.watchDue({ events: ['done'] }, 'done', 'turn:1'), true);
    assert.equal(o.watchDue({ events: ['done'], lastEventKey: 'turn:1' }, 'done', 'turn:1'), false);
    assert.equal(o.watchDue({ events: ['done'] }, 'waiting', 'ask:1'), false);
  });
  test('twelve wakes, then one pause notice, then quiet until you write', () => {
    assert.equal(o.MAX_WATCH_WAKES, 12);
    assert.equal(o.wakeVerdict({}), 'wake');
    assert.equal(o.wakeVerdict({ watchWakes: 11 }), 'wake');
    assert.equal(o.wakeVerdict({ watchWakes: 12 }), 'pause');
    assert.equal(o.wakeVerdict({ watchWakes: 12, watchPaused: true }), 'quiet');
    assert.equal(o.watchPausedText('B'), 'Paused watching B after 12 updates; send a message to resume');
  });
  test('no watching itself, and no circles of any length', () => {
    const w: Record<string, string[]> = { b: ['c'], c: ['a'] };
    const of = (id: string) => w[id] ?? [];
    assert.match(o.watchRefusal(of, 'a', 'a')!, /itself/);
    assert.match(o.watchRefusal(of, 'a', 'c')!, /circles/);
    assert.match(o.watchRefusal(of, 'a', 'b')!, /circles/);
    assert.equal(o.watchRefusal(of, 'b', 'a'), undefined);
    assert.equal(o.watchRefusal((id) => ({ x: ['y'], y: ['x'] })[id] ?? [], 'a', 'x'), undefined, 'a circle elsewhere ends');
  });
});

describe('teams', async () => {
  const o = await import('../src/core/orchestration');
  type L = { id: string; orchestratorId?: string; peers?: string[]; peerHops?: number };
  const nameOf = (l: L) => l.id;
  test('teamOf follows workers and peers both ways; the one with workers owns the note', () => {
    const l: L[] = [{ id: 'w', orchestratorId: 'boss', peers: ['p'] }, { id: 'boss' }, { id: 'p', peers: ['w'] }, { id: 'x' }];
    for (const id of ['w', 'boss', 'p']) assert.deepEqual(o.teamOf(l, id).map(nameOf), ['w', 'boss', 'p'], id);
    assert.equal(o.teamOwner(l, 'p')?.id, 'boss');
    assert.deepEqual(o.teamOf(l, 'x').map(nameOf), ['x']);
    assert.equal(o.teamOwner([{ id: 'a', peers: ['b'] }, { id: 'b', peers: ['a'] }], 'b')?.id, 'a');
  });
  test('linkRefusal: one level deep, one orchestrator a team, four workers', () => {
    const l: L[] = [{ id: 'boss' }, { id: 'w', orchestratorId: 'boss' }, { id: 'boss2' }, { id: 'w2', orchestratorId: 'boss2', peers: ['p'] }, { id: 'p', peers: ['w2'] }, { id: 'free' }];
    const no = (a: string, b: string, as: 'worker' | 'peer') => o.linkRefusal(l, a, b, as, nameOf);
    assert.equal(no('boss', 'free', 'worker'), undefined);
    assert.equal(no('boss', 'w', 'worker'), undefined, 'already its worker');
    assert.match(no('w', 'free', 'worker')!, /worker itself/);
    assert.match(no('boss2', 'w', 'worker')!, /already works for boss/);
    assert.match(no('free', 'boss', 'worker')!, /workers of its own/);
    assert.match(no('boss', 'p', 'worker')!, /two teams/);
    assert.match(no('w', 'w2', 'peer')!, /two teams/);
    assert.equal(no('w', 'free', 'peer'), undefined);
    assert.match(no('w', 'w', 'peer')!, /itself/);
    const full: L[] = [{ id: 'b' }, ...[1, 2, 3, 4].map((i) => ({ id: `w${i}`, orchestratorId: 'b' })), { id: 'n' }];
    assert.match(o.linkRefusal(full, 'b', 'n', 'worker', nameOf)!, /4 workers/);
  });
  test('six peer messages a team, whoever sends; linking wins no fresh budget', () => {
    assert.equal(o.MAX_PEER_HOPS, 6);
    const [a, b, c]: L[] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    for (let i = 0; i < 6; i++) assert.equal(o.takeHop([a, b]), true);
    assert.equal(o.takeHop([a, b]), false);
    assert.equal(o.takeHop([b, c]), false, 'a newcomer shares what is left');
    assert.match(o.HOPS_SPENT, /^Peer message limit \(6\) reached\. Summarize/);
    for (const l of [a, b, c]) l.peerHops = 0; // your prompt
    assert.equal(o.takeHop([a, b]), true);
  });
  test('workerBrief: role, peers and the team tools, the task still last', () => {
    const b = workerBrief({ orchestrator: 'api', engine: 'Claude', folder: 'C:/r', task: 'Build it', role: 'Implementation', peers: [{ name: 'Reviewer', engine: 'Codex', branch: 'wt/r', role: 'Review' }] });
    assert.match(b, /Your role: Implementation\./);
    assert.match(b, /- Reviewer: Codex, Review, branch wt\/r/);
    assert.match(b, /team_note/);
    assert.match(b, /work_with_session/);
    assert.ok(b.endsWith('\n\nBuild it'));
    assert.match(o.peerIntroText('Lead', [{ name: 'B', engine: 'Codex' }], 'API split'), /^Lead linked you with another session to work together \(API split\):\n- B: Codex\n/);
  });
  test('Stop all drops what agents queued, not what you did', () => {
    assert.equal(o.fromAgent('[From api] rebase'), true);
    assert.equal(o.fromAgent('[Watching api] api finished'), true);
    assert.equal(o.fromAgent('Fix [From x]'), false);
  });
  test('team note: stamped additions, full is refused, your edit keeps what came meanwhile', () => {
    const at = new Date(2026, 0, 1, 9, 5);
    const one = o.appendNote('', { by: 'api', at, heading: 'Contract', content: 'GET /x' });
    assert.deepEqual(one, { note: '[api \u00b7 09:05] Contract\nGET /x' });
    assert.ok('error' in o.appendNote('x'.repeat(15_990), { by: 'api', at, content: 'too much' }));
    assert.equal(o.mergeNote('a', 'a', 'mine'), 'mine');
    assert.equal(o.mergeNote('a', 'a\n\n[b] added', 'mine'), 'mine\n\n[b] added');
    assert.equal(o.mergeNote('a', 'rewritten', 'mine'), 'mine');
    assert.equal(o.mergeNote('a', 'a\n\n[b] added', ''), '[b] added');
  });
  test('waitProgress: one session shows its step, several are counted', () => {
    assert.equal(o.waitProgress([{ name: 'Builder', state: 'running', now: 'Edit Pane.tsx', ms: 42_000 }]), 'Builder \u00b7 Edit Pane.tsx (42s)');
    assert.equal(o.waitProgress([{ name: 'a', state: 'running' }, { name: 'b', state: 'running' }, { name: 'c', state: 'done' }]), '2 running \u00b7 1 done');
  });
  test('relink: last run\u2019s links in this run\u2019s ids, lost ones dropped', () => {
    const saved = [{ savedId: 'l7' }, { savedId: 'l9', orchestratorId: 'l7', peers: ['l12', 'l3'] }, { savedId: 'l3', orchestratorId: 'l99', peers: 'junk' }, { savedId: 'l12' }, {}];
    assert.deepEqual(o.relink(saved, ['l1', 'l2', 'l3', undefined, 'l4']), [
      { orchestratorId: undefined, peers: undefined },
      { orchestratorId: 'l1', peers: ['l3'] },
      { orchestratorId: undefined, peers: undefined },
      { orchestratorId: undefined, peers: undefined },
      { orchestratorId: undefined, peers: undefined },
    ]);
  });
});

describe('reading agent messages back', async () => {
  const o = await import('../src/core/orchestration');
  const p = o.parseAgentMessage;
  test('your own words are not one', () => {
    for (const t of ['fix it', 'From api: x', '[1] first', 'see [From api] y', '[From ]', '', 'You are a worker session']) assert.equal(p(t), undefined, t);
  });
  test('a message and a team notice', () => {
    assert.deepEqual(p(fromLine('api', 'Rebase.\n\n- now')), { kind: 'message', from: 'api', body: 'Rebase.\n\n- now' });
    assert.deepEqual(p(fromLine('a [b] c', 'x')), { kind: 'message', from: 'a [b', body: 'c] x' }, 'a name with "] " in it is cut there');
    assert.deepEqual(p('[From your team] a and b used up'), { kind: 'team', body: 'a and b used up' });
  });
  test('a watch update, every part, whatever the reply says', () => {
    const last = 'Done.\nBranch: not this\nYour note for this: nor this\nwork_with_session inspects or messages it.\nend';
    const raw = o.watchUpdateText({ name: 'Opus', engine: 'Claude', event: 'done', branch: 'main', commit: { hash: 'a1', subject: 'Add x', when: 'now' }, stat: ' a.ts | 1 +\n 1 file changed', files: ['a.ts', 'b.ts'], last, note: 'Check tests' });
    const m = p(raw);
    assert.ok(m?.kind === 'watch');
    assert.deepEqual({ ...m, raw: undefined }, { kind: 'watch', from: 'Opus', engine: 'Claude', event: 'done', headline: 'Opus finished its turn.', branch: 'main', commit: 'a1 Add x (now)', files: ['a.ts', 'b.ts'], asks: undefined, errors: undefined, stat: ' a.ts | 1 +\n 1 file changed', last, note: 'Check tests', raw: undefined });
    assert.equal(m.raw, raw);
  });
  test('waiting, error, and words it does not know', () => {
    const w = p(o.watchUpdateText({ name: 'B (2)', engine: 'Codex', event: 'waiting', files: [], asks: 'Bash npm test' }));
    assert.ok(w?.kind === 'watch');
    assert.deepEqual([w.event, w.asks, w.engine, w.headline, w.files], ['waiting', 'Bash npm test', 'Codex', 'B (2) is waiting on the user.', undefined]);
    const e = p(o.watchUpdateText({ name: 'B', engine: 'Codex', event: 'error', files: [], errors: ['boom', 'bang'] }));
    assert.ok(e?.kind === 'watch' && e.event === 'error' && e.errors === 'boom | bang');
    const u = p('[Watching B] something new');
    assert.ok(u?.kind === 'watch' && u.event === 'update' && u.headline === 'something new');
  });
  test('a brief: the task apart from the rules', () => {
    const task = 'Build it.\n\nThen test it.';
    const m = p(workerBrief({ orchestrator: 'My "lead"', engine: 'Antigravity', folder: 'C:/w t', worktree: { branch: 'wt/x', into: 'main' }, role: 'Implementation', peers: [{ name: 'R', engine: 'Codex' }], task }));
    assert.ok(m?.kind === 'brief');
    assert.deepEqual([m.from, m.engine, m.role, m.branch, m.task], ['My "lead"', 'Antigravity', 'Implementation', 'wt/x', task]);
    assert.match(m.rules, /never merge/);
    const bare = p(workerBrief({ orchestrator: 'L', engine: 'Claude', folder: 'C:/r', task: 'x' }));
    assert.ok(bare?.kind === 'brief' && bare.role === undefined && bare.branch === undefined && bare.task === 'x');
  });
  test('a goal message: its headline and body, without the goal state sent along', () => {
    const m = p('[Goal] Plan approved: carry it out.\n\nNotes from the Director:\nKeep it small\n\n<goal-state>\nGoal: x\n</goal-state>')!;
    assert.deepEqual(m, { kind: 'goal', headline: 'Plan approved: carry it out.', body: 'Notes from the Director:\nKeep it small' });
    assert.deepEqual(o.agentLine(m), { tag: 'Goal', text: 'Plan approved: carry it out.' });
  });
  test('agentLine: a tag and clean words', () => {
    assert.deepEqual(o.agentLine(p('[From Antigravity] Look')!), { tag: 'From Antigravity', text: 'Look' });
    assert.deepEqual(o.agentLine(p('[Watching Opus] Opus (Claude) finished its turn.')!), { tag: 'Watch Opus', text: 'Opus finished its turn.' });
  });
});

describe('links as the window shows them', async () => {
  const o = await import('../src/core/orchestration');
  const L = (id: string, x: object = {}) => ({ id, name: id.toUpperCase(), status: 'idle', ...x });
  test('linkInfo: roles, both ways, and who is lit', () => {
    const ls = [L('a', { watching: [{ id: 'd' }] }), L('w', { orchestratorId: 'a' }), L('p', { peers: [{ id: 'w' }] }), L('d'), L('x')];
    assert.deepEqual(o.linkInfo(ls, 'a'), { role: 'Lead', ids: ['w', 'd'], tone: 'live', title: 'Coordinates W \u00b7 Watching D' });
    assert.deepEqual(o.linkInfo(ls, 'w'), { role: 'Worker', ids: ['a', 'p'], tone: 'still', title: 'Worker of A \u00b7 Paired with P' });
    assert.equal(o.linkInfo(ls, 'p')?.role, 'Peer');
    assert.deepEqual(o.linkInfo(ls, 'd'), { role: 'Watched', ids: ['a'], tone: 'still', title: 'Watched by A' });
    assert.equal(o.linkInfo(ls, 'x'), undefined);
    assert.equal(o.linkInfo([L('a', { watching: [{ id: 'b' }], watchPaused: true }), L('b')], 'a')?.tone, 'paused');
    assert.equal(o.linkInfo([L('a', { orchestratorId: 'b' }), L('b', { status: 'working' })], 'a')?.tone, 'live');
    assert.equal(o.linkInfo([L('a', { orchestratorId: 'gone' })], 'a'), undefined);
  });
  test('teamGroups: the lead, its workers, then other peers; the rest loose', () => {
    const ls = [L('p', { teamId: 'a' }), L('x'), L('w', { teamId: 'a', orchestratorId: 'a' }), L('a', { teamId: 'a' })] as { id: string; teamId?: string; orchestratorId?: string }[];
    const g = o.teamGroups(ls);
    assert.deepEqual(g.teams.map((t) => [t.id, t.rows.map((r) => r.id)]), [['a', ['w', 'p']]]);
    assert.deepEqual(g.loose.map((l) => l.id), ['x']);
  });
  test('eventOf', () => {
    assert.equal(o.eventOf({ fromId: 'a', toId: 'b' }, new Set(['b'])), true);
    assert.equal(o.eventOf({ teamId: 'c' }, new Set(['b'])), false);
  });
});
