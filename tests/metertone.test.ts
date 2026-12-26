import { test } from 'node:test';
import assert from 'node:assert/strict';

// common.ts reads the page's address as it loads.
Object.assign(globalThis, { location: { search: '' } });
const load = () => import('../src/renderer/src/common');

test('meterTone: usage warns at 70 and 90, context at 60 and 80 (ADR 0039)', async () => {
  const { meterTone } = await load();
  assert.deepEqual([undefined, 0, 69, 70, 89, 90, 100].map((p) => meterTone(p)), ['', '', '', ' warm', ' warm', ' hot', ' hot']);
  assert.deepEqual([undefined, 0, 59, 60, 79, 80].map((p) => meterTone(p, 'context')), ['', '', '', ' warm', ' warm', ' hot']);
});

test('meterTone: a raw percent tones as the rounded one printed beside it', async () => {
  const { meterTone } = await load();
  assert.deepEqual([69.4, 69.5, 89.4, 89.5].map((p) => meterTone(p)), ['', ' warm', ' warm', ' hot']);
  assert.deepEqual([59.5, 79.5].map((p) => meterTone(p, 'context')), [' warm', ' hot']);
});

test("meterFill: a history column keeps the account's colour below 70, then warns", async () => {
  const { meterFill } = await load();
  assert.deepEqual([undefined, 30, 75, 92].map((p) => meterFill(p, '#6fa8ff')), ['#6fa8ff', '#6fa8ff', 'var(--warn)', 'var(--err)']);
});

test('compactRule: also while it works; not when followed, empty, or compacting already; the tooltip says why', async () => {
  const { compactRule, FOLLOW_NOTE } = await load();
  const at = { busy: false, ctxTokens: 1000 };
  const is = (more: object, off: boolean, title: RegExp | string, label = 'Compact') => {
    const r = compactRule({ ...at, ...more });
    assert.deepEqual([r.off, r.label, r.running], [off, label, label !== 'Compact']);
    if (typeof title === 'string') assert.equal(r.title, title);
    else assert.match(r.title, title);
  };
  is({}, false, 'Finish the current step, write a handoff note, then compact around it.');
  is({ busy: true }, false, /\nStarts after this turn$/);
  is({ engine: 'codex' }, false, /Codex decides what it keeps/);
  is({ following: 'live', busy: true }, true, FOLLOW_NOTE);
  is({ loading: true }, true, 'Loading the conversation');
  is({ compactBare: true }, false, /^\/compact:/);
  is({ compactBare: true, busy: true }, true, 'Wait for the turn to finish');
  is({ ctxTokens: 0 }, true, 'Nothing to compact yet');
  is({ compacting: true }, true, 'Compacting now');
  is({ busy: true, wrapup: { queued: false, line: 'Writing a handoff note' } }, true, 'Writing a handoff note. Stop cancels it', 'Wrapping up');
  is({ busy: true, wrapup: { queued: true, line: 'Compact after this turn', row: 0 } }, true, "Compact after this turn. Cancel it in the prompt's queue", 'Queued');
});

test('tokensShown: prints as the exact count does', async () => {
  const { k } = await load();
  const { tokensShown } = await import('../src/core/tools');
  for (const n of [0, 1, 999, 1000, 1499, 1500, 92_345, 459_501, 999_499, 999_500, 999_999, 1_000_000, 1_150_000, 1_048_576, 1_250_001]) assert.equal(k(tokensShown(n)), k(n), String(n));
});

test('nowWords and yourQueue: a waiting wrap-up is neither what the session does nor a prompt of yours', async () => {
  const { nowWords, yourQueue } = await load();
  const waits = { queued: true, line: 'Compact after this turn', row: 1 };
  assert.equal(nowWords({ now: 'Update src/x.ts', wrapup: waits }), 'Update(src/x.ts)');
  assert.equal(nowWords({ now: 'Writing a handoff note', wrapup: { queued: false, line: 'Writing a handoff note' } }), 'Writing a handoff note');
  assert.deepEqual(yourQueue(['a', 'note', 'b'], waits), [{ text: 'a', i: 0 }, { text: 'b', i: 2 }]);
  assert.equal(yourQueue(['a', 'note'], undefined).length, 2);
});
