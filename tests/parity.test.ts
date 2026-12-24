// What Codex and Antigravity sessions do as Claude Code's (codexEngine.ts, acpEngine.ts), against a stand-in for the
// agent's process: thinking, draft edits, added folders, continuing after a limit, /compact, forks, instruction files.
import { afterEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { AcpEngine } from '../src/core/acpEngine';
import { CodexEngine, policyFor } from '../src/core/codexEngine';
import { takeQueued } from '../src/core/engine';
import { planReset } from '../src/core/limits';
import { memoryFilesFor } from '../src/core/memoryfiles';
import { DRAFT_TOOL, WALK_SERVER } from '../src/core/tools';
import type { Entry } from '../src/core/state';

type Reply = (params: any) => unknown;
const open: { dispose(): void }[] = [];
afterEach(() => (open.splice(0).forEach((e) => e.dispose()), mock.timers.reset()));
const tick = () => new Promise<void>((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };

/** An engine whose process is this table of answers; sent keeps every request. */
function fake<T extends CodexEngine | AcpEngine>(e: T, answers: Record<string, Reply>) {
  const sent: { m: string; p: any }[] = [];
  const srv = {
    request: async (m: string, p: any) => (sent.push({ m, p }), answers[m] ? await answers[m](p) : {}),
    notify: (m: string, p: any) => void sent.push({ m, p }),
    close() {},
  };
  Object.assign(e, { srv, ready: Promise.resolve() });
  open.push(e);
  return { e, sent, of: (m: string) => sent.filter((x) => x.m === m).map((x) => x.p) };
}
const codex = (opts = {}, answers: Record<string, Reply> = {}) => {
  let n = 0;
  const f = fake(new CodexEngine(process.cwd(), opts), { 'thread/start': () => ({ thread: { id: 'T' } }), 'turn/start': () => ({ turn: { id: `t${++n}` } }), ...answers });
  const on = (m: string, p: any) => (f.e as any).onNotify(m, p);
  return { ...f, on, item: (item: any) => (on('item/started', { item }), on('item/completed', { item })), end: (turn: any = { status: 'completed' }) => on('turn/completed', { turn }) };
};
const agy = (opts = {}, answers: Record<string, Reply> = {}) => {
  const turns: ((r: any) => void)[] = [];
  const f = fake(new AcpEngine(process.cwd(), opts), { 'session/new': () => ({ sessionId: 'S1' }), 'session/prompt': () => new Promise((r) => turns.push(r)), ...answers });
  const up = (u: any) => (f.e as any).onUpdate(u);
  const say = (kind: 'message' | 'thought', text: string, id = kind) => up({ sessionUpdate: `agent_${kind}_chunk`, messageId: id, content: { type: 'text', text } });
  return { ...f, up, say, end: async (r: any = { stopReason: 'end_turn' }) => (turns.shift()?.(r), await settle()) };
};
const replies = (es: Entry[]) => es.filter((e): e is Extract<Entry, { kind: 'assistant' }> => e.kind === 'assistant').map(({ text, thought, narration }) => ({ text, ...(thought ? { thought } : {}), ...(narration ? { narration } : {}) }));
const infos = (es: Entry[]) => es.flatMap((e) => (e.kind === 'info' || e.kind === 'error' ? [e.text] : []));
const promptText = (p: any) => (p.input ?? p.prompt).map((x: any) => x.text ?? '').join('\n');
const DRAFT_INPUT = { kind: 'email', to: 'Dana', body: 'Hello' };

describe('Thinking', () => {
  test('Codex: live preview, kept across tool calls, on the reply and not the commentary', async () => {
    const c = codex();
    await c.e.send('go');
    c.on('item/started', { item: { type: 'reasoning', id: 'r1' } });
    c.on('item/reasoning/summaryTextDelta', { itemId: 'r1', delta: 'Look at the tests. ' });
    assert.equal(c.e.state.thinkingPreview, 'Look at the tests.');
    c.on('item/completed', { item: { type: 'reasoning', id: 'r1', summary: [] } });
    assert.equal(c.e.state.thinkingPreview, undefined);
    assert.equal(c.e.state.thinkingAt, undefined);
    c.item({ type: 'agentMessage', id: 'm0', text: 'Reading.', phase: 'commentary' });
    c.item({ type: 'commandExecution', id: 'c1', command: 'ls', status: 'completed' });
    c.item({ type: 'reasoning', id: 'r2', summary: ['**Fix**', 'One line.'] });
    c.item({ type: 'agentMessage', id: 'm1', text: 'Fixed.' });
    assert.deepEqual(replies(c.e.state.entries), [{ text: 'Reading.', narration: true }, { text: 'Fixed.', thought: 'Look at the tests.\n\n**Fix**\n\nOne line.' }]);
    // Thinking no reply took does not reach the next turn's.
    c.item({ type: 'reasoning', id: 'r3', summary: ['left over'] });
    c.end();
    await c.e.send('again');
    c.item({ type: 'agentMessage', id: 'm2', text: 'Hi.' });
    assert.deepEqual(replies(c.e.state.entries).at(-1), { text: 'Hi.' });
  });

  test('Antigravity: no row for a thought, on the reply it leads to', async () => {
    const a = agy();
    await a.e.send('go');
    a.say('thought', 'Find the bug first. ');
    assert.ok(a.e.state.thinkingAt);
    assert.equal(a.e.state.thinkingPreview, 'Find the bug first.');
    const seen = a.e.state;
    a.say('thought', 'Then');
    assert.equal(a.e.state, seen, 'the same line: nothing sent to the window');
    assert.deepEqual(replies(a.e.state.entries), []);
    a.up({ sessionUpdate: 'tool_call', toolCallId: 'x', kind: 'execute', args: { CommandLine: 'ls' }, status: 'completed' });
    assert.equal(a.e.state.thinkingAt, undefined);
    a.say('thought', 'Now fix.', 't2');
    a.say('message', 'Fixed', 'm');
    a.say('message', ' it.', 'm');
    assert.equal(a.e.state.thinkingPreview, undefined);
    await a.end();
    assert.deepEqual(replies(a.e.state.entries), [{ text: 'Fixed it.', thought: 'Find the bug first. Then\n\nNow fix.' }]);
  });

  test('Antigravity: a conversation read back looks the same', async () => {
    let a!: ReturnType<typeof agy>;
    a = agy({}, {
      'session/load': () => {
        a.up({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'go' } });
        a.say('thought', 'Hm.');
        a.say('message', 'Done.');
        a.up({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'more' } });
        a.say('message', 'Sure.', 'm2');
        return {};
      },
    });
    await a.e.load('S0');
    assert.deepEqual(replies(a.e.state.entries), [{ text: 'Done.', thought: 'Hm.' }, { text: 'Sure.' }]);
    assert.equal(a.e.state.thinkingAt, undefined);
  });

  test('Antigravity: loading again after its process ended adds nothing to the chat', async () => {
    let a!: ReturnType<typeof agy>;
    a = agy({}, { 'session/load': () => (a.say('message', 'old'), {}) });
    a.e.state.sessionId = 'S0';
    await a.e.send('go');
    assert.deepEqual(replies(a.e.state.entries), []);
  });
});

