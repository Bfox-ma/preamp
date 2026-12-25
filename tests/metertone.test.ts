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
