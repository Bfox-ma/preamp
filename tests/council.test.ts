// The Council (src/core/council.ts): reply parsing, prompts, speaking order, and a whole debate on fake engines.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { allAgree, CouncilRoom, openingPrompt, parseReaction, parseTurn, parseVerdict, pointsOf, replyOf, seatMayUse, seatNames, speakingOrder, turnPrompt, verdictText, type Agent, type CouncilTurn, type Seat, type SeatSpec } from '../src/core/council';

const turn = (seat: Seat, agreed: boolean, extra: Partial<CouncilTurn> = {}): CouncilTurn => ({
  id: 1, seat, name: seat[0].toUpperCase() + seat.slice(1), agent: (['claude', 'codex', 'antigravity'].includes(seat) ? seat : 'claude') as Agent, round: 1, stance: 'PROPOSAL', headline: 'h', body: 'b', takeaways: [], to: [], agreed, trace: [], ms: 1, at: 1, ...extra,
});

describe('parseTurn', () => {
  test('reads the header lines, the prose and the takeaways', () => {
    const p = parseTurn(['STANCE: CHALLENGE', 'HEADLINE: Keep it in one file', 'TO: Codex, Antigravity', 'AGREED: no', '', 'The split costs more than it saves.', '', 'TAKEAWAYS:', '- one file', '- fewer imports'].join('\n'));
    assert.equal(p.stance, 'CHALLENGE');
    assert.equal(p.headline, 'Keep it in one file');
    assert.deepEqual(p.to, ['Codex', 'Antigravity']);
    assert.equal(p.agreed, false);
    assert.equal(p.body, 'The split costs more than it saves.');
    assert.deepEqual(p.takeaways, ['one file', 'fewer imports']);
  });
  test('tolerates markdown bold and loose stance words', () => {
    const p = parseTurn('**STANCE:** Conceding\n**HEADLINE:** Fine, Codex is right\n**AGREED:** Yes\n\nBody.');
    assert.equal(p.stance, 'CONCEDING');
    assert.equal(p.headline, 'Fine, Codex is right');
    assert.equal(p.agreed, true);
    assert.equal(p.body, 'Body.');
  });
  test('falls back to plain prose without headers', () => {
    const p = parseTurn('I think the cache should live in main. It already owns the sessions.');
    assert.equal(p.stance, 'NOTE');
    assert.equal(p.headline, 'I think the cache should live in main.');
    assert.match(p.body, /owns the sessions/);
    assert.equal(p.agreed, false);
  });
  test('TO none is empty; AGREE stance without AGREED line counts', () => {
    const p = parseTurn('STANCE: AGREE\nHEADLINE: Ship it\nTO: none');
    assert.deepEqual(p.to, []);
    assert.equal(p.agreed, true);
  });
});

describe('parseVerdict', () => {
  test('route, steps and dissent', () => {
    const v = parseVerdict('VERDICT: Cache in main\n\n1. Add src/main/cache.ts\n\nDISSENT:\n- Codex: prefers core');
    assert.equal(v.route, 'Cache in main');
    assert.match(v.body, /cache\.ts/);
    assert.deepEqual(v.dissent, ['Codex: prefers core']);
  });
  test('"none" is no dissent; plain prose still gives a route', () => {
    assert.deepEqual(parseVerdict('VERDICT: x\nDISSENT:\n- none').dissent, []);
    assert.equal(parseVerdict('Everyone agrees on the cache in main. Done.').route, 'Everyone agrees on the cache in main.');
  });
  test('verdictText', () => {
    assert.equal(verdictText({ route: 'R', body: 'B', dissent: ['d'] }), 'Council verdict: R\n\nB\n\nDissent:\n- d');
  });
});

