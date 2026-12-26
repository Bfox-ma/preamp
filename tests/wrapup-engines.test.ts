// The wrap-up (src/core/wrapup.ts) on the three real engines, each against a stand-in for its agent's process: which
// turn is followed, what goes to the agent and in what order, and that every short end sends no /compact.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AcpEngine } from '../src/core/acpEngine';
import { CodexEngine } from '../src/core/codexEngine';
import type { Engine } from '../src/core/engine';
import { Session } from '../src/core/session';
import { CODEX_COMPACT_PROMPT, HANDOFF, KEEP, Wrapup } from '../src/core/wrapup';

const cwd = mkdtempSync(join(tmpdir(), 'quill-wrapup-'));
process.on('exit', () => rmSync(cwd, { recursive: true, force: true }));
const settle = async () => { for (let i = 0; i < 15; i++) await new Promise<void>((r) => setImmediate(r)); };
const open: Engine[] = [];
afterEach(() => open.splice(0).forEach((e) => e.dispose()));

type End = 'ok' | 'stopped' | 'failed';
type Rig = {
  e: Engine;
  w: Wrapup;
  /** What the agent got to do, oldest first; '/compact' for a compaction. */
  got: string[];
  /** The agent ends the turn it is on. */
  end(how?: End, more?: { compacted?: boolean }): Promise<void>;
  /** Interrupts the agent was asked for. */
  stops(): number;
  ask(): void;
};
const COMPACT = { claude: `/compact ${KEEP}`, codex: '/compact', antigravity: `/compact ${KEEP}` };

