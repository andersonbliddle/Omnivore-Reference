const test = require('node:test');
const assert = require('node:assert');
const { validatePrefsPatch } = require('../server/prefs');

test('prefs: validatePrefsPatch accepts valid keys', () => {
  const body = { timerDuration: 5, sessionLength: 1000, iconSize: 'small' };
  assert.deepStrictEqual(validatePrefsPatch(body), { ok: true, patch: body });
  assert.deepStrictEqual(validatePrefsPatch({ timerDuration: 3600 }), {
    ok: true,
    patch: { timerDuration: 3600 },
  });
});

test('prefs: validatePrefsPatch rejects unknown keys, out-of-range and non-integer values, empty body', () => {
  const bad = [
    [{ useRegex: 'yes' }, 'useRegex'],
    [{ bogus: true }, 'bogus'],
    [{ timerDuration: 4 }, 'timerDuration'],
    [{ timerDuration: 3601 }, 'timerDuration'],
    [{ timerDuration: 10.5 }, 'timerDuration'],
    [{ timerDuration: '10' }, 'timerDuration'],
    [{ sessionLength: 0 }, 'sessionLength'],
    [{ sessionLength: 1001 }, 'sessionLength'],
    [{ iconSize: 'huge' }, 'iconSize'],
    [{ timerDuration: 60, extra: 1 }, 'extra'],
  ];
  for (const [body, key] of bad) {
    const r = validatePrefsPatch(body);
    assert.strictEqual(r.ok, false, JSON.stringify(body));
    assert.ok(r.error.includes(key), r.error);
  }
  for (const body of [{}, null, undefined, 'x', [], 5]) {
    assert.strictEqual(validatePrefsPatch(body).ok, false);
  }
});

test('prefs: validatePrefsPatch accepts boolean useRegex and rejects non-boolean', () => {
  assert.deepStrictEqual(validatePrefsPatch({ useRegex: true }), { ok: true, patch: { useRegex: true } });
  assert.deepStrictEqual(validatePrefsPatch({ useRegex: false }), { ok: true, patch: { useRegex: false } });
  for (const v of [1, 'true', null]) assert.strictEqual(validatePrefsPatch({ useRegex: v }).ok, false);
});