describe('Draft edits', () => {
  test('Codex: with the next prompt, once', async () => {
    const c = codex();
    await c.e.send('write it');
    c.item({ type: 'mcpToolCall', id: 'd1', server: WALK_SERVER, tool: 'draft', arguments: DRAFT_INPUT, status: 'completed', result: {} });
    const call = c.e.state.entries.flatMap((e) => (e.kind === 'tools' ? e.calls : []))[0];
    assert.equal(call.name, DRAFT_TOOL);
    assert.equal(call.draft?.to, 'Dana');
    c.end();
    c.e.editDraft('d1', 'To: Dana\n\nHello there');
    c.e.editDraft('nope', 'x');
    await c.e.send('ok');
    await settle();
    c.end();
    await c.e.send('and now');
    const texts = c.of('turn/start').map(promptText);
    assert.match(texts[1], /^ok[\s\S]*<draft-edit title="email to Dana">[\s\S]*Hello there/);
    assert.ok(!texts[2].includes('draft-edit'));
  });

  test('Antigravity: inside the app context, and an edit taken back is not sent', async () => {
    const a = agy();
    await a.e.send('write it');
    a.up({ sessionUpdate: 'tool_call', toolCallId: 'd1', name: 'call_mcp_tool', kind: 'other', args: { ServerName: WALK_SERVER, ToolName: 'draft', Arguments: DRAFT_INPUT }, status: 'completed' });
    await a.end();
    a.e.editDraft('d1', 'changed');
    a.e.editDraft('d1', 'To: Dana\n\nHello');
    await a.e.send('one');
    await a.end();
    a.e.editDraft('d1', 'changed');
    await a.e.send('two');
    const texts = a.of('session/prompt').map(promptText);
    assert.ok(!texts[1].includes('draft-edit'));
    assert.match(texts[2], /<app-context>[\s\S]*<draft-edit title="email to Dana">[\s\S]*changed[\s\S]*<\/app-context>$/);
  });
});

