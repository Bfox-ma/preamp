// The wrap-up (src/core/wrapup.ts) on the three real engines, each against a stand-in for its agent's process: which
// turn is followed, what goes to the agent and in what order, and that every short end sends no /compact.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AcpEngine } from '../src/core/acpEngine';
import { CodexEngine } from '../src/core/codexEngine';
import type { Engine } from '../src/core/engine';
import { Session } from '../src/core/session';
import { HANDOFF, KEEP, Wrapup } from '../src/core/wrapup';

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
  end(how?: End, more?: { compacted?: boolean; text?: string }): Promise<void>;
  /** Interrupts the agent was asked for: the turn each names, where it names one. */
  stops(): string[];
  ask(): void;
};
const COMPACT = { claude: `/compact ${KEEP}`, codex: '/compact', antigravity: `/compact ${KEEP}` };

function rig(kind: 'claude' | 'codex' | 'antigravity', opts: object = {}): Rig {
  const got: string[] = [];
  let e: Engine;
  let end: Rig['end'];
  const stops: string[] = [];
  let sub = 0;
  if (kind === 'claude') {
    const s = new Session(cwd, opts);
    const x = s as any;
    let on: string[] = [];
    x.q = { interrupt: async () => void stops.push(''), getContextUsage: async () => ({}), setModel: async () => {} };
    x.inbox = { push: (m: any) => (on.push(m.uuid), got.push(m.message.content)), close() {} };
    end = async (how = 'ok', more = {}) => {
      const compact = got.at(-1)!.startsWith('/compact');
      const text = more.text ?? (compact ? '' : 'Reply.');
      if (text) x.handle({ type: 'assistant', uuid: 'a', parent_tool_use_id: null, message: { id: 'm', content: [{ type: 'text', text }] } });
      if (more.compacted ?? (how === 'ok' && compact)) x.handle({ type: 'system', subtype: 'compact_boundary' });
      x.handle({ type: 'result', subtype: how === 'stopped' ? 'error_during_execution' : 'success', is_error: how === 'failed', result: text, user_message_uuids: on.splice(0), duration_ms: 1 });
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
        if (m === 'turn/interrupt') return void stops.push(p.turnId);
        if (m === 'turn/steer') return void got.push(`steer: ${p.input[0].text}`);
        if (m === 'turn/start') return got.push(p.input[0].text), { turn: { id: (turn = `t${++n}`) } };
        if (m === 'thread/compact/start') return got.push('/compact'), (turn = `c${++n}`), setImmediate(() => (on('turn/started', { threadId: 'T', turn: { id: `c${n}` } }), on('item/started', { threadId: 'T', turnId: `c${n}`, item: { type: 'contextCompaction', id: `i${n}` } }))), {};
        return {};
      },
      notify() {},
      close() {},
    };
    Object.assign(c, { srv, ready: Promise.resolve() });
    end = async (how = 'ok', more = {}) => {
      const compact = got.at(-1) === '/compact';
      const text = more.text ?? 'Reply.';
      if (text && !compact) on('item/completed', { threadId: 'T', turnId: turn, item: { type: 'agentMessage', id: `m${n}`, text } });
      if (more.compacted ?? (how === 'ok' && compact)) on('item/completed', { threadId: 'T', turnId: turn, item: { type: 'contextCompaction', id: `i${n}` } });
      on('turn/completed', { threadId: 'T', turn: { id: turn, status: { ok: 'completed', stopped: 'interrupted', failed: 'failed' }[how] } });
      await settle();
    };
    e = c;
  } else {
    const a = new AcpEngine(cwd, opts);
    const turns: ((r: any) => void)[] = [];
    const srv = {
      request: async (m: string, p: any) => (m === 'session/new' ? { sessionId: 'S' } : m === 'session/prompt' ? (got.push(p.prompt[0].text), new Promise((r) => turns.push(r))) : {}),
      notify: (m: string) => void (m === 'session/cancel' && stops.push('')),
      close() {},
    };
    Object.assign(a, { srv, ready: Promise.resolve() });
    (a as any).onUpdate({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact' }] });
    const up = (u: any) => (a as any).onUpdate(u, 'S');
    end = async (how = 'ok', more = {}) => {
      await settle();
      const compact = got.at(-1)!.startsWith('/compact');
      const text = more.text ?? 'Reply.';
      if (text) up({ sessionUpdate: 'agent_message_chunk', messageId: `m${got.length}`, content: { type: 'text', text } });
      if (more.compacted ?? (how === 'ok' && compact)) up({ sessionUpdate: 'usage_update', used: 900, size: 100_000 });
      turns.shift()!({ stopReason: { ok: 'end_turn', stopped: 'cancelled', failed: 'refusal' }[how] });
      await settle();
    };
    e = a;
  }
  open.push(e);
  const w = new Wrapup(e, () => {});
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
const line = (r: Rig) => r.w.wire?.line;
const count = (r: Rig, re: RegExp) => said(r).filter((t) => re.test(t)).length;
const NOT = /not compacted/;

for (const kind of ['claude', 'codex', 'antigravity'] as const)
  describe(kind, () => {
    const compact = COMPACT[kind];

    test('the note, then the compaction once the note ended well; both in the chat', async () => {
      const r = await talked(kind);
      await press(r);
      assert.deepEqual(r.got, [HANDOFF]);
      assert.equal(line(r), 'Writing a handoff note');
      await r.end();
      assert.deepEqual(r.got, [HANDOFF, compact]);
      assert.equal(line(r), 'Compacting conversation');
      assert.equal(r.e.state.busy, true, 'a session that compacts for the wrap-up is at work');
      await r.end();
      assert.equal(line(r), undefined);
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
      assert.equal(line(r), 'Compact after this turn');
      assert.deepEqual(r.got, ['work']);
      await r.end();
      assert.equal(line(r), 'Compact after this turn', "your messages' turn is not the note's");
      await r.end();
      assert.equal(line(r), 'Writing a handoff note');
      await r.end();
      assert.equal(line(r), 'Compacting conversation');
      await r.end();
      assert.equal(line(r), undefined);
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
      assert.equal(line(r), 'Compact after this turn');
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
      assert.equal(line(r), undefined);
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
        assert.equal(r.stops().length, 1);
        await r.end(how, { compacted: false });
        assert.deepEqual(r.got, [HANDOFF]);
        assert.equal(line(r), undefined);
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
      assert.equal(r.stops().length, 1);
      await r.end('stopped');
      assert.equal(count(r, /^Compacting was stopped/), 1);
      assert.deepEqual([line(r), r.e.state.busy, !!r.e.state.compacting], [undefined, false, false]);
    });

    test('a failed note: no compaction, said once; a queued message still goes', async () => {
      const r = await talked(kind);
      await press(r);
      await say(r, 'after', true);
      await r.end('failed');
      assert.deepEqual(r.got, [HANDOFF, 'after']);
      assert.equal(count(r, /not finished.*not compacted/), 1);
      assert.equal(line(r), undefined);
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
        assert.deepEqual([line(r), count(r, NOT)], [undefined, 0]);
      }
    });

    test('the account changes: the waiting note is taken back and it is said; a running compaction ends by itself', async () => {
      const r = await talked(kind);
      await say(r, 'work');
      await press(r);
      r.w.reset('The account changed.');
      assert.deepEqual([line(r), r.e.state.queue, count(r, NOT), count(r, /^The account changed\.$/)], [undefined, [], 0, 1]);
      await r.end();
      await press(r);
      await r.end();
      r.w.reset('The account changed.');
      assert.equal(line(r), 'Compacting conversation');
      await r.end();
      assert.equal(line(r), undefined);
    });

    test('taking the queued note back by hand ends it', async () => {
      const r = await talked(kind);
      await say(r, 'work');
      await say(r, 'mine', true);
      await press(r);
      r.e.unqueue(1);
      assert.deepEqual([line(r), r.e.state.queue, count(r, NOT)], [undefined, ['mine'], 1]);
    });

    test('refused: nothing sent yet, loading, compacting already', async () => {
      const r = await talked(kind);
      for (const [k, v] of [['ctxTokens', 0], ['loading', { sessionId: 's', since: 0 }], ['compacting', true]] as const) {
        const was = r.e.state[k];
        Object.assign(r.e.state, { [k]: v });
        await press(r);
        assert.deepEqual([r.got, line(r)], [[], undefined], k);
        Object.assign(r.e.state, { [k]: was });
      }
    });

    test('refused while your own copy of the note is queued: it stays yours', async () => {
      const r = await talked(kind);
      await say(r, 'work');
      await say(r, HANDOFF, true);
      await press(r);
      assert.deepEqual([line(r), r.e.state.queue], [undefined, [HANDOFF]]);
      r.w.stop();
      assert.deepEqual(r.e.state.queue, [HANDOFF]);
    });

    test('Cancel takes back the wrap-up only: the work and your messages go on', async () => {
      const r = await talked(kind);
      await say(r, 'work');
      await say(r, 'mine', true);
      await press(r);
      assert.deepEqual(r.w.wire, { queued: true, line: 'Compact after this turn', row: 1 });
      r.w.cancel();
      assert.deepEqual([line(r), r.e.state.queue, r.e.state.busy, r.stops().length, count(r, NOT)], [undefined, ['mine'], true, 0, 1]);
      await r.end();
      assert.deepEqual(r.got, ['work', 'mine']);
      await r.end();
      await press(r);
      r.w.cancel();
      assert.equal(line(r), 'Writing a handoff note', 'once the note is written, only Stop ends it');
    });

    test('your own copy of the note, queued after the press, is never taken for it: after Cancel, after Stop, or once the note went', async () => {
      const r = await talked(kind);
      await say(r, 'work');
      await press(r);
      await say(r, HANDOFF, true);
      assert.equal(r.w.wire?.row, 0);
      r.w.cancel();
      assert.deepEqual([r.w.wire, r.e.state.queue], [undefined, [HANDOFF]]);
      await r.end();
      assert.deepEqual([r.got, r.w.wire], [['work', HANDOFF], undefined], 'sent as a prompt of yours');
      await r.end();
      assert.deepEqual([r.got.length, r.e.state.busy], [2, false], 'and nothing is compacted after it');

      const s = await talked(kind);
      await say(s, 'work');
      await say(s, 'before', true);
      await press(s);
      await say(s, HANDOFF, true);
      s.e.unqueue(0);
      assert.equal(s.w.wire?.row, 0, 'its place moves with the queue');
      s.w.stop();
      assert.deepEqual([s.w.wire, s.e.state.queue], [undefined, [HANDOFF]]);

      const t = await talked(kind);
      await say(t, 'work');
      await press(t);
      await say(t, HANDOFF, true);
      for (let i = 0; i < 3; i++) await t.end();
      assert.deepEqual([t.got, t.w.wire], [['work', HANDOFF, compact, HANDOFF], undefined]);
      await t.end();
      assert.equal(t.got.length, 4);
    });

    test('a note with nothing in it is not compacted around', async () => {
      const r = await talked(kind);
      await press(r);
      await r.end('ok', { text: '' });
      assert.deepEqual([r.got, count(r, /not finished.*not compacted/)], [[HANDOFF], 1]);
    });

    // Each path through the engine's own handler: none may leave it on with nothing running.
    const held = async () => {
      const r = await talked(kind);
      r.ask();
      await press(r);
      assert.equal(line(r), 'Compact after this turn');
      return r;
    };
    const gone = async (r: Rig) => {
      await settle();
      assert.deepEqual([r.w.wire, r.e.state.queue.includes(HANDOFF), r.got], [undefined, false, []]);
    };
    test('a rewind ends it', async () => {
      const r = await held();
      const first = r.e.state.entries.find((x) => x.kind === 'user')!;
      assert.equal(r.e.rewindChat(first.id!), 'first');
      await gone(r);
    });
    test('/clear ends it, also one that waited in the queue before it', async () => {
      const r = await held();
      await say(r, '/clear');
      await gone(r);
      const q = await talked(kind);
      await say(q, 'work');
      await say(q, '/clear');
      await press(q);
      await q.end();
      assert.deepEqual([q.w.wire, q.got, count(q, NOT)], [undefined, ['work'], 0]);
    });
    test('another conversation loaded into the session ends it, and its queue comes without the note', async () => {
      const r = await held();
      await r.e.load('0b5c1e8a-1d3e-4f2a-9c7b-000000000009').catch(() => {});
      await gone(r);
    });
    test('closing ends it, waiting or at its note', async () => {
      const r = await held();
      r.e.dispose();
      await gone(r);
      const n = await talked(kind);
      await press(n);
      n.e.dispose();
      assert.equal(n.w.wire, undefined);
    });

    test('an agent that is never started: it ends as failed, not stuck', async () => {
      const r = rig(kind, { noClaude: 'Demo' });
      if (kind === 'claude') (r.e as any).q = undefined;
      r.e.state.ctxTokens = 5000;
      await press(r);
      assert.deepEqual([r.got, line(r), count(r, NOT)], [[], undefined, 1]);
    });
  });

describe('Claude', () => {
  test('a message sent into the note is answered after it: the compaction waits for that, ahead of the queue', async () => {
    const r = await talked('claude');
    await press(r);
    const [note] = (r.e as any).inflight;
    await say(r, 'one more thing');
    await say(r, 'later', true);
    (r.e as any).handle({ type: 'result', subtype: 'success', result: 'Note.', user_message_uuids: [note], duration_ms: 1 });
    await settle();
    assert.equal(line(r), 'Compact after this turn');
    assert.deepEqual(r.e.state.queue, [COMPACT.claude, 'later']);
    await r.end('ok', { compacted: false });
    assert.equal(line(r), 'Compacting conversation');
    await r.end();
    assert.deepEqual(r.got, [HANDOFF, 'one more thing', COMPACT.claude, 'later']);
  });

  const result = (r: Rig, more: object) => ((r.e as any).handle({ type: 'result', subtype: 'success', result: 'Note.', duration_ms: 1, ...more }), settle());
  const heard = (r: Rig, ids: object) => (r.e as any).handle({ type: 'assistant', uuid: 'a', parent_tool_use_id: null, message: { id: 'm', content: [{ type: 'text', text: 'Note.' }] }, ...ids });

  test('a result that names only its last message is matched too', async () => {
    const r = await talked('claude');
    await press(r);
    heard(r, {});
    await result(r, { user_message_uuid: (r.e as any).own.running });
    assert.deepEqual(r.got, [HANDOFF, COMPACT.claude]);
  });

  test('a result that names no message ends it as failed, and leaves the session free', async () => {
    for (const more of [{}, { origin: { kind: 'human' } }, { origin: { kind: 'unclassified' } }]) {
      const r = await talked('claude'); // its first turn named its message: this Claude Code can
      await press(r);
      await result(r, more);
      assert.deepEqual([r.got, line(r), count(r, NOT), r.e.state.busy], [[HANDOFF], undefined, 1, false], JSON.stringify(more));
    }
  });

  test('an error result, or one without text, is no note', async () => {
    for (const more of [{ is_error: true }, { result: '' }, { subtype: 'error_max_turns' }]) {
      const r = await talked('claude');
      await press(r);
      heard(r, {});
      await result(r, { user_message_uuids: [(r.e as any).own.running], ...more });
      assert.deepEqual([r.got, line(r), count(r, NOT)], [[HANDOFF], undefined, 1], JSON.stringify(more));
    }
  });

  test('a usage limit on the turn before takes the note back', async () => {
    const r = await talked('claude');
    await say(r, 'work');
    await press(r);
    (r.e as any).limitHit = true;
    await r.end('failed');
    assert.deepEqual([r.got, r.e.state.queue, line(r), count(r, NOT)], [['work'], [], undefined, 1]);
  });

  test('a model change that restarts Claude ends it and says so; a running compaction ends first', async () => {
    const r = await talked('claude');
    (r.e as any).q.setModel = async () => { throw new Error('no'); };
    await press(r);
    r.e.setModel('opus');
    await settle();
    assert.deepEqual([r.w.wire, count(r, /^The new model restarts Claude/)], [undefined, 1]);
    await r.end();
    (r.e as any).stale = false;
    await press(r);
    await r.end();
    r.e.setModel('sonnet');
    await settle();
    assert.equal(line(r), 'Compacting conversation');
  });

  test('a turn Claude Code starts itself is not the note', async () => {
    const r = await talked('claude');
    await press(r);
    for (const is_error of [false, true]) await result(r, { is_error, origin: { kind: 'task-notification' } });
    assert.equal(line(r), 'Writing a handoff note');
    await r.end();
    assert.deepEqual(r.got, [HANDOFF, COMPACT.claude]);
  });

  test('a /compact that ends without compacting is a failure', async () => {
    const r = await talked('claude');
    await press(r);
    await r.end();
    await r.end('ok', { compacted: false });
    assert.equal(count(r, /^The compaction failed, or was not confirmed/), 1);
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
    assert.deepEqual([r.got[1], line(r)], ['/compact', undefined]);
  });
});

describe('Codex', () => {
  test('a typed /compact is not busy, takes no wrap-up beside it, and the next turn is its own', async () => {
    const r = await talked('codex');
    await say(r, '/compact');
    assert.deepEqual([r.got, r.e.state.busy], [['/compact'], false]);
    await press(r);
    assert.deepEqual([r.got.length, line(r)], [1, undefined]);
    await r.end();
    assert.equal(!!r.e.state.compacting, false);
    await press(r);
    assert.equal(line(r), 'Writing a handoff note');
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
    assert.deepEqual([r.got, line(r)], [[HANDOFF], 'Writing a handoff note']);
  });

  test('Stop before the compaction has a turn: it is stopped as soon as it has one', async () => {
    const r = await talked('codex');
    r.w.press();
    await settle();
    (r.e as any).onNotify('item/completed', { threadId: 'T', turnId: 't2', item: { type: 'agentMessage', id: 'm', text: 'Note.' } });
    (r.e as any).onNotify('turn/completed', { turn: { id: 't2', status: 'completed' } });
    r.w.stop();
    r.e.interrupt();
    assert.equal(r.stops().length, 0);
    await settle();
    assert.equal(r.stops().length, 1);
  });
});

describe('Codex: whose turn it is', () => {
  /** turn/start answers when told to; what Codex says meanwhile is about some other turn, or this one. */
  async function slow() {
    const r = await talked('codex');
    const x = r.e as any;
    const starts: { yes(id: string): void; no(): void }[] = [];
    const ask = x.srv.request;
    x.srv.request = (m: string, p: any) => (m === 'turn/start' ? (r.got.push(p.input[0].text), new Promise((yes, no) => starts.push({ yes: (id) => yes({ turn: { id } }), no: () => no(new Error('refused')) }))) : ask(m, p));
    const on = (m: string, turn: object, threadId = 'T') => x.onNotify(m, { threadId, turn });
    const text = (turnId: string) => x.onNotify('item/completed', { threadId: 'T', turnId, item: { type: 'agentMessage', id: turnId, text: 'Note.' } });
    return { r, starts, on, text };
  }

  test("an end that comes before the note's turn has an id: another's is ignored, its own counts once it is known", async () => {
    const { r, starts, on, text } = await slow();
    await press(r);
    on('turn/completed', { id: 'old', status: 'completed' });
    on('turn/completed', { id: 'agent', status: 'completed' }, 'sub');
    text('note');
    on('turn/completed', { id: 'note', status: 'completed' });
    await settle();
    assert.equal(line(r), 'Writing a handoff note');
    starts[0]!.yes('note');
    await settle();
    assert.deepEqual([r.got, line(r)], [[HANDOFF, '/compact'], 'Compacting conversation']);
    const other = await slow();
    await press(other.r);
    other.on('turn/completed', { id: 'old', status: 'completed' });
    other.starts[0]!.yes('note');
    await settle();
    assert.equal(line(other.r), 'Writing a handoff note');
  });

  test('the late refusal of a stopped turn does not fail the note after it', async () => {
    const { r, starts } = await slow();
    await say(r, 'work');
    r.e.interrupt();
    await press(r);
    starts[0]!.no();
    await settle();
    assert.equal(line(r), 'Writing a handoff note');
  });

  test('a turn stopped before it had an id is stopped once it has one, and is never the compaction', async () => {
    const { r, starts, on, text } = await slow();
    await say(r, 'work');
    r.e.interrupt();
    starts[0]!.yes('late');
    await settle();
    assert.deepEqual(r.stops(), ['late']);
    await press(r);
    starts[1]!.yes('note');
    await settle();
    text('note');
    (r.e as any).srv.request = async (m: string, p: any) => (m === 'turn/interrupt' ? void r.stops().push(p.turnId) : {});
    on('turn/completed', { id: 'note', status: 'completed' });
    on('turn/started', { id: 'late' });
    on('turn/started', { id: 'agent' }, 'sub');
    on('turn/started', { id: 'note' });
    r.w.stop();
    r.e.interrupt();
    on('turn/started', { id: 'other' });
    on('turn/started', { id: 'compaction' });
    const names = (turnId: string, threadId = 'T') => (r.e as any).onNotify('item/started', { threadId, turnId, item: { type: 'contextCompaction', id: turnId } });
    names('late');
    names('agent', 'sub');
    assert.deepEqual(r.stops(), ['late'], 'none of these is known to be the compaction: Stop waits for it');
    names('compaction');
    assert.deepEqual(r.stops(), ['late', 'compaction']);
    on('turn/completed', { id: 'agent', status: 'completed' }, 'sub');
    assert.equal(line(r), 'Compacting conversation');
    on('turn/completed', { id: 'compaction', status: 'interrupted' });
    assert.deepEqual([line(r), r.e.state.busy], [undefined, false]);
  });

  test("a message of another turn or thread is not the note's text", async () => {
    const r = await talked('codex');
    await press(r);
    for (const [threadId, turnId] of [['sub', 't2'], ['T', 'other']]) (r.e as any).onNotify('item/completed', { threadId, turnId, item: { type: 'agentMessage', id: `${threadId}${turnId}`, text: 'Not the note.' } });
    await r.end('ok', { text: '' });
    assert.deepEqual([r.got, count(r, /not finished/)], [[HANDOFF], 1]);
  });

  test('an unrelated turn that starts and ends is not the compaction; one that fails before it names itself is', async () => {
    const { r, starts, on, text } = await slow();
    await press(r);
    starts[0]!.yes('note');
    await settle();
    text('note');
    (r.e as any).srv.request = async () => ({});
    on('turn/completed', { id: 'note', status: 'completed' });
    on('turn/started', { id: 'other' });
    on('turn/completed', { id: 'other', status: 'completed' });
    assert.deepEqual([line(r), r.e.state.busy], ['Compacting conversation', true]);
    on('turn/started', { id: 'compaction' });
    on('turn/completed', { id: 'compaction', status: 'failed' });
    assert.deepEqual([line(r), r.e.state.busy, count(r, /^The compaction failed/)], [undefined, false, 1]);
  });

  test("another thread's compaction is no evidence", async () => {
    const r = await talked('codex');
    await press(r);
    await r.end();
    (r.e as any).onNotify('item/completed', { threadId: 'sub', turnId: 'other', item: { type: 'contextCompaction', id: 'z' } });
    await r.end('ok', { compacted: false });
    assert.equal(count(r, /^The compaction failed, or was not confirmed/), 1);
  });

  test('its process ends during the note, or while it waits: over, said once, and the next press starts a new one', async () => {
    // A real process: the engine's own exit handler, and words of an old process that must not reach the new one.
    const js = join(cwd, 'fake-codex.cjs');
    const cmd = join(cwd, 'fake-codex.cmd');
    writeFileSync(js, `
      let turns = 0;
      const say = (x) => process.stdout.write(JSON.stringify(x) + '\\n');
      require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
        const { id, method: m } = JSON.parse(l);
        if (id === undefined) return;
        const turn = { id: 't' + ++turns };
        say({ id, result: m === 'thread/start' ? { thread: { id: 'T' } } : m === 'turn/start' ? { turn } : {} });
      });`);
    writeFileSync(cmd, `@"${process.execPath}" "${js}"\r\n`);
    const was = process.env.QUILL_CODEX;
    process.env.QUILL_CODEX = cmd;
    const until = async (what: string, ok: () => unknown) => { for (let i = 0; i < 400; i++) { if (ok()) return; await new Promise((res) => setTimeout(res, 25)); } assert.fail(what); };
    try {
      const c = new CodexEngine(cwd);
      open.push(c);
      const w = new Wrapup(c, () => {});
      const x = c as any;
      const notes = () => c.state.entries.filter((e) => e.kind === 'info' && NOT.test(e.text)).length;
      void c.send('first');
      await until('a turn', () => x.turnId);
      const old = x.srv;
      c.state.ctxTokens = 5000;
      w.press();
      assert.equal(w.wire?.line, 'Compact after this turn');
      old.kill(true);
      await until('the exit', () => !c.state.busy);
      assert.deepEqual([w.wire, c.state.queue, notes()], [undefined, [], 1]);
      w.press();
      await until('the note on a new process', () => x.turnId && x.srv !== old);
      old.onNotify('turn/completed', { threadId: 'T', turn: { id: x.turnId, status: 'completed' } });
      assert.equal(w.wire?.line, 'Writing a handoff note', 'the old process has no say');
      x.srv.kill(true);
      await until('the exit', () => !c.state.busy);
      assert.deepEqual([w.wire, notes()], [undefined, 2]);
    } finally {
      if (was === undefined) delete process.env.QUILL_CODEX;
      else process.env.QUILL_CODEX = was;
    }
  });
});

describe('Antigravity', () => {
  test('a turn cut short is no note', async () => {
    for (const stopReason of ['max_tokens', 'max_turn_requests', 'refusal', 'cancelled', undefined]) {
      const r = await talked('antigravity');
      const x = r.e as any;
      let answer!: (v: object) => void;
      x.srv.request = async (_m: string, p: any) => (r.got.push(p.prompt[0].text), new Promise((ok) => (answer = ok)));
      await press(r);
      x.onUpdate({ sessionUpdate: 'agent_message_chunk', messageId: 'n', content: { type: 'text', text: 'Half a note' } }, 'S');
      answer({ stopReason });
      await settle();
      assert.deepEqual([r.got, r.w.wire, count(r, NOT)], [[HANDOFF], undefined, 1], String(stopReason));
    }
  });

  test("another conversation's smaller context is no evidence, and Stop counts even if agy ends the turn as finished", async () => {
    const usage = (r: Rig, sid?: string) => (r.e as any).onUpdate({ sessionUpdate: 'usage_update', used: 900, size: 100_000 }, sid);
    const r = await talked('antigravity');
    await press(r);
    await r.end();
    usage(r, 'another');
    usage(r);
    await r.end('ok', { compacted: false });
    assert.equal(count(r, /^The compaction failed, or was not confirmed/), 1);
    const s = await talked('antigravity');
    await press(s);
    await s.end();
    s.w.stop();
    s.e.interrupt();
    await s.end('ok');
    assert.deepEqual([count(s, /^Compacting was stopped/), count(s, /^Conversation compacted$/), s.w.wire], [1, 0, undefined]);
  });

  test('a /compact that only prints a reply is not taken for a compaction; a typed one is as it was', async () => {
    const r = await talked('antigravity');
    await press(r);
    await r.end();
    await r.end('ok', { compacted: false, text: 'Compacted!' });
    assert.deepEqual([count(r, /^The compaction failed, or was not confirmed/), count(r, /^Conversation compacted$/), r.e.state.ctxTokens], [1, 0, 5000]);
    await say(r, '/compact');
    await r.end('ok', { compacted: false });
    assert.equal(count(r, /^Conversation compacted$/), 1);
  });
});

describe('plan mode', () => {
  const plan = `# Handoff plan\n\n${'- a step of it\n'.repeat(40)}`;
  for (const kind of ['codex', 'antigravity'] as const)
    test(`${kind}: the note is not asked for as a plan, and one that reads like a plan raises no box`, async () => {
      const r = await talked(kind, { planReview: true, mode: 'plan' });
      r.e.state.mode = 'plan';
      await say(r, 'plan it');
      assert.notEqual(r.got[0], 'plan it', 'your own prompt is asked for a plan');
      await r.end('ok', { text: plan });
      assert.equal(r.e.state.pending?.tool, 'ExitPlanMode', 'and its plan raises the box');
      r.e.respond(r.e.state.pending!.id, { behavior: 'deny', user: true } as never);
      await settle();
      r.got.length = 0;
      await press(r);
      assert.deepEqual(r.got, [HANDOFF]);
      r.w.stop(); // no compaction is queued behind it then, which alone would keep the box away
      await r.end('ok', { text: plan });
      assert.equal(r.e.state.pending, undefined);
    });
});
