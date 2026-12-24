import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { customDisplayVars, DEFAULT_CUSTOM, DISPLAY_IDS, knownDisplay, validChassis, validCustom, validDisplay, validGlow } from '../src/core/themes';

test('a stored Display: known ids stay, sunset and unknown ones become Champagne', () => {
  assert.equal(validDisplay('marantz'), 'marantz');
  assert.equal(validDisplay('custom'), 'custom');
  for (const v of ['sunset', 'nope', '', null, undefined, 3]) assert.equal(validDisplay(v), 'sonyes');
  assert.equal(validChassis('avionics'), 'avionics');
  assert.equal(validChassis('silver'), 'black');
  assert.equal(validGlow('matte'), 'matte');
  assert.equal(validGlow('neon'), 'studio');
});

test("a project's Display: empty or unknown follows the app", () => {
  assert.equal(knownDisplay('braun'), 'braun');
  assert.equal(knownDisplay('sunset'), 'sonyes');
  for (const v of ['', undefined, 'nope', {}]) assert.equal(knownDisplay(v), undefined);
});

test('Custom: each malformed colour falls back on its own', () => {
  assert.deepEqual(validCustom({ readout: '#ABCDEF', work: 'red; }', done: '#fff' }), { ...DEFAULT_CUSTOM, readout: '#abcdef' });
  for (const v of [null, 'x', [], { readout: 7 }]) assert.deepEqual(validCustom(v), DEFAULT_CUSTOM);
});

test('Custom: variables come from the three colours, needs you stays red', () => {
  const v = customDisplayVars({ readout: '#102030', work: '#ff9a3d', done: '#00ff00', need: '#00ff00' });
  assert.equal(v['--hf-silver'], '#102030');
  assert.equal(v['--st-glow-rgb'], '16 32 48');
  assert.equal(v['--work-text'], '#ffc794');
  assert.equal(v['--zone-0'], '#00ff00');
  assert.equal(v['--dial-pointer'], '#ff9a3d');
  assert.equal(v['--need'], '#ff4d5e');
  assert.equal(v['--need-rgb'], '255 77 94');
  assert.equal(v['--need-text'], '#ff9da6');
});

test('every Display has a block for the app and for a pane, and each sets what Custom sets', () => {
  const css = readFileSync(new URL('../src/renderer/src/studio.css', import.meta.url), 'utf8');
  const want = Object.keys(customDisplayVars({})).sort();
  for (const id of DISPLAY_IDS) {
    const m = css.match(new RegExp(`:root\\[data-theme="night"\\]\\[data-palette="${id}"\\], :root\\[data-theme="night"\\] \\[data-palette="${id}"\\] \\{(.*)\\}`));
    assert.ok(m, `${id} has its block`);
    assert.deepEqual([...m[1]!.matchAll(/(--[\w-]+):/g)].map((x) => x[1]).sort(), want, id);
  }
  assert.doesNotMatch(css, /sunset/i);
});
