// The thinking a reply keeps (thought.ts): collected across tool calls, capped, handed over once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { THOUGHT_CAP, ThoughtAcc } from '../src/core/thought';

test('ThoughtAcc joins blocks and their times across tool calls, and hands them over once', () => {
  const t = new ThoughtAcc();
  t.add('  Read the file first. ', 1200);
  t.add('', 500);
  t.add(undefined, 500);
  t.add('Now the fix.', 800);
  assert.deepEqual(t.take(), { thought: 'Read the file first.\n\nNow the fix.', thoughtMs: 2000 });
  assert.deepEqual(t.take(), {});
});

test('ThoughtAcc leaves the time out when no block was timed', () => {
  const t = new ThoughtAcc();
  t.add('From a saved conversation');
  assert.deepEqual(t.take(), { thought: 'From a saved conversation' });
});

test('ThoughtAcc keeps the newest end over the cap', () => {
  const t = new ThoughtAcc();
  t.add(`START${'a'.repeat(THOUGHT_CAP)}`);
  t.add('the end');
  const { thought } = t.take();
  assert.equal(thought!.length, THOUGHT_CAP + 1);
  assert.ok(thought!.startsWith('\u2026') && thought!.endsWith('the end') && !thought!.includes('START'));
});

test('ThoughtAcc.drop forgets what no reply took, its time too', () => {
  const t = new ThoughtAcc();
  t.add('old', 5000);
  t.drop();
  t.add('new', 10);
  assert.deepEqual(t.take(), { thought: 'new', thoughtMs: 10 });
});
