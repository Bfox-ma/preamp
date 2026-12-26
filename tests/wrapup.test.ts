import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CODEX_COMPACT_PROMPT, compactCommand, endNote, HANDOFF, KEEP, reduceWrapup, statusLine } from '../src/core/wrapup';
import type { WrapupEvent, WrapupState } from '../src/core/wrapup';

const idle: WrapupState = { phase: 'idle' };
const queued: WrapupState = { phase: 'queued' };
const handoff: WrapupState = { phase: 'handoff' };
const writing: WrapupState = { phase: 'handoff', turn: 'note' };
const compacting: WrapupState = { phase: 'compacting' };
const compactStarted: WrapupState = { phase: 'compacting', turn: 'compact' };
const start = (busy: boolean): WrapupEvent => ({ type: 'start', busy });
const began = (id: string): WrapupEvent => ({ type: 'turnStarted', id });
const ended = (id: string, outcome: 'ok' | 'stopped' | 'failed' = 'ok'): WrapupEvent => ({ type: 'turnEnded', id, outcome });
const step = (state: WrapupState, event: WrapupEvent) => reduceWrapup(state, event, 'claude');

test('idle start writes a note, then compacts after the note succeeds', () => {
  const started = step(idle, start(false));
  assert.deepEqual(started, { state: handoff, effect: { type: 'sendHandoff', text: HANDOFF } });
  const note = step(started.state, began('note'));
  assert.deepEqual(note, { state: writing });
  const compact = step(note.state, ended('note'));
  assert.deepEqual(compact, { state: compacting, effect: { type: 'sendCompact', text: `/compact ${KEEP}` } });
  assert.deepEqual(step(compact.state, ended('note')), { state: compacting });
  const running = step(compact.state, began('compact'));
  assert.deepEqual(running, { state: compactStarted });
  assert.deepEqual(step(running.state, ended('note')), { state: compactStarted });
  assert.deepEqual(step(running.state, ended('compact')), { state: { phase: 'done' } });
});

test('busy start queues the note and the current turn ending does not compact', () => {
  const started = step(idle, start(true));
  assert.deepEqual(started, { state: queued, effect: { type: 'queueHandoff', text: HANDOFF } });
  const previous = step(started.state, ended('previous'));
  assert.deepEqual(previous, { state: queued });
  const note = step(previous.state, began('note'));
  assert.deepEqual(note, { state: writing });
  const compact = reduceWrapup(note.state, ended('note'), 'codex');
  assert.deepEqual(compact, { state: compacting, effect: { type: 'sendCompact', text: '/compact' } });
  assert.deepEqual(step(step(compact.state, began('compact')).state, ended('compact')), { state: { phase: 'done' } });
});

test('double click has no effect throughout a wrap-up', () => {
  for (const state of [queued, handoff, writing, compacting, compactStarted]) {
    assert.deepEqual(step(state, start(false)), { state });
    assert.deepEqual(step(state, start(true)), { state });
  }
});

test('a stopped handoff does not compact', () => {
  assert.deepEqual(step(writing, ended('note', 'stopped')), { state: { phase: 'stopped' } });
});

test('a failed handoff does not compact', () => {
  assert.deepEqual(step(writing, ended('note', 'failed')), { state: { phase: 'failed' } });
});

test('a stopped compact is stopped, not failed', () => {
  assert.deepEqual(step(compactStarted, ended('compact', 'stopped')), { state: { phase: 'stopped' } });
});

test('a failed compact fails the wrap-up', () => {
  assert.deepEqual(step(compactStarted, ended('compact', 'failed')), { state: { phase: 'failed' } });
});

test('an intervening queued user turn cannot complete or replace the handoff', () => {
  const waiting = step(step(idle, start(true)).state, ended('previous')).state;
  const user = step(waiting, ended('user'));
  assert.deepEqual(user, { state: queued });
  const note = step(user.state, began('note'));
  assert.deepEqual(step(note.state, began('user')), { state: writing });
  assert.deepEqual(step(note.state, ended('user')), { state: writing });
  assert.equal(step(note.state, ended('note')).effect?.type, 'sendCompact');
});

