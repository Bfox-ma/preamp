import assert from 'node:assert/strict';
import { test } from 'node:test';
import { columnWidth, DETAILS_PRESETS, DETAILS_UNITS, detailsRack, IN_NOW, movedUnit, presetOf, validDisplayMode, validOrder } from '../src/core/viewprefs';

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

test('a rack of your own keeps its choices; new units join it folded', () => {
  const r = detailsRack({ order: ['work', 'tasks', 'coord', 'session', 'notes', 'actions', 'project'], hidden: ['coord'], folds: ['tasks'], display: 'slim' });
  assert.deepEqual(r.order, ['work', 'scripts', 'limits', 'tasks', 'git', 'coord', 'session', 'notes', 'files', 'outline', 'actions', 'project']);
  assert.deepEqual(r.hidden, ['coord']);
  assert.deepEqual(r.folds, ['tasks', 'git', 'scripts', 'limits', 'outline', 'files']);
  assert.deepEqual(detailsRack(r), r);
});

test('nothing stored is the Studio preset', () => {
  assert.deepEqual(detailsRack({}), DETAILS_PRESETS.studio);
  assert.equal(presetOf(detailsRack({})), 'studio');
});

test('choices from before the rack keep, without Context, and Actions still starts off', () => {
  const r = detailsRack({ hidden: ['context', 'project'], folds: ['context', 'session'] });
  assert.deepEqual(r.hidden, ['project', 'actions']);
  assert.deepEqual(r.folds, ['session', 'git', 'scripts', 'limits', 'outline', 'files']);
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
  // All of them folded under the Now block.
  assert.deepEqual(DETAILS_PRESETS.studio.order.filter((u) => ![...DETAILS_PRESETS.studio.folds, ...DETAILS_PRESETS.studio.hidden, ...IN_NOW].includes(u)), []);
  assert.ok(!DETAILS_PRESETS.builder.folds.includes('files'));
});

test('a rack from before Git on a preset but for its folds keeps the folds, on that preset as it is now', () => {
  const old = {
    studio: { order: ['tasks', 'work', 'coord', 'session', 'notes', 'actions', 'project'], hidden: ['actions'], display: 'full' },
    builder: { order: ['work', 'tasks', 'notes', 'actions', 'coord', 'session', 'project'], hidden: [], display: 'slim' },
    orchestrator: { order: ['coord', 'tasks', 'work', 'session', 'notes', 'actions', 'project'], hidden: ['actions'], display: 'full' },
    minimal: { order: ['work', 'tasks', 'coord', 'session', 'notes', 'actions', 'project'], hidden: ['coord', 'session', 'notes', 'actions', 'project'], display: 'slim' },
  } as const;
  const joined = { studio: ['git', 'scripts', 'limits', 'outline', 'files'], builder: ['outline', 'limits'], orchestrator: ['scripts', 'outline', 'files'], minimal: [] };
  for (const k of Object.keys(old) as (keyof typeof old)[]) {
    const r = detailsRack({ ...old[k], folds: ['work', 'notes'] });
    assert.deepEqual(r, { ...DETAILS_PRESETS[k], folds: ['work', 'notes', ...joined[k]] }, k);
    assert.equal(presetOf(r), k);
    assert.deepEqual(detailsRack(r), r, k);
    assert.deepEqual(detailsRack({ ...old[k], folds: undefined }), DETAILS_PRESETS[k], k);
  }
});

test('Studio as stored before the Now block moves to Studio; one fold of your own keeps the rack', () => {
  const was = { order: [...DETAILS_UNITS], hidden: ['actions'], folds: ['files', 'outline', 'session', 'project'], display: 'full' };
  assert.deepEqual(detailsRack(was), DETAILS_PRESETS.studio);
  assert.deepEqual(detailsRack({ ...was, folds: ['files', 'outline', 'session'] }).folds, ['files', 'outline', 'session']);
  // The same four reached by unfolding the new default are a choice.
  const mine = DETAILS_PRESETS.studio.folds.filter((u) => was.folds.includes(u));
  assert.deepEqual(detailsRack({ ...was, folds: mine }).folds, mine);
});

test('moving a unit stops at the ends and passes the ones the menu leaves out', () => {
  assert.deepEqual(movedUnit(['git', 'work', 'coord'], 'work', -1), ['work', 'git', 'coord']);
  assert.deepEqual(movedUnit(['git', 'work'], 'work', 1), ['git', 'work']);
  assert.deepEqual(movedUnit(['git', 'work'], 'git', -1), ['git', 'work']);
  assert.deepEqual(movedUnit(['git', 'tasks', 'work'], 'work', -1), ['work', 'tasks', 'git']);
  assert.deepEqual(movedUnit(['tasks', 'work'], 'work', -1), ['tasks', 'work']);
});

test('column widths stay within their limits', () => {
  assert.equal(columnWidth('rail', undefined), 256);
  assert.equal(columnWidth('rail', ''), 256);
  assert.equal(columnWidth('rail', 'x'), 256);
  assert.equal(columnWidth('rail', '90'), 216);
  assert.equal(columnWidth('details', 999), 380);
  assert.equal(columnWidth('details', '300.4'), 300);
});