describe('rules', () => {
  test('seat names: the account when an agent sits twice, a number when an account does', () => {
    assert.deepEqual(seatNames([{ agent: 'claude', label: 'Work' }, { agent: 'codex' }]), ['Claude', 'Codex']);
    assert.deepEqual(seatNames([{ agent: 'claude', label: 'Work' }, { agent: 'claude', label: 'Personal' }, { agent: 'codex' }]), ['Claude (Work)', 'Claude (Personal)', 'Codex']);
    assert.deepEqual(seatNames([{ agent: 'codex', label: 'Codex' }, { agent: 'codex', label: 'Codex' }]), ['Codex 1', 'Codex 2']);
  });
  test('speaking order rotates from round 2', () => {
    const s: Seat[] = ['claude', 'codex', 'antigravity'];
    assert.deepEqual(speakingOrder(s, 2), s);
    assert.deepEqual(speakingOrder(s, 3), ['codex', 'antigravity', 'claude']);
    assert.deepEqual(speakingOrder(s, 4), ['antigravity', 'claude', 'codex']);
  });
  test('allAgree looks at each seat latest turn', () => {
    const s: Seat[] = ['claude', 'codex'];
    assert.equal(allAgree([turn('claude', true)], s), false);
    assert.equal(allAgree([turn('claude', true), turn('codex', false)], s), false);
    assert.equal(allAgree([turn('claude', true), turn('codex', false), turn('codex', true)], s), true);
  });
  test('seats may read, not write', () => {
    assert.equal(seatMayUse('Read', {}), true);
    assert.equal(seatMayUse('Edit', {}), false);
    assert.equal(seatMayUse('Bash', { command: 'git log -5' }), true);
    assert.equal(seatMayUse('Bash', { command: 'rm -rf x' }), false);
  });
  test('prompts name the seat, the others and what was heard', () => {
    const table: SeatSpec[] = [{ id: 'claude', agent: 'claude', name: 'Claude' }, { id: 'codex', agent: 'codex', name: 'Codex' }];
    const o = openingPrompt('Where should the cache live?', table[1], table, 3);
    assert.match(o, /You are Codex/);
    assert.match(o, /with Claude/);
    assert.match(o, /Where should the cache live\?/);
    const t = turnPrompt(table[0], 3, 3, [turn('codex', false, { headline: 'In core' })], [{ id: 1, text: 'Think about tests', at: 1, round: 2 }]);
    assert.match(t, /Codex \(round 1, PROPOSAL\): In core/);
    assert.match(t, /The moderator: Think about tests/);
    assert.match(t, /last round/);
  });
});

/** A fake engine: answers each prompt with the next scripted reply. */
function fake(replies: string[], log: string[]) {
  const subs = new Set<() => void>();
  const state = { entries: [] as unknown[], busy: false, pending: undefined as unknown, model: 'fake' };
  const emit = () => subs.forEach((f) => f());
  return {
    state,
    subscribe: (f: () => void) => (subs.add(f), () => subs.delete(f)),
    setPermissionMode: () => {},
    interrupt: () => {},
    dispose: () => {},
    respond: () => {},
    send: async (text: string) => {
      log.push(text);
      state.entries.push({ kind: 'user', text });
      state.busy = true;
      emit();
      await new Promise((r) => setTimeout(r, 1));
      state.entries.push({ kind: 'assistant', text: replies.shift() ?? 'STANCE: AGREE\nHEADLINE: ok\nAGREED: yes' });
      state.busy = false;
      emit();
    },
  };
}

