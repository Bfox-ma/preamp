// The command palette's matching (src/renderer/src/paletteMatch.ts): every word must hit; label starts rank first.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { paletteRank, paletteScore } from '../src/renderer/src/paletteMatch';

const E = [
  { label: 'New session', group: 'Session' },
  { label: 'New session in a worktree', group: 'Session' },
  { label: 'Session list', group: 'View' },
  { label: 'Queue', group: 'Go' },
  { label: 'Reach coach', group: 'Go to session' },
  { label: 'Consult Codex', group: 'Session' },
  { label: 'New session in Preamp', group: 'Projects' },
];

describe('palette matching', () => {
  test('empty query keeps the order', () => assert.deepEqual(paletteRank(E, ' '), E));
  test('every word must match, in label or group', () => {
    assert.deepEqual(paletteRank(E, 'new tree').map((e) => e.label), ['New session in a worktree']);
    assert.deepEqual(paletteRank(E, 'go queue').map((e) => e.label), ['Queue']);
    assert.equal(paletteScore(E[3], 'nothing'), -1);
  });
  test('a label that starts with the word ranks above one that only contains it', () => {
    assert.equal(paletteRank(E, 'session')[0].label, 'Session list');
  });
  test('case does not matter', () => assert.equal(paletteRank(E, 'REACH')[0].label, 'Reach coach'));
});

describe('palette quick commands', () => {
  test('consult and project rows are found by their words', () => {
    assert.equal(paletteRank(E, 'consult codex')[0].label, 'Consult Codex');
    assert.equal(paletteRank(E, 'preamp')[0].label, 'New session in Preamp');
    assert.deepEqual(paletteRank(E, 'projects').map((e) => e.label), ['New session in Preamp']);
  });
});
