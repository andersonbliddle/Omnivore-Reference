const test = require('node:test');
const assert = require('node:assert');
const { moveId } = require('../shared/order');

test('order: moveId moves down after target and up before target', () => {
  assert.deepStrictEqual(moveId([1, 2, 3, 4], 1, 3), [2, 3, 1, 4]);
  assert.deepStrictEqual(moveId([1, 2, 3, 4], 4, 2), [1, 4, 2, 3]);
});

test('order: moveId returns unchanged copy for same or unknown ids', () => {
  const ids = [1, 2, 3];
  for (const [f, t] of [[2, 2], [9, 1], [1, 9]]) {
    const out = moveId(ids, f, t);
    assert.deepStrictEqual(out, [1, 2, 3]);
    assert.notStrictEqual(out, ids);
  }
});
