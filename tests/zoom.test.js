const test = require('node:test');
const assert = require('node:assert/strict');
const Z = require('../shared/zoom.js');

test('zoom: clampZoom clamps to 0.1–5 and rounds to 2 decimals', () => {
  assert.equal(Z.clampZoom(0), 0.1);
  assert.equal(Z.clampZoom(9), 5);
  assert.equal(Z.clampZoom(1.2000000000000002), 1.2);
  assert.equal(Z.clampZoom(1.234), 1.23);
});

test('zoom: zoomAt at centre offset 0 only changes zoom', () => {
  const v = Z.zoomAt({ zoom: 1, x: 0, y: 0 }, 2, 0, 0);
  assert.deepEqual(v, { zoom: 2, x: 0, y: 0 });
});

test('zoom: zoomAt keeps the point under the cursor fixed', () => {
  const before = { zoom: 1, x: 0, y: 0 };
  const after = Z.zoomAt(before, 2, 100, 50);
  for (const v of [before, after]) {
    assert.equal((100 - v.x) / v.zoom, 100);
    assert.equal((50 - v.y) / v.zoom, 50);
  }
});

test('zoom: zoomAt clamped at max leaves pan unchanged', () => {
  const v = { zoom: 5, x: 12, y: -7 };
  const out = Z.zoomAt(v, 5.1, 30, 40);
  assert.equal(out.zoom, 5);
  assert.equal(out.x, 12);
  assert.equal(out.y, -7);
});

test('zoom: wheelZoom steps up on negative deltaY, down on positive, no-op on 0', () => {
  const v = Z.resetView();
  assert.equal(Z.wheelZoom(v, -100, 0, 0).zoom, 1.1);
  assert.equal(Z.wheelZoom(v, 100, 0, 0).zoom, 0.9);
  assert.equal(Z.wheelZoom(v, 0, 0, 0), v);
});

test('zoom: panBy adds deltas', () => {
  assert.deepEqual(Z.panBy({ zoom: 2, x: 1, y: 2 }, 3, -5), { zoom: 2, x: 4, y: -3 });
});

test('zoom: transformFor formats translate then scale', () => {
  assert.equal(Z.transformFor({ zoom: 1.5, x: 10, y: -20 }), 'translate(10px, -20px) scale(1.5)');
});