function rig(kind: 'claude' | 'codex' | 'antigravity', opts: object = {}): Rig {
  const got: string[] = [];
  let e: Engine;
  let end: Rig['end'];
  let stops = 0;
  let sub = 0;
  if (kind === 'claude') {
    const s = new Session(cwd, opts);
    const x = s as any;
    let on: string[] = [];
    x.q = { interrupt: async () => void stops++, getContextUsage: async () => ({}) };
    x.inbox = { push: (m: any) => (on.push(m.uuid), got.push(m.message.content)), close() {} };
    end = async (how = 'ok', more = {}) => {
      if (more.compacted ?? (how === 'ok' && got.at(-1)!.startsWith('/compact'))) x.handle({ type: 'system', subtype: 'compact_boundary' });
      x.handle({ type: 'result', subtype: how === 'stopped' ? 'error_during_execution' : 'success', is_error: how === 'failed', user_message_uuids: on.splice(0), duration_ms: 1 });
      await settle();
    };
    e = s;
  } else if (kind === 'codex') {
    const c = new CodexEngine(cwd, opts);
    let n = 0;
    let turn = '';
    const on = (m: string, p: any) => (c as any).onNotify(m, p);
    const srv = {
      request: async (m: string, p: any) => {
        if (m === 'thread/start') return { thread: { id: 'T' } };
        if (m === 'turn/interrupt') return void stops++;
        if (m === 'turn/steer') return void got.push(`steer: ${p.input[0].text}`);
        if (m === 'turn/start') return got.push(p.input[0].text), { turn: { id: (turn = `t${++n}`) } };
        if (m === 'thread/compact/start') return got.push('/compact'), (turn = `c${++n}`), setImmediate(() => on('turn/started', { threadId: 'T', turn: { id: `c${n}` } })), {};
        return {};
      },
      notify() {},
      close() {},
    };
    Object.assign(c, { srv, ready: Promise.resolve() });
    end = async (how = 'ok', more = {}) => {
      if (more.compacted ?? (how === 'ok' && got.at(-1) === '/compact')) on('item/completed', { item: { type: 'contextCompaction', id: `i${n}` } });
      on('turn/completed', { threadId: 'T', turn: { id: turn, status: { ok: 'completed', stopped: 'interrupted', failed: 'failed' }[how] } });
      await settle();
    };
    e = c;
  } else {
    const a = new AcpEngine(cwd, opts);
    const turns: ((r: any) => void)[] = [];
    const srv = {
      request: async (m: string, p: any) => (m === 'session/new' ? { sessionId: 'S' } : m === 'session/prompt' ? (got.push(p.prompt[0].text), new Promise((r) => turns.push(r))) : {}),
      notify: (m: string) => void (m === 'session/cancel' && stops++),
      close() {},
    };
    Object.assign(a, { srv, ready: Promise.resolve() });
    (a as any).onUpdate({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact' }] });
    end = async (how = 'ok') => {
      await settle();
      turns.shift()!({ stopReason: { ok: 'end_turn', stopped: 'cancelled', failed: 'refusal' }[how] });
      await settle();
    };
    e = a;
  }
  open.push(e);
  const w = new Wrapup(e, 'X', () => {});
  return { e, w, got, end, stops: () => stops, ask: () => void e.hostAsk('Bash', `box ${++sub}`, {}) };
}
/** A session that has had its first turn. */
async function talked(kind: Parameters<typeof rig>[0], opts?: object) {
  const r = rig(kind, opts);
  void r.e.send('first');
  await settle();
  await r.end();
  r.e.state.ctxTokens = 5000;
  r.got.length = 0;
  return r;
}
const press = async (r: Rig) => (r.w.press(), await settle());
const say = async (r: Rig, text: string, queue?: boolean) => (void r.e.send(text, { queue }), await settle());
const said = (r: Rig) => r.e.state.entries.flatMap((x) => (x.kind === 'info' ? [x.text] : []));
const count = (r: Rig, re: RegExp) => said(r).filter((t) => re.test(t)).length;
const NOT = /not compacted/;

for (const kind of ['claude', 'codex', 'antigravity'] as const)
  describe(kind, () => {
    const compact = COMPACT[kind];

    test('the note, then the compaction once the note ended well; both in the chat', async () => {
      const r = await talked(kind);
      await press(r);
      assert.deepEqual(r.got, [HANDOFF]);
      assert.equal(r.w.line, 'Writing a handoff note');
      await r.end();
      assert.deepEqual(r.got, [HANDOFF, compact]);
      assert.equal(r.w.line, 'Compacting with X');
      assert.equal(r.e.state.busy, true, 'a session that compacts for the wrap-up is at work');
      await r.end();
      assert.equal(r.w.line, undefined);
      assert.equal(r.e.state.busy, false);
      assert.equal(count(r, NOT), 0);
      assert.equal(count(r, /^Conversation compacted$/), 1);
      const users = r.e.state.entries.filter((x) => x.kind === 'user').map((x) => x.text);
      assert.ok(users.includes(HANDOFF));
      assert.ok(users.includes(compact) || r.e.state.entries.some((x) => x.kind === 'cmd' && x.cmd === compact));
    });

    test('a second press, at any step, does nothing', async () => {
      const r = await talked(kind);
      r.w.press();
      await press(r);
      await r.end();
      await press(r);
      await r.end();
      assert.deepEqual(r.got, [HANDOFF, compact]);
      assert.equal(r.e.state.queue.length, 0);
    });

    test('while busy: messages queued before go first, ones after go last, each once, and only the note counts', async () => {
      const r = await talked(kind);
      await say(r, 'work');
      await say(r, 'before 1', true);
      await say(r, 'before 2', true);
      await press(r);
      await say(r, 'after', true);
      assert.equal(r.w.line, 'Waiting for this step to finish');
      assert.deepEqual(r.got, ['work']);
      await r.end();
      assert.equal(r.w.line, 'Waiting for this step to finish', "your messages' turn is not the note's");
      await r.end();
      assert.equal(r.w.line, 'Writing a handoff note');
      await r.end();
      assert.equal(r.w.line, 'Compacting with X');
      await r.end();
      assert.equal(r.w.line, undefined);
      await r.end();
      assert.deepEqual(r.got, ['work', 'before 1\n\nbefore 2', HANDOFF, compact, 'after']);
    });

    test('a failed turn before the note does not end the wrap-up', async () => {
      const r = await talked(kind);
      await say(r, 'work');
      await press(r);
      await r.end('failed');
      assert.deepEqual(r.got, ['work', HANDOFF]);
    });

    test('while a box waits with no turn running: it goes after the answer', async () => {
      const r = await talked(kind);
      r.ask();
      await press(r);
      assert.deepEqual(r.got, []);
      assert.equal(r.w.line, 'Waiting for this step to finish');
      r.e.respond(r.e.state.pending!.id, { behavior: 'allow', user: true } as never);
      await settle();
      assert.deepEqual(r.got, [HANDOFF]);
    });

    test('while a box waits in a turn: it goes after that turn', async () => {
      const r = await talked(kind);
      await say(r, 'work');
      r.ask();
      await press(r);
      r.e.respond(r.e.state.pending!.id, { behavior: 'allow', user: true } as never);
      await settle();
      assert.deepEqual(r.got, ['work']);
      await r.end();
      assert.deepEqual(r.got, ['work', HANDOFF]);
    });

    test('Stop while it waits: it never goes out, and that is said once', async () => {
      const r = await talked(kind);
      await say(r, 'work');
      await press(r);
      r.w.stop();
      r.e.interrupt();
      assert.equal(r.w.line, undefined);
      await r.end('stopped');
      assert.deepEqual([r.got, r.e.state.queue], [['work'], []]);
      assert.equal(count(r, NOT), 1);
    });

    test('Stop while the note is written: no compaction, also when the note ended well just then', async () => {
      for (const how of ['stopped', 'ok'] as const) {
        const r = await talked(kind);
        await press(r);
        r.w.stop();
        r.e.interrupt();
        assert.equal(r.stops(), 1);
        await r.end(how, { compacted: false });
        assert.deepEqual(r.got, [HANDOFF]);
        assert.equal(r.w.line, undefined);
        assert.equal(count(r, NOT), 1);
        await press(r);
        assert.deepEqual(r.got, [HANDOFF, HANDOFF], 'it can start again');
      }
    });

    test('Stop during the compaction: the agent is asked to stop, and it is said once', async () => {
      const r = await talked(kind);
      await press(r);
      await r.end();
      r.w.stop();
      r.e.interrupt();
      assert.equal(r.stops(), 1);
      await r.end('stopped');
      assert.equal(count(r, /^Compacting was stopped/), 1);
      assert.deepEqual([r.w.line, r.e.state.busy, !!r.e.state.compacting], [undefined, false, false]);
    });

    test('a failed note: no compaction, said once; a queued message still goes', async () => {
      const r = await talked(kind);
      await press(r);
      await say(r, 'after', true);
      await r.end('failed');
      assert.deepEqual(r.got, [HANDOFF, 'after']);
      assert.equal(count(r, /not finished.*not compacted/), 1);
      assert.equal(r.w.line, undefined);
    });

    test('the session closes, or the conversation is cleared, mid-way: nothing more is sent or said', async () => {
      for (const busy of [false, true]) {
        const r = await talked(kind);
        if (busy) await say(r, 'work');
        await press(r);
        const n = r.got.length;
        r.w.reset();
        r.e.dispose();
        await r.end('ok', { compacted: false }).catch(() => {});
        assert.equal(r.got.length, n);
        assert.deepEqual([r.w.line, count(r, NOT)], [undefined, 0]);
      }
    });

    test('the account changes: the waiting note is taken back and it is said; a running compaction ends by itself', async () => {
      const r = await talked(kind);
      await say(r, 'work');
      await press(r);
      r.w.reset('The account changed.');
      assert.deepEqual([r.w.line, r.e.state.queue, count(r, NOT), count(r, /^The account changed\.$/)], [undefined, [], 0, 1]);
      await r.end();
      await press(r);
      await r.end();
      r.w.reset('The account changed.');
      assert.equal(r.w.line, 'Compacting with X');
      await r.end();
      assert.equal(r.w.line, undefined);
    });

    test('taking the queued note back by hand ends it', async () => {
      const r = await talked(kind);
      await say(r, 'work');
      await say(r, 'mine', true);
      await press(r);
      r.e.unqueue(1);
      assert.deepEqual([r.w.line, r.e.state.queue, count(r, NOT)], [undefined, ['mine'], 1]);
    });

    test('refused: nothing sent yet, loading, compacting already', async () => {
      const r = await talked(kind);
      for (const [k, v] of [['ctxTokens', 0], ['loading', { sessionId: 's', since: 0 }], ['compacting', true]] as const) {
        const was = r.e.state[k];
        Object.assign(r.e.state, { [k]: v });
        await press(r);
        assert.deepEqual([r.got, r.w.line], [[], undefined], k);
        Object.assign(r.e.state, { [k]: was });
      }
    });

    test('an agent that is never started: it ends as failed, not stuck', async () => {
      const r = rig(kind, { noClaude: 'Demo' });
      if (kind === 'claude') (r.e as any).q = undefined;
      r.e.state.ctxTokens = 5000;
      await press(r);
      assert.deepEqual([r.got, r.w.line, count(r, NOT)], [[], undefined, 1]);
    });
  });

describe('Claude', () => {
  test('a message sent into the note is answered after it: the compaction waits for that, ahead of the queue', async () => {
    const r = await talked('claude');
    await press(r);
    const [note] = (r.e as any).inflight;
    await say(r, 'one more thing');
    await say(r, 'later', true);
    (r.e as any).handle({ type: 'result', subtype: 'success', user_message_uuids: [note], duration_ms: 1 });
    await settle();
    assert.equal(r.w.line, 'Waiting for this step to finish');
    assert.deepEqual(r.e.state.queue, [COMPACT.claude, 'later']);
    await r.end('ok', { compacted: false });
    assert.equal(r.w.line, 'Compacting with X');
    await r.end();
    assert.deepEqual(r.got, [HANDOFF, 'one more thing', COMPACT.claude, 'later']);
  });

  test('a turn Claude Code starts itself is not the note', async () => {
    const r = await talked('claude');
    await press(r);
    (r.e as any).handle({ type: 'result', subtype: 'success', duration_ms: 1 });
    await settle();
    assert.equal(r.w.line, 'Writing a handoff note');
    await r.end();
    assert.deepEqual(r.got, [HANDOFF, COMPACT.claude]);
  });

  test('a /compact that ends without compacting is a failure', async () => {
    const r = await talked('claude');
    await press(r);
    await r.end();
    await r.end('ok', { compacted: false });
    assert.equal(count(r, /^Compacting failed/), 1);
  });

  test('the process ends during the note: failed', async () => {
    const r = await talked('claude');
    await press(r);
    (r.e as any).finishTurn();
    assert.equal(count(r, /not finished/), 1);
    assert.deepEqual(r.got, [HANDOFF]);
  });

  test('a typed /compact is as it was', async () => {
    const r = await talked('claude');
    await say(r, '/compact keep the names');
    await say(r, '/compact');
    assert.deepEqual([r.got, r.e.state.queue], [['/compact keep the names'], ['/compact']]);
    await r.end();
    assert.deepEqual([r.got[1], r.w.line], ['/compact', undefined]);
  });
});

describe('Codex', () => {
  const config = async (opts = {}) => {
    const c = new CodexEngine(cwd, opts);
    open.push(c);
    const sent: Record<string, any> = {};
    const srv = { request: async (m: string, p: any) => ((sent[m] = p), m === 'turn/start' ? { turn: { id: 't' } } : m === 'thread/turns/list' ? { data: [] } : { thread: { id: 'T' } }), notify() {}, close() {} };
    Object.assign(c, { srv, ready: Promise.resolve() });
    return { c, sent };
  };
  test('the compaction prompt is in the config of a started, a resumed and a forked thread', async () => {
    const a = await config();
    await a.c.send('hi');
    assert.equal(a.sent['thread/start'].config.compact_prompt, CODEX_COMPACT_PROMPT);
    const b = await config();
    await b.c.load('T');
    assert.equal(b.sent['thread/resume'].config.compact_prompt, CODEX_COMPACT_PROMPT);
    const f = await config();
    await f.c.forkFrom({ sessionId: 'T', forkPoint: 't', cwd }, []);
    await f.c.send('hi');
    assert.equal(f.sent['thread/fork'].config.compact_prompt, CODEX_COMPACT_PROMPT);
  });

  test('a typed /compact is not busy, takes no wrap-up beside it, and the next turn is its own', async () => {
    const r = await talked('codex');
    await say(r, '/compact');
    assert.deepEqual([r.got, r.e.state.busy], [['/compact'], false]);
    await press(r);
    assert.deepEqual([r.got.length, r.w.line], [1, undefined]);
    await r.end();
    assert.equal(!!r.e.state.compacting, false);
    await press(r);
    assert.equal(r.w.line, 'Writing a handoff note');
  });

  test('a message during its compaction waits instead of steering', async () => {
    const r = await talked('codex');
    await press(r);
    await r.end();
    await say(r, 'next');
    assert.deepEqual(r.e.state.queue, ['next']);
    await r.end();
    assert.deepEqual(r.got, [HANDOFF, '/compact', 'next']);
  });

  test("another turn's end does not end the note", async () => {
    const r = await talked('codex');
    await press(r);
    (r.e as any).onNotify('turn/completed', { threadId: 'sub', turn: { id: 'other', status: 'completed' } });
    await settle();
    assert.deepEqual([r.got, r.w.line], [[HANDOFF], 'Writing a handoff note']);
  });

  test('Stop before the compaction has a turn: it is stopped as soon as it has one', async () => {
    const r = await talked('codex');
    r.w.press();
    await settle();
    (r.e as any).onNotify('turn/completed', { turn: { id: 't2', status: 'completed' } });
    r.w.stop();
    r.e.interrupt();
    assert.equal(r.stops(), 0);
    await settle();
    assert.equal(r.stops(), 1);
  });

  test('in plan mode the note is not asked for as a plan, and raises no plan box', async () => {
    const r = await talked('codex', { planReview: true, mode: 'plan' });
    await press(r);
    assert.deepEqual(r.got, [HANDOFF]);
    (r.e as any).onNotify('item/completed', { item: { type: 'agentMessage', id: 'm', text: `# Handoff plan\n\n${'- a step of it\n'.repeat(40)}` } });
    await r.end();
    assert.equal(r.e.state.pending, undefined);
    assert.equal(r.got.at(-1), '/compact');
  });
});