test('Codex: /add-dir folders are writable from the next turn, in the modes that write', async () => {
  assert.deepEqual(policyFor('default', ['C:\\x']).sandboxPolicy.writableRoots, ['C:\\x']);
  assert.equal(policyFor('plan', ['C:\\x']).sandboxPolicy.writableRoots, undefined);
  const c = codex();
  const dir = resolve('tests');
  assert.equal(c.e.addDir(dir), true);
  assert.equal(c.e.addDir(dir.toUpperCase()), false, 'the same folder twice');
  await c.e.send('go');
  c.end();
  assert.equal(c.e.removeDir(dir), true);
  assert.equal(c.e.removeDir(dir), false);
  await c.e.send('go');
  assert.deepEqual(c.of('turn/start').map((p) => p.sandboxPolicy.writableRoots.length), [1, 0]);
});

describe('Continuing after a usage limit', () => {
  const NOW = 1_800_000_000_000;
  const limitTurn = async (c: ReturnType<typeof codex>) => {
    await c.e.send('go');
    c.end({ status: 'failed', error: { message: "You've hit your usage limit" } });
  };
  const start = () => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });

  test('Codex: waits, continues at the reset, and what queued goes after it', async () => {
    start();
    const c = codex({ limitReset: () => NOW / 1000 + 600 });
    await c.e.send('go');
    await c.e.send('later', { queue: true });
    c.end({ status: 'failed', error: { message: 'usage limit reached' } });
    assert.equal(c.e.state.autoContinueAt, NOW + 600_000);
    assert.deepEqual(c.e.state.queue, ['later']);
    mock.timers.tick(602_000);
    assert.equal(c.of('turn/start').length, 1);
    mock.timers.tick(2000);
    await settle();
    assert.equal(promptText(c.of('turn/start')[1]), 'Continue.');
    assert.equal(c.e.state.autoContinueAt, undefined);
    c.end();
    await settle();
    assert.equal(promptText(c.of('turn/start')[2]), 'later');
  });

  test('Esc, a new prompt, Continue now', async () => {
    start();
    const c = codex({ limitReset: () => NOW / 1000 + 600 });
    assert.equal(c.e.cancelAutoContinue(), false);
    assert.equal(c.e.continueNow(), false);
    await limitTurn(c);
    assert.equal(c.e.cancelAutoContinue(), true);
    assert.equal(infos(c.e.state.entries).at(-1), 'Automatic continue cancelled');
    await limitTurn(c);
    await c.e.send('something else');
    assert.equal(c.e.state.autoContinueAt, undefined);
    c.end();
    await limitTurn(c);
    const n = c.of('turn/start').length;
    assert.equal(c.e.continueNow(), true);
    await settle();
    assert.equal(c.of('turn/start').length, n + 1);
    c.end();
    mock.timers.tick(700_000);
    await settle();
    assert.equal(c.of('turn/start').length, n + 1, 'the timer went with it');
  });

  test('not known, over a day out, or the session is being moved: it does not wait', async () => {
    start();
    for (const [opts, said] of [[{}, false], [{ limitReset: () => NOW / 1000 + 90_000 }, true], [{ limitReset: () => NOW / 1000 + 600, onLimit: () => true }, false]] as const) {
      const c = codex(opts);
      await limitTurn(c);
      assert.equal(c.e.state.autoContinueAt, undefined);
      assert.equal(infos(c.e.state.entries).some((t) => t.startsWith('Automatic continue stopped')), said);
    }
  });

  test('Antigravity: a prompt refused by the limit', async () => {
    start();
    const a = agy({ limitReset: () => NOW / 1000 + 600 }, { 'session/prompt': () => Promise.reject(new Error('RESOURCE_EXHAUSTED: quota exceeded')) });
    await a.e.send('go');
    await settle();
    assert.equal(a.e.state.autoContinueAt, NOW + 600_000);
  });

  test('planReset: the five hours, the week when that ran out, never a time gone by', () => {
    const w = { five_hour: { pct: 100, resetsAt: 2000 }, seven_day: { pct: 60, resetsAt: 9000 } };
    assert.equal(planReset(w, 1_000_000), 2000);
    assert.equal(planReset({ ...w, seven_day: { pct: 100, resetsAt: 9000 } }, 1_000_000), 9000);
    assert.equal(planReset(w, 3_000_000), undefined);
    assert.equal(planReset(undefined), undefined);
  });
});

