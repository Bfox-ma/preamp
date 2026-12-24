// Snip's crop (src/renderer/src/snipRect.ts).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cropOf, fitIn } from '../src/renderer/src/snipRect';

describe('snip crop', () => {
  test('fits without enlarging', () => {
    assert.deepEqual(fitIn({ w: 2000, h: 1000 }, { w: 1000, h: 900 }), { w: 1000, h: 500 });
    assert.deepEqual(fitIn({ w: 300, h: 200 }, { w: 1000, h: 900 }), { w: 300, h: 200 });
  });
  const shown = { w: 1000, h: 500 };
  const img = { w: 2000, h: 1000 };
  test('any direction, in the picture\'s own pixels, clamped to it', () => {
    assert.deepEqual(cropOf({ x0: 10, y0: 20, x1: 110, y1: 70 }, shown, img), { x: 20, y: 40, w: 200, h: 100 });
    assert.deepEqual(cropOf({ x0: 110, y0: 70, x1: 10, y1: 20 }, shown, img), { x: 20, y: 40, w: 200, h: 100 });
    assert.deepEqual(cropOf({ x0: 900, y0: 400, x1: 4000, y1: 4000 }, shown, img), { x: 1800, y: 800, w: 200, h: 200 });
  });
  test('a click or a drag outside is nothing', () => {
    assert.equal(cropOf({ x0: 5, y0: 5, x1: 7, y1: 300 }, shown, img), undefined);
    assert.equal(cropOf({ x0: -50, y0: 5, x1: -5, y1: 300 }, shown, img), undefined);
  });
});
