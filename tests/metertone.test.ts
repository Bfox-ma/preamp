import { test } from 'node:test';
import assert from 'node:assert/strict';

// common.ts reads the page's address as it loads.
Object.assign(globalThis, { location: { search: '' } });

test('meterTone: usage warns at 70 and 90, context at 60 and 80 (ADR 0039)', async () => {
  const { meterTone } = await import('../src/renderer/src/common');
  assert.deepEqual([undefined, 0, 69, 70, 89, 90, 100].map((p) => meterTone(p)), ['', '', '', ' warm', ' warm', ' hot', ' hot']);
  assert.deepEqual([undefined, 59, 60, 79, 80].map((p) => meterTone(p, 'context')), ['', '', ' warm', ' warm', ' hot']);
});