describe('Antigravity: /compact', () => {
  const native = (a: ReturnType<typeof agy>) => a.up({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact' }, { name: 'plan' }] });
  const talked = async (a: ReturnType<typeof agy>) => {
    native(a);
    await a.e.send('go');
    a.say('message', 'Done.');
    await a.end();
    a.e.state.ctxTokens = 5000;
  };

  test('runs agy\'s own, once in the menu; what queued goes after', async () => {
    const a = agy();
    await talked(a);
    assert.equal(a.e.state.commands.filter((c) => c.name === 'compact').length, 1);
    await a.e.send('/compact keep the names');
    await a.e.send('next');
    await settle();
    assert.ok(a.e.state.busy && a.e.state.compacting);
    assert.equal(promptText(a.of('session/prompt')[1]), '/compact keep the names');
    await a.end();
    assert.equal(a.e.state.ctxTokens, 0);
    assert.ok(a.e.state.entries.some((e) => e.kind === 'info' && e.tone === 'compact'));
    assert.deepEqual(replies(a.e.state.entries), [{ text: 'Done.' }], 'the chat stays');
    assert.equal(promptText(a.of('session/prompt')[2]), 'next');
  });

  test('Esc and a failure leave the conversation as it was', async () => {
    const a = agy();
    await talked(a);
    await a.e.send('/compact');
    await settle();
    a.e.interrupt();
    await a.end({ stopReason: 'cancelled' });
    assert.equal(infos(a.e.state.entries).at(-1), 'Compaction canceled.');
    assert.equal(a.e.state.ctxTokens, 5000);
    assert.equal(a.e.state.busy, false);
  });

  test('an agy without one: the summary starts a new conversation with the next message', async () => {
    let made = 0;
    const a = agy({}, { 'session/new': () => ({ sessionId: `S${++made}` }) });
    await talked(a);
    a.up({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'plan' }] });
    (a.e as any).askCopy = async () => ({ text: 'We fixed it.' });
    await a.e.send('/compact');
    await settle();
    assert.equal(a.e.state.sessionId, 'S1', 'the old one until the next message, so a restart loses nothing');
    await a.e.send('/compact');
    assert.equal(infos(a.e.state.entries).at(-1), 'Nothing to compact yet.');
    await a.e.send('carry on');
    await settle();
    assert.equal(a.e.state.sessionId, 'S2');
    assert.match(promptText(a.of('session/prompt').at(-1)), /<earlier-conversation>[\s\S]*We fixed it\.[\s\S]*carry on/);
  });

  test('nothing to compact', async () => {
    const a = agy();
    await a.e.send('/compact');
    assert.deepEqual(infos(a.e.state.entries), ['Nothing to compact yet.']);
  });
});

