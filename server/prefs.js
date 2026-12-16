const RULES = {
  timerDuration: (v) => Number.isInteger(v) && v >= 5 && v <= 3600,
  sessionLength: (v) => Number.isInteger(v) && v >= 1 && v <= 1000,
  useRegex: (v) => typeof v === 'boolean',
  currentPracticeSet: (v) => v === null || (Number.isInteger(v) && v > 0),
  iconSize: (v) => v === 'small' || v === 'medium' || v === 'large',
};

function validatePrefsPatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'body must be an object' };
  }
  const keys = Object.keys(body);
  if (keys.length === 0) return { ok: false, error: 'body must not be empty' };
  const patch = {};
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(RULES, key)) {
      return { ok: false, error: `unknown pref: ${key}` };
    }
    if (!RULES[key](body[key])) return { ok: false, error: `invalid value for ${key}` };
    patch[key] = body[key];
  }
  return { ok: true, patch };
}

module.exports = { validatePrefsPatch };
