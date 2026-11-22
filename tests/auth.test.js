const test = require('node:test');
const assert = require('node:assert');
const auth = require('../server/auth');
const { openDb } = require('../server/db');

test('auth: hash round-trips with verifyPassword', async () => {
  const h = await auth.hashPassword('secret');
  assert.ok(!h.includes('$'));
  assert.strictEqual(await auth.verifyPassword('secret', h), true);
});

test('auth: wrong password fails', async () => {
  const h = await auth.hashPassword('secret');
  assert.strictEqual(await auth.verifyPassword('nope', h), false);
  assert.strictEqual(await auth.verifyPassword(123, h), false);
});

test('auth: parseHash rejects malformed strings', () => {
  assert.throws(() => auth.parseHash('bcrypt:16384:8:1:aa:bb'), { code: 'BAD_HASH' });
  assert.throws(() => auth.parseHash('scrypt:16384:8:aa:bb'), { code: 'BAD_HASH' });
  assert.throws(() => auth.parseHash('scrypt:0:8:1:aa:bb'), { code: 'BAD_HASH' });
  assert.throws(() => auth.parseHash('scrypt:16384:8:1::bb'), { code: 'BAD_HASH' });
});

test('auth: token valid before expiry', () => {
  const t = auth.signToken('s', 'fp', 2000);
  assert.strictEqual(auth.verifyToken('s', 'fp', t, 1000), true);
});

test('auth: token rejected after expiry', () => {
  const t = auth.signToken('s', 'fp', 2000);
  assert.strictEqual(auth.verifyToken('s', 'fp', t, 2000), false);
  assert.strictEqual(auth.verifyToken('s', 'fp', t, 3000), false);
});

test('auth: token rejected with tampered sig / other fingerprint / other secret', () => {
  const t = auth.signToken('s', 'fp', 2000);
  const parts = t.split('.');
  parts[3] = parts[3].slice(0, -1) + (parts[3].endsWith('A') ? 'B' : 'A');
  assert.strictEqual(auth.verifyToken('s', 'fp', parts.join('.'), 1000), false);
  assert.strictEqual(auth.verifyToken('s', 'other', t, 1000), false);
  assert.strictEqual(auth.verifyToken('x', 'fp', t, 1000), false);
});

test('auth: verifyToken never throws on garbage', () => {
  for (const g of [undefined, null, 5, '', 'a.b', 'v1.x.fp.sig', 'v1.9999.fp.', {}, 'v1.9999.fp.' + 'z'.repeat(500)]) {
    assert.strictEqual(auth.verifyToken('s', 'fp', g, 1000), false);
  }
});

test('auth: parseCookies handles multiple, empty, bad-encoding', () => {
  assert.deepStrictEqual(auth.parseCookies('a=1; b=two=2'), { a: '1', b: 'two=2' });
  assert.deepStrictEqual(auth.parseCookies(''), {});
  assert.deepStrictEqual(auth.parseCookies(undefined), {});
  assert.deepStrictEqual(auth.parseCookies('bad=%E0%A4%A; ok=1'), { ok: '1' });
});

test('auth: getOrCreateSecret is stable across calls', () => {
  const db = openDb(':memory:');
  const a = auth.getOrCreateSecret(db);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.strictEqual(auth.getOrCreateSecret(db), a);
  db.close();
});
