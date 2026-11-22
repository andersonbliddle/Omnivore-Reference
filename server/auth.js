const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);

function b64(buf) {
  return Buffer.from(buf).toString('base64url');
}

async function hashPassword(pw) {
  const N = 16384;
  const r = 8;
  const p = 1;
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(pw, salt, 32, { N, r, p });
  return `scrypt:${N}:${r}:${p}:${b64(salt)}:${b64(hash)}`;
}

function badHash() {
  const err = new Error('invalid password hash');
  err.code = 'BAD_HASH';
  return err;
}

function parseHash(str) {
  if (typeof str !== 'string') throw badHash();
  const parts = str.split(':');
  if (parts.length !== 6 || parts[0] !== 'scrypt') throw badHash();
  const [N, r, p] = parts.slice(1, 4).map((s) => (/^\d+$/.test(s) ? Number(s) : 0));
  if (!(N > 0 && r > 0 && p > 0) || !parts[4] || !parts[5]) throw badHash();
  return {
    N,
    r,
    p,
    salt: Buffer.from(parts[4], 'base64url'),
    hash: Buffer.from(parts[5], 'base64url'),
  };
}

async function verifyPassword(pw, stored) {
  if (typeof pw !== 'string') return false;
  const { N, r, p, salt, hash } = parseHash(stored);
  const derived = await scrypt(pw, salt, hash.length, { N, r, p });
  return derived.length === hash.length && crypto.timingSafeEqual(derived, hash);
}

function fingerprint(stored) {
  return crypto.createHash('sha256').update(stored).digest('hex').slice(0, 16);
}

function sign(secret, payload) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

function signToken(secret, fp, expMs) {
  const payload = `v1.${expMs}.${fp}`;
  return `${payload}.${sign(secret, payload)}`;
}

function verifyToken(secret, fp, token, nowMs) {
  try {
    if (typeof token !== 'string') return false;
    const parts = token.split('.');
    if (parts.length !== 4 || parts[0] !== 'v1' || parts[2] !== fp) return false;
    const exp = Number(parts[1]);
    if (!Number.isFinite(exp) || !(exp > nowMs)) return false;
    const expected = Buffer.from(sign(secret, `v1.${parts[1]}.${parts[2]}`));
    const actual = Buffer.from(parts[3]);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function parseCookies(header) {
  const out = {};
  if (!header || typeof header !== 'string') return out;
  for (const piece of header.split(';')) {
    const part = piece.trim();
    if (!part) continue;
    const i = part.indexOf('=');
    if (i < 0) continue;
    try {
      out[decodeURIComponent(part.slice(0, i).trim())] = decodeURIComponent(
        part.slice(i + 1).trim()
      );
    } catch {
      // skip undecodable cookie
    }
  }
  return out;
}

function getOrCreateSecret(db) {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'session_secret'").get();
  if (row) return row.value;
  const value = crypto.randomBytes(32).toString('hex');
  db.prepare("INSERT INTO meta (key, value) VALUES ('session_secret', ?)").run(value);
  return value;
}

module.exports = {
  hashPassword,
  parseHash,
  verifyPassword,
  fingerprint,
  signToken,
  verifyToken,
  parseCookies,
  getOrCreateSecret,
};