test('Stop while the note is written: no compact, however the note ends', () => {
  const stopping = step(writing, { type: 'stop' });
  assert.deepEqual(stopping, { state: { ...writing, stopping: true } });
  assert.deepEqual(step(stopping.state, ended('note')), { state: { phase: 'stopped' } });
  for (const state of [idle, queued, compactStarted]) assert.deepEqual(step(state, { type: 'stop' }), { state }, state.phase);
});

test('a prompt that never became a turn ends the wrap-up; a late word of it does not', () => {
  assert.deepEqual(step(queued, { type: 'turnDropped', outcome: 'stopped' }), { state: { phase: 'stopped' } });
  assert.deepEqual(step(handoff, { type: 'turnDropped', outcome: 'failed' }), { state: { phase: 'failed' } });
  assert.deepEqual(step(compacting, { type: 'turnDropped', outcome: 'stopped' }), { state: { phase: 'stopped' } });
  for (const state of [idle, writing, compactStarted]) assert.deepEqual(step(state, { type: 'turnDropped', outcome: 'failed' }), { state }, state.phase);
});

const statuses = [
  [idle, ''],
  [queued, 'Waiting for this step to finish'],
  [writing, 'Writing a handoff note'],
  [compacting, 'Waiting for this step to finish'],
  [compactStarted, 'Compacting with Claude'],
  [{ phase: 'done' }, ''],
  [{ phase: 'stopped' }, ''],
  [{ phase: 'failed' }, ''],
] satisfies [WrapupState, string][];

test('closing the session returns every phase to idle and ignores late turn events', () => {
  for (const [state] of statuses) {
    const closed = step(state, { type: 'sessionClosed' });
    assert.deepEqual(closed, { state: idle }, state.phase);
    assert.deepEqual(step(closed.state, began('late')), { state: idle });
    assert.deepEqual(step(closed.state, ended(state.turn ?? 'late')), { state: idle });
  }
});

test('clearing the conversation returns every phase to idle and ignores late turn events', () => {
  for (const [state] of statuses) {
    const reset = step(state, { type: 'reset' });
    assert.deepEqual(reset, { state: idle }, state.phase);
    assert.deepEqual(step(reset.state, began('late')), { state: idle });
    assert.deepEqual(step(reset.state, ended(state.turn ?? 'late')), { state: idle });
  }
});

test('another wrap-up can start from any terminal phase', () => {
  for (const phase of ['done', 'stopped', 'failed'] as const) {
    assert.deepEqual(step({ phase }, start(false)), { state: handoff, effect: { type: 'sendHandoff', text: HANDOFF } });
  }
});

test('compact instructions are sent only to engines that accept them', () => {
  assert.equal(compactCommand('claude'), `/compact ${KEEP}`);
  assert.equal(compactCommand('antigravity'), `/compact ${KEEP}`);
  assert.equal(compactCommand('codex'), '/compact');
});

test('the status line reflects each phase and names the compacting engine', () => {
  for (const [state, line] of statuses) assert.equal(statusLine(state, 'Claude'), line, state.phase);
  assert.equal(statusLine(compactStarted, 'Codex'), 'Compacting with Codex');
});

test('what is said when it ends short names the step it was in', () => {
  assert.match(endNote(writing, 'stopped'), /not compacted/);
  assert.match(endNote(queued, 'failed'), /not finished.*not compacted/);
  assert.match(endNote(compactStarted, 'stopped'), /^Compacting was stopped/);
  assert.match(endNote(compactStarted, 'failed'), /^Compacting failed/);
});

test("Codex's compaction prompt is complete and carries the KEEP rules", () => {
  for (const rule of [/contains a handoff note, keep it in full/, /goal/, /Decisions and the reasons/, /Each file changed and what changed/, /open tasks/, /preferences and corrections/, /Drop tool output and file contents that can be read again/, /summary only/])
    assert.match(CODEX_COMPACT_PROMPT, rule);
});