describe('Opening a saved conversation as a fork', () => {
  const turn = (id: string, status = 'completed') => ({ id, status, items: [{ type: 'userMessage', id: `u${id}`, content: [{ type: 'text', text: `ask ${id}` }] }, { type: 'agentMessage', id: `a${id}`, text: `answer ${id}` }] });

  test('Codex: read without resuming it, forked at its last finished turn by the first prompt', async () => {
    const c = codex({}, {
      'thread/turns/list': () => ({ data: [turn('1'), turn('2'), turn('3', 'inProgress')] }),
      'thread/read': () => ({ thread: { name: 'The original' } }),
      'thread/fork': () => ({ thread: { id: 'F' } }),
    });
    await c.e.load('T0', undefined, { sessionId: 'T0', fork: true });
    assert.deepEqual(replies(c.e.state.entries).map((r) => r.text), ['answer 1', 'answer 2']);
    assert.equal(infos(c.e.state.entries).at(-1), 'Forked from The original');
    assert.deepEqual(c.e.pendingPlan(), { sessionId: 'T0', at: '2', fork: true });
    assert.equal(c.of('thread/resume').length, 0);
    await c.e.send('go');
    assert.equal(c.of('thread/fork')[0].lastTurnId, '2');
    assert.deepEqual(c.e.pendingPlan(), { sessionId: 'F' });
  });

  test('Antigravity: agy copies it whole; an agy that will not gets it as text', async () => {
    for (const can of [true, false]) {
      let a!: ReturnType<typeof agy>;
      a = agy({}, {
        'session/load': () => (a.up({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'ask' } }), a.say('message', 'answer'), {}),
        'session/fork': () => { if (!can) throw new Error('no'); return { sessionId: 'F' }; },
      });
      await a.e.load('S0', undefined, { sessionId: 'S0', fork: true });
      assert.deepEqual(replies(a.e.state.entries), [{ text: 'answer' }]);
      assert.equal(a.e.state.sessionId, can ? 'F' : undefined);
      await a.e.send('go');
      await settle();
      const [p] = a.of('session/prompt');
      assert.equal(p.sessionId, can ? 'F' : 'S1');
      assert.equal(promptText(p).includes('<earlier-conversation>'), !can);
    }
  });
});

test('takeQueued: messages together, a slash command by itself', () => {
  const q = ['a', 'b', '/compact', 'c'];
  assert.deepEqual([takeQueued(q), takeQueued(q), takeQueued(q), q.length], ['a\n\nb', '/compact', 'c', 0]);
});

describe('memoryFilesFor', () => {
  const dirs = { claude: join('H', '.claude'), codex: join('H', '.codex'), gemini: join('H', '.gemini') };
  const repo = resolve('/w/repo');
  const cwd = join(repo, 'app');
  const paths = (engine: 'claude' | 'codex' | 'antigravity', isRepo = (d: string) => d === repo) => memoryFilesFor(engine, cwd, dirs, isRepo).map((f) => f.path);
  test('Claude Code: every folder above, the local file and auto memory', () => {
    const p = paths('claude');
    assert.equal(p[0], join('H', '.claude', 'CLAUDE.md'));
    for (const f of [join(cwd, 'CLAUDE.md'), join(cwd, '.claude', 'CLAUDE.md'), join(cwd, 'CLAUDE.local.md'), join(resolve('/w'), 'CLAUDE.md')]) assert.ok(p.includes(f), f);
    assert.match(p.at(-1)!, /MEMORY\.md$/);
    assert.ok(!p.some((x) => /AGENTS|GEMINI/.test(x)));
  });
  test('Codex: AGENTS.md and its override up to the repository, then CLAUDE.md', () => {
    const p = paths('codex');
    assert.equal(p[0], join('H', '.codex', 'AGENTS.md'));
    for (const d of [cwd, repo]) for (const f of ['AGENTS.md', 'AGENTS.override.md', 'CLAUDE.md']) assert.ok(p.includes(join(d, f)), join(d, f));
    assert.ok(!p.includes(join(resolve('/w'), 'AGENTS.md')) && !p.some((x) => /GEMINI|MEMORY/.test(x)));
    assert.ok(!paths('codex', () => false).includes(join(repo, 'AGENTS.md')), 'no repository: the folder only');
  });
  test('Antigravity: GEMINI.md and AGENTS.md', () => {
    const p = paths('antigravity');
    assert.equal(p[0], join('H', '.gemini', 'GEMINI.md'));
    for (const f of ['GEMINI.md', join('.gemini', 'GEMINI.md'), 'AGENTS.md', 'CLAUDE.md']) assert.ok(p.includes(join(cwd, f)), f);
    assert.ok(!p.some((x) => /override|MEMORY/.test(x)));
  });
});

