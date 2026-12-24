// /race (ADR 0034): who runs, what each racer's state becomes, when it can be merged (src/core/orchestration.ts).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { newSide, parseRace, raceBlock, raceBrief, raceDefaults, sideChecked, sideEnded, sideStarted, sumNumstat } from '../src/core/orchestration';

const ALL = ['claude', 'codex', 'antigravity'] as const;
const did = { files: 2, add: 10, del: 3, dirty: false };

describe('/race arguments', () => {
  test('two named agents, in that order, and the prompt with its lines', () => assert.deepEqual(parseRace('agy gpt fix it\nnow', [...ALL]), { a: 'antigravity', b: 'codex', prompt: 'fix it\nnow' }));
  test('none or one named: signed-in agents fill in', () => {
    assert.deepEqual(parseRace('fix it', ['codex', 'claude']), { a: 'claude', b: 'codex', prompt: 'fix it' });
    assert.deepEqual(parseRace('codex fix it', ['codex', 'claude']), { a: 'codex', b: 'claude', prompt: 'fix it' });
    assert.equal(raceDefaults(['codex']), undefined);
  });
  test('refusals', () => {
    for (const [args, signed, why] of [
      ['codex agy', ALL, /Usage/],
      ['codex codex x', ALL, /different/],
      ['codex agy x', ['claude', 'codex'], /Antigravity is not signed in/],
      ['x', ['claude'], /two agents/],
      ['', ALL, /Usage/],
    ] as const) {
      const r = parseRace(args, [...signed]);
      assert.match('error' in r ? r.error : '', why);
    }
  });
  test('the brief starts with the prompt and asks for a commit', () => assert.match(raceBrief(' do x '), /^do x\n\n[\s\S]*commit/));
});

describe('racer state', () => {
  test('numstat sums, binary files count as files', () => assert.deepEqual(sumNumstat('3\t1\ta.ts\n-\t-\tb.png\n10\t0\tc d.ts\n'), { files: 3, add: 13, del: 1 }));
  test('work, check, done', () => {
    const s = sideEnded(sideStarted(newSide()), did, { failed: false, hasCheck: true });
    assert.equal(s.state, 'checking');
    const done = sideChecked(s, s.turn, { ok: true, ms: 5 });
    assert.equal(done.state, 'done');
    assert.equal(done.check?.ok, true);
  });
  test('a check that finishes after a new turn began is dropped', () => {
    const s = sideEnded(sideStarted(newSide()), did, { failed: false, hasCheck: true });
    const again = sideStarted(s);
    assert.equal(sideChecked(again, s.turn, { ok: true, ms: 5 }), again);
  });
  test('nothing to check: no check set, nothing changed, or a failed turn', () => {
    const s = sideStarted(newSide());
    assert.equal(sideEnded(s, did, { failed: false, hasCheck: false }).state, 'done');
    assert.equal(sideEnded(s, { ...did, files: 0 }, { failed: false, hasCheck: true }).state, 'done');
    assert.equal(sideEnded(s, did, { failed: true, hasCheck: true }).state, 'done');
  });
  test('merge is refused while working, with nothing changed, or uncommitted', () => {
    const s = sideEnded(sideStarted(newSide()), did, { failed: false, hasCheck: false });
    assert.equal(raceBlock(s), undefined);
    assert.ok(raceBlock(sideStarted(s)));
    assert.ok(raceBlock({ ...s, files: 0 }));
    assert.ok(raceBlock({ ...s, dirty: true }));
  });
});