describe('CouncilRoom', () => {
  test('blind round, then turns until all agree, then the verdict', async () => {
    const logs: Record<string, string[]> = { claude: [], codex: [] };
    const scripts: Record<string, string[]> = {
      claude: ['STANCE: PROPOSAL\nHEADLINE: A\nAGREED: no\n\nUse A.', 'STANCE: CONVERGING\nHEADLINE: A with B\nAGREED: yes', 'VERDICT: A with B\n\nDo it.\n\nDISSENT:\n- none'],
      codex: ['STANCE: PROPOSAL\nHEADLINE: B\nAGREED: no\n\nUse B.', 'REACT: OBJECT\nClaude, B is cheaper.', 'STANCE: AGREE\nHEADLINE: Fine\nAGREED: yes'],
    };
    const room = new CouncilRoom({
      id: 't', cwd: '.', question: 'A or B?', seats: [{ id: 'claude', agent: 'claude', name: 'Claude' }, { id: 'codex', agent: 'codex', name: 'Codex' }], rounds: 3,
      make: (s) => ({ engine: fake(scripts[s.id], logs[s.id]) as never }),
      onChange: () => {},
    });
    await room.run();
    assert.equal(room.status, 'done');
    assert.equal(room.turns.length, 4);
    assert.deepEqual(room.turns.map((t) => t.round), [1, 1, 2, 2]);
    assert.equal(room.verdict?.route, 'A with B');
    assert.equal(room.verdict?.by, 'claude');
    // Round 2: Claude heard Codex's opening; Codex answered Claude's turn, then heard it with the answers.
    assert.match(logs.claude[1], /Codex \(round 1, PROPOSAL\): B/);
    assert.match(logs.codex[1], /Claude just took its turn/);
    assert.deepEqual(room.turns[2].reactions?.map((r) => [r.seat, r.take, r.text]), [['codex', 'OBJECT', 'Claude, B is cheaper.']]);
    assert.match(logs.codex[2], /Claude \(round 2, CONVERGING, agreed\): A with B/);
    // Codex's turn made it unanimous: no answers, straight to the verdict.
    assert.equal(room.turns[3].reactions, undefined);
    assert.match(logs.claude[2], /The debate is over/);
    assert.doesNotMatch(logs.claude[0], /round 1, PROPOSAL/);
  });

  test('nudges once when a seat stops with only thinking narration after a denied tool call', async () => {
    const logs: Record<string, string[]> = { claude: [], antigravity: [] };
    const agyEngine = () => {
      const subs = new Set<() => void>();
      const state = { entries: [] as unknown[], busy: false, pending: undefined as unknown, model: 'agy' };
      const emit = () => subs.forEach((f) => f());
      let calls = 0;
      return {
        state,
        subscribe: (f: () => void) => (subs.add(f), () => subs.delete(f)),
        setPermissionMode: () => {},
        interrupt: () => {},
        dispose: () => {},
        respond: () => {},
        send: async (text: string) => {
          logs.antigravity.push(text);
          state.entries.push({ kind: 'user', text });
          state.busy = true;
          emit();
          await new Promise((r) => setTimeout(r, 1));
          calls++;
          if (calls === 1) {
            state.entries.push({ kind: 'assistant', text: 'Initial assessment confirms read-only stance.', narration: true });
            state.entries.push({ kind: 'tools', calls: [{ id: '1', name: 'Bash', label: 'Bash', arg: 'Get-ChildItem; if (1) {}', status: 'error', rejected: true }] });
          } else {
            state.entries.push({ kind: 'assistant', text: 'STANCE: PROPOSAL\nHEADLINE: Keep it lean\nAGREED: yes\n\nSimple reads worked.' });
          }
          state.busy = false;
          emit();
        },
      };
    };
    const claudeReplies = ['STANCE: PROPOSAL\nHEADLINE: Keep it lean\nAGREED: yes\n\nAgreed.', 'VERDICT: Keep it lean\n\nShip it.\n\nDISSENT:\n- none'];
    const room = new CouncilRoom({
      id: 't2', cwd: '.', question: 'Lean or heavy?', seats: [{ id: 'claude', agent: 'claude', name: 'Claude' }, { id: 'antigravity', agent: 'antigravity', name: 'Antigravity' }], rounds: 1,
      make: (s) => ({ engine: (s.id === 'antigravity' ? agyEngine() : fake(claudeReplies, logs.claude)) as never }),
      onChange: () => {},
    });
    await room.run();
    assert.equal(room.status, 'done');
    const agyTurn = room.turns.find((t) => t.seat === 'antigravity')!;
    assert.equal(agyTurn.stance, 'PROPOSAL');
    assert.equal(agyTurn.headline, 'Keep it lean');
    assert.equal(agyTurn.trace.length, 2);
    assert.equal(logs.antigravity.length, 2);
    assert.match(logs.antigravity[1], /blocked by the read-only guard/);
  });

  test('guard denies tool calls during a quick reaction and turnPrompt omits repeated body', async () => {
    const decisions: { tool: string; behavior: string }[] = [];
    const logs: Record<string, string[]> = { claude: [], codex: [] };
    const codexReplies = ['STANCE: PROPOSAL\nHEADLINE: B\nAGREED: no\n\nUse B.', 'REACT: OBJECT\nClaude, keep it simple.', 'STANCE: AGREE\nHEADLINE: Deal\nAGREED: yes'];
    const codexEngine = () => {
      const subs = new Set<() => void>();
      const state = { entries: [] as unknown[], busy: false, pending: undefined as { id: number; tool: string; input: Record<string, unknown> } | undefined, model: 'codex' };
      const emit = () => subs.forEach((f) => f());
      let n = 0;
      return {
        state,
        subscribe: (f: () => void) => (subs.add(f), () => subs.delete(f)),
        setPermissionMode: () => {},
        interrupt: () => {},
        dispose: () => {},
        respond: (_id: number, d: { behavior: string }) => {
          if (state.pending) decisions.push({ tool: state.pending.tool, behavior: d.behavior });
          state.pending = undefined;
        },
        send: async (text: string) => {
          logs.codex.push(text);
          state.entries.push({ kind: 'user', text });
          state.busy = true;
          emit();
          await new Promise((r) => setTimeout(r, 1));
          n++;
          if (n === 2) {
            state.pending = { id: 1, tool: 'Read', input: { file_path: 'a.ts' } };
            emit();
          }
          state.entries.push({ kind: 'assistant', text: codexReplies.shift() ?? 'REACT: PASS' });
          state.busy = false;
          emit();
        },
      };
    };
    const claudeReplies = ['STANCE: PROPOSAL\nHEADLINE: A\nAGREED: no\n\nUse A.', 'STANCE: CONVERGING\nHEADLINE: A with B\nAGREED: yes\n\nUNIQUE_CLAUDE_R2_BODY', 'VERDICT: A with B\n\nDone.\n\nDISSENT:\n- none'];
    const room = new CouncilRoom({
      id: 't3', cwd: '.', question: 'A or B?', seats: [{ id: 'claude', agent: 'claude', name: 'Claude' }, { id: 'codex', agent: 'codex', name: 'Codex' }], rounds: 3,
      make: (s) => ({ engine: (s.id === 'codex' ? codexEngine() : fake(claudeReplies, logs.claude)) as never }),
      onChange: () => {},
    });
    await room.run();
    assert.deepEqual(decisions, [{ tool: 'Read', behavior: 'deny' }]);
    assert.match(logs.codex[1], /UNIQUE_CLAUDE_R2_BODY/);
    assert.doesNotMatch(logs.codex[2], /UNIQUE_CLAUDE_R2_BODY/);
  });

  test('pace: round pauses after openings and round 2; turn pauses after each turn', async () => {
    const waitPaused = (room: CouncilRoom) =>
      new Promise<void>((res, rej) => {
        const t = setInterval(() => {
          if (room.status === 'paused') {
            clearInterval(t);
            res();
          } else if (room.status === 'done' || room.status === 'error') {
            clearInterval(t);
            rej(new Error(`unexpected status ${room.status}`));
          }
        }, 5);
      });
    const logs: Record<string, string[]> = { claude: [], codex: [] };
    const scripts: Record<string, string[]> = {
      claude: ['STANCE: PROPOSAL\nHEADLINE: A\nAGREED: no', 'STANCE: REFINING\nHEADLINE: A2\nAGREED: no', 'REACT: PASS', 'VERDICT: A2\n\nShip.\n\nDISSENT:\n- none'],
      codex: ['STANCE: PROPOSAL\nHEADLINE: B\nAGREED: no', 'REACT: PASS', 'STANCE: AGREE\nHEADLINE: Fine\nAGREED: yes'],
    };
    const room = new CouncilRoom({
      id: 'tp', cwd: '.', question: 'A or B?', seats: [{ id: 'claude', agent: 'claude', name: 'Claude' }, { id: 'codex', agent: 'codex', name: 'Codex' }], rounds: 2, pace: 'turn',
      make: (s) => ({ engine: fake(scripts[s.id], logs[s.id]) as never }),
      onChange: () => {},
    });
    const done = room.run();
    // Pauses after round 1 openings.
    await waitPaused(room);
    assert.equal(room.pausedReason, 'round');
    assert.equal(room.turns.length, 2);
    room.interject('Focus on simplicity');
    // Step runs Claude's round 2 turn + Codex's reaction, then pauses again.
    room.step();
    await waitPaused(room);
    assert.equal(room.pausedReason, 'turn');
    assert.equal(room.turns.length, 3);
    assert.match(logs.claude[1], /The moderator: Focus on simplicity/);
    // Switching to auto resumes straight through Codex's turn and the verdict.
    room.setPace('auto');
    await done;
    assert.equal(room.status, 'done');
    assert.equal(room.verdict?.route, 'A2');
  });

  test('post-verdict interject reopens a follow-up with the addressed seat first and can revise the verdict', async () => {
    const logs: Record<string, string[]> = { claude: [], codex: [] };
    const scripts: Record<string, string[]> = {
      claude: ['STANCE: PROPOSAL\nHEADLINE: A\nAGREED: yes', 'VERDICT: A\n\nStep 1.\n\nDISSENT:\n- none', 'REACT: PASS', 'STANCE: CONVERGING\nHEADLINE: A+cache\nAGREED: yes', 'VERDICT: A+cache\n\nStep 1 + cache.\n\nDISSENT:\n- none'],
      codex: ['STANCE: PROPOSAL\nHEADLINE: A\nAGREED: yes', 'STANCE: REFINING\nHEADLINE: Add cache\nAGREED: yes', 'REACT: AGREE\nGood.'],
    };
    const room = new CouncilRoom({
      id: 'tf', cwd: '.', question: 'A?', seats: [{ id: 'claude', agent: 'claude', name: 'Claude' }, { id: 'codex', agent: 'codex', name: 'Codex' }], rounds: 1, pace: 'auto', tone: 'floor',
      make: (s) => ({ engine: fake(scripts[s.id], logs[s.id]) as never }),
      onChange: () => {},
    });
    await room.run();
    assert.equal(room.status, 'done');
    assert.equal(room.verdict?.route, 'A');
    assert.match(logs.claude[0], /Voice \(floor debate\)/);
    // Keep talking after the verdict, addressing Codex first.
    await room.interject('Codex, should we also add a cache?');
    assert.equal(room.status, 'done');
    assert.equal(room.turns.length, 4);
    assert.equal(room.turns[2].seat, 'codex');
    assert.equal(room.turns[3].seat, 'claude');
    assert.match(logs.codex[1], /Previous council verdict: A/);
    assert.match(logs.codex[1], /Codex, should we also add a cache\?/);
    // Revise the verdict after follow-up.
    room.askVerdict();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(room.status, 'done');
    assert.equal(room.verdict?.route, 'A+cache');
  });

  test('straight tone omits floor-debate instructions', () => {
    const table: SeatSpec[] = [{ id: 'claude', agent: 'claude', name: 'Claude' }, { id: 'codex', agent: 'codex', name: 'Codex' }];
    assert.doesNotMatch(openingPrompt('Q?', table[0], table, 2, 'straight'), /floor debate/i);
    assert.match(openingPrompt('Q?', table[0], table, 2, 'floor'), /NEVER invent fake disagreement/);
  });
});