describe('Antigravity and Codex: modes and asks', async () => {
  const { acpInitialMode } = await import('../src/core/acpEngine');
  const OPTIONS = [{ optionId: 'once', kind: 'allow_once' }, { optionId: 'always', kind: 'allow_always' }, { optionId: 'no', kind: 'reject_once' }];
  const ask = (e: any, toolCall: any, options = OPTIONS) => {
    const answer = e.onRequest('session/request_permission', { toolCall, options }) as Promise<any>;
    return { answer, box: e.state.pending as any };
  };
  const EDIT = { toolCallId: 't1', name: 'replace_file_content', kind: 'edit', title: 'Edit a.ts', content: [{ type: 'diff', path: 'a.ts', oldText: 'a', newText: 'b' }] };
  const RUN = { toolCallId: 't2', name: 'run_command', kind: 'execute', title: 'npm test', args: { CommandLine: 'npm test' } };

  test('acpInitialMode: its own modes stay, the others become the nearest', () => {
    for (const m of ['default', 'acceptEdits', 'auto', 'plan'] as const) assert.equal(acpInitialMode(m), m);
    assert.equal(acpInitialMode('bypassPermissions'), 'auto');
    assert.equal(acpInitialMode('dontAsk'), 'default');
    assert.equal(acpInitialMode(), 'default');
  });
  test('the start mode reaches agy; with none given, agy\u2019s own shows', async () => {
    const at = (currentModeId: string) => ({ 'session/new': () => ({ sessionId: 'S1', modes: { currentModeId } }) });
    const a = agy({ mode: 'auto' }, at('default'));
    await a.e.send('go');
    assert.deepEqual(a.of('session/set_mode'), [{ sessionId: 'S1', modeId: 'auto' }]);
    const b = agy({}, at('accept-edits'));
    await b.e.send('go');
    assert.equal(b.e.state.mode, 'acceptEdits');
    assert.equal(b.of('session/set_mode').length, 0);
    // You want to be asked, agy starts in auto: it is told.
    const c = agy({ mode: 'default' }, at('auto'));
    await c.e.send('go');
    assert.equal(c.e.state.mode, 'default');
    assert.deepEqual(c.of('session/set_mode'), [{ sessionId: 'S1', modeId: 'default' }]);
  });
  test('an edit offers accept edits, and taking it switches agy too', async () => {
    const a = agy();
    await a.e.send('go');
    const { answer, box } = ask(a.e, EDIT);
    assert.match(box.tool, /Edit/);
    assert.deepEqual(box.suggestions?.map((s: any) => [s.type, s.mode]), [['setMode', 'acceptEdits']]);
    a.e.respond(box.id, { behavior: 'allow', always: true, mode: 'acceptEdits', user: true });
    assert.equal((await answer).outcome.optionId, 'once');
    assert.equal(a.e.state.mode, 'acceptEdits');
    assert.deepEqual(a.of('session/set_mode'), [{ sessionId: 'S1', modeId: 'accept-edits' }]);
  });
  test('a command offers not to ask again only when agy can remember it', async () => {
    const a = agy();
    await a.e.send('go');
    const one = ask(a.e, RUN);
    assert.equal(one.box.tool, 'Bash');
    assert.equal(one.box.suggestions?.[0].type, 'addRules');
    a.e.respond(one.box.id, { behavior: 'allow', always: true, user: true });
    assert.equal((await one.answer).outcome.optionId, 'always');
    const two = ask(a.e, { ...RUN, toolCallId: 't3' }, OPTIONS.filter((o) => o.kind !== 'allow_always'));
    assert.equal(two.box.suggestions, undefined);
    a.e.respond(two.box.id, { behavior: 'allow', user: true });
    await two.answer;
    assert.equal(a.e.state.mode, 'default');
  });
  test('Codex: accept edits from the box switches the session', async () => {
    const c = codex();
    await c.e.send('go');
    c.on('item/started', { item: { type: 'fileChange', id: 'f1', changes: [{ path: 'a.ts', kind: { type: 'add' }, diff: 'x' }] } });
    const answer = (c.e as any).onRequest('item/fileChange/requestApproval', { itemId: 'f1' }) as Promise<any>;
    c.e.respond((c.e.state.pending as any).id, { behavior: 'allow', always: true, mode: 'acceptEdits', user: true });
    assert.equal((await answer).decision, 'acceptForSession');
    assert.equal(c.e.state.mode, 'acceptEdits');
  });
});
