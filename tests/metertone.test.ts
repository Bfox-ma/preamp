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

test('compactRule: not while it works, is followed or is empty; the tooltip says why', async () => {
  const { compactRule, FOLLOW_NOTE } = await load();
  const at = { following: false, busy: false, used: 1000 };
  assert.equal(compactRule(at).off, false);
  assert.deepEqual(compactRule({ ...at, busy: true }), { off: true, title: 'Wait for the turn to finish' });
  assert.deepEqual(compactRule({ ...at, following: true, busy: true }), { off: true, title: FOLLOW_NOTE });
  assert.equal(compactRule({ ...at, used: 0 }).off, true);
});

test('tokensShown: prints as the exact count does', async () => {
  const { k } = await load();
  const { tokensShown } = await import('../src/core/tools');
  for (const n of [0, 1, 999, 1000, 1499, 1500, 92_345, 459_501, 999_499, 999_500, 999_999, 1_000_000, 1_150_000, 1_048_576, 1_250_001]) assert.equal(k(tokensShown(n)), k(n), String(n));
});