describe('replyOf', () => {
  test('ignores narration thought chunks and returns empty when no spoken answer exists', () => {
    assert.equal(replyOf([{ kind: 'assistant', text: 'Internal thought', narration: true } as never], 0), '');
    assert.equal(
      replyOf([{ kind: 'assistant', text: 'Internal thought', narration: true } as never, { kind: 'assistant', text: 'Real reply' } as never], 0),
      'Real reply',
    );
  });
});

describe('pointsOf', () => {
  const seats = [{ id: 'a', name: 'Claude' }, { id: 'b', name: 'Codex' }, { id: 'c', name: 'Antigravity' }];
  const turn = (seat: string, name: string, at: number, o: Partial<CouncilTurn>): CouncilTurn => ({
    seat, name, agent: 'claude', round: 1, stance: 'PROPOSAL', headline: `${name} says`, body: '', takeaways: [], to: [], agreed: false, trace: [], ms: 0, at, ...o,
  });
  test('a later challenge is against, a concession backs, no reply is silent', () => {
    const points = pointsOf(
      [
        turn('a', 'Claude', 1, { takeaways: ['Cache in core'] }),
        turn('b', 'Codex', 2, { stance: 'CHALLENGE', to: ['Claude'], takeaways: ['Cache in main'] }),
        turn('c', 'Antigravity', 3, { stance: 'CONCEDING', to: ['Codex'], takeaways: ['Cache in main'] }),
      ],
      seats,
    );
    const core = points.find((p) => p.text === 'Cache in core')!;
    assert.deepEqual(core.stands.map((s) => s.stand), ['backs', 'against', 'silent']);
    const main = points.filter((p) => p.text === 'Cache in main');
    assert.equal(main.length, 1);
    assert.deepEqual(main[0].stands.map((s) => s.stand), ['silent', 'backs', 'backs']);
    assert.equal(points[0].text, 'Cache in main');
  });
});

describe('parseReaction', () => {
  test('a take and its words; a bare reply is an addition, an empty one a pass', () => {
    assert.deepEqual(parseReaction('REACT: OBJECT\nCodex, that is wrong: the cache is per process.'), { take: 'OBJECT', text: 'Codex, that is wrong: the cache is per process.' });
    assert.deepEqual(parseReaction('**REACT:** agree. Fine by me.'), { take: 'AGREE', text: 'Fine by me.' });
    assert.deepEqual(parseReaction('REACT: PASS'), { take: 'PASS', text: '' });
    assert.deepEqual(parseReaction('Pass.'), { take: 'PASS', text: '' });
    assert.deepEqual(parseReaction('Also check the tests.'), { take: 'ADD', text: 'Also check the tests.' });
  });
});

describe('/council', () => {
  test('expands to a plan request that calls the council tool, with or without a topic', async () => {
    const { walkthroughPrompt } = await import('../src/core/walkthrough');
    const p = walkthroughPrompt('/council where the usage cache lives')!;
    assert.match(p, /help plan this: where the usage cache lives/);
    assert.match(p, /call council/);
    assert.match(walkthroughPrompt('/council')!, /what we are working on right now/);
    assert.equal(walkthroughPrompt('/councils'), undefined);
  });
});
