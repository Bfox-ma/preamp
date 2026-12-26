import assert from 'node:assert/strict';
import { test } from 'node:test';
import { columnWidth, DETAILS_PRESETS, DETAILS_UNITS, detailsRack, movedUnit, presetOf, validDisplayMode, validOrder } from '../src/core/viewprefs';

test('the order: unknown and repeated ids drop out, units it does not name go after the one they usually follow', () => {
  assert.deepEqual(validOrder(['project', 'context', 'work', 'work', 7]), ['tasks', 'git', 'project', 'work', 'scripts', 'limits', 'notes', 'files', 'outline', 'coord', 'session', 'actions']);
  for (const v of [undefined, null, 'work', {}]) assert.deepEqual(validOrder(v), [...DETAILS_UNITS]);
});

test('a rack left on a preset from before Git and the rest moves to that preset as it is now', () => {
  const old = {
    studio: { order: ['tasks', 'work', 'coord', 'session', 'notes', 'actions', 'project'], hidden: ['actions'], folds: ['project'], display: 'full' },
    builder: { order: ['work', 'tasks', 'notes', 'actions', 'coord', 'session', 'project'], hidden: [], folds: ['session', 'project'], display: 'slim' },
    orchestrator: { order: ['coord', 'tasks', 'work', 'session', 'notes', 'actions', 'project'], hidden: ['actions'], folds: ['project'], display: 'full' },
    minimal: { order: ['work', 'tasks', 'coord', 'session', 'notes', 'actions', 'project'], hidden: ['coord', 'session', 'notes', 'actions', 'project'], folds: [], display: 'slim' },
  } as const;
  for (const [k, r] of Object.entries(old)) assert.deepEqual(detailsRack(r), DETAILS_PRESETS[k as keyof typeof old], k);
});

test('a rack of your own keeps its choices; new units join it, Files and Outline folded', () => {
  const r = detailsRack({ order: ['work', 'tasks', 'coord', 'session', 'notes', 'actions', 'project'], hidden: ['coord'], folds: ['tasks'], display: 'slim' });
  assert.deepEqual(r.order, ['work', 'scripts', 'limits', 'tasks', 'git', 'coord', 'session', 'notes', 'files', 'outline', 'actions', 'project']);
  assert.deepEqual(r.hidden, ['coord']);
  assert.deepEqual(r.folds, ['tasks', 'files', 'outline']);
  assert.deepEqual(detailsRack(r), r);
});

test('nothing stored is the Studio preset', () => {
  assert.deepEqual(detailsRack({}), DETAILS_PRESETS.studio);
  assert.equal(presetOf(detailsRack({})), 'studio');
});

test('choices from before the rack keep, without Context, and Actions still starts off', () => {
  const r = detailsRack({ hidden: ['context', 'project'], folds: ['context', 'session'] });
  assert.deepEqual(r.hidden, ['project', 'actions']);
  assert.deepEqual(r.folds, ['session', 'files', 'outline']);
});

test('Actions turned on stays on', () => {
  assert.deepEqual(detailsRack({ order: [...DETAILS_UNITS], hidden: [] }).hidden, []);
});

test('the display size', () => {
  assert.equal(validDisplayMode('slim'), 'slim');
  assert.equal(validDisplayMode('off'), 'off');
  for (const v of ['big', undefined, null]) assert.equal(validDisplayMode(v), 'full');
});

test('every preset names each unit once and comes back as itself', () => {
  for (const [k, p] of Object.entries(DETAILS_PRESETS)) {
    assert.deepEqual([...p.order].sort(), [...DETAILS_UNITS].sort(), k);
    assert.deepEqual(detailsRack(p), p, k);
    assert.equal(presetOf(p), k);
  }
  assert.deepEqual(DETAILS_PRESETS.minimal.order.filter((u) => !DETAILS_PRESETS.minimal.hidden.includes(u)), ['git', 'work', 'tasks']);
  assert.deepEqual(DETAILS_PRESETS.studio.hidden, ['actions']);
  assert.deepEqual(DETAILS_PRESETS.studio.folds, ['files', 'outline', 'session', 'project']);
  assert.ok(!DETAILS_PRESETS.builder.folds.includes('files'));
});

test('moving a unit stops at the ends', () => {
  assert.deepEqual(movedUnit(['tasks', 'work', 'coord'], 'work', -1), ['work', 'tasks', 'coord']);
  assert.deepEqual(movedUnit(['tasks', 'work'], 'work', 1), ['tasks', 'work']);
  assert.deepEqual(movedUnit(['tasks', 'work'], 'tasks', -1), ['tasks', 'work']);
});

test('column widths stay within their limits', () => {
  assert.equal(columnWidth('rail', undefined), 268);
  assert.equal(columnWidth('rail', ''), 268);
  assert.equal(columnWidth('rail', 'x'), 268);
  assert.equal(columnWidth('rail', '90'), 180);
  assert.equal(columnWidth('details', 999), 380);
  assert.equal(columnWidth('details', '300.4'), 300);
});
