const test = require('node:test');
const assert = require('node:assert');
const { filterCollections, cycleTag, collectTags, validateTagName, validatePracticeSetName } = require('../shared/filters');

const cols = [
  { name: 'Hands Study', tags: ['anatomy', 'hands'] },
  { name: 'Faces', tags: ['anatomy'] },
  { name: 'Landscape 01', tags: ['env'] },
  { name: 'Landscape 02', tags: [] },
];
const names = r => r.map(c => c.name);

test('filterCollections: empty filters return all', () => {
  const r = filterCollections(cols);
  assert.deepStrictEqual(names(r), names(cols));
  assert.notStrictEqual(r, cols);
});
test('filterCollections: text match is case-insensitive substring', () => {
  assert.deepStrictEqual(names(filterCollections(cols, { textFilter: 'LAND' })), ['Landscape 01', 'Landscape 02']);
});
test('filterCollections: regex mode matches names', () => {
  assert.deepStrictEqual(names(filterCollections(cols, { textFilter: '\\d{2}$', useRegex: true })), ['Landscape 01', 'Landscape 02']);
});
test('filterCollections: invalid regex falls back to substring', () => {
  assert.deepStrictEqual(names(filterCollections(cols, { textFilter: 'faces(', useRegex: true })), []);
  assert.deepStrictEqual(names(filterCollections([{ name: 'a(b', tags: [] }], { textFilter: 'a(', useRegex: true })), ['a(b']);
});
test('filterCollections: whitespace-only text is ignored', () => {
  assert.strictEqual(filterCollections(cols, { textFilter: '   ' }).length, 4);
});
test('filterCollections: include tags require all (AND)', () => {
  assert.deepStrictEqual(names(filterCollections(cols, { includeTags: ['anatomy', 'hands'] })), ['Hands Study']);
});
test('filterCollections: exclude tags drop any match', () => {
  assert.deepStrictEqual(names(filterCollections(cols, { excludeTags: ['hands', 'env'] })), ['Faces', 'Landscape 02']);
});
test('filterCollections: include and exclude combine with text', () => {
  const r = filterCollections(cols, { textFilter: 'a', includeTags: ['anatomy'], excludeTags: ['hands'] });
  assert.deepStrictEqual(names(r), ['Faces']);
});
test('filterCollections: accepts Sets for tags', () => {
  const r = filterCollections(cols, { includeTags: new Set(['anatomy']), excludeTags: new Set(['hands']) });
  assert.deepStrictEqual(names(r), ['Faces']);
});
test('filterCollections: collection without tags array is handled', () => {
  const c = [{ name: 'x' }, { name: 'y', tags: ['t'] }];
  assert.deepStrictEqual(names(filterCollections(c, { includeTags: ['t'] })), ['y']);
  assert.deepStrictEqual(names(filterCollections(c, { excludeTags: ['t'] })), ['x']);
});
test('collectTags: unions tags and skips missing arrays', () => {
  const s = collectTags([{ tags: ['a', 'b'] }, {}, { tags: ['b', 'c'] }]);
  assert.deepStrictEqual([...s].sort(), ['a', 'b', 'c']);
});

test('validateTagName: trims and accepts letters, digits, space, - and _', () => {
  assert.deepStrictEqual(validateTagName('  Pose-1_a b  '), { ok: true, name: 'Pose-1_a b' });
});
test('validateTagName: rejects empty, over 20 chars, and other characters', () => {
  assert.deepStrictEqual(validateTagName('   '), { ok: false, error: 'Tag name is required' });
  assert.deepStrictEqual(validateTagName('a'.repeat(21)), { ok: false, error: 'Tag name must be 20 characters or less' });
  assert.strictEqual(validateTagName('a'.repeat(20)).ok, true);
  assert.deepStrictEqual(validateTagName('a!'), {
    ok: false,
    error: 'Tag names can only contain letters, numbers, spaces, hyphens, and underscores',
  });
});

test('validatePracticeSetName: trims and accepts up to 30 allowed chars', () => {
  assert.deepStrictEqual(validatePracticeSetName('  Warm-up_1 a  '), { ok: true, name: 'Warm-up_1 a' });
  assert.strictEqual(validatePracticeSetName('a'.repeat(30)).ok, true);
});

test('validatePracticeSetName: rejects empty, over 30 chars, and other characters', () => {
  assert.deepStrictEqual(validatePracticeSetName('   '), { ok: false, error: 'Practice set name is required' });
  assert.deepStrictEqual(validatePracticeSetName('a'.repeat(31)), {
    ok: false,
    error: 'Practice set name must be 30 characters or less',
  });
  assert.deepStrictEqual(validatePracticeSetName('a!'), {
    ok: false,
    error: 'Practice set names can only contain letters, numbers, spaces, hyphens, and underscores',
  });
});

test('filters: cycleTag goes off → include → exclude → off without mutating input', () => {
  const inc = ['a'];
  const exc = ['b'];
  const r1 = cycleTag(inc, exc, 'c');
  assert.deepStrictEqual(r1, { includeTags: ['a', 'c'], excludeTags: ['b'] });
  const r2 = cycleTag(r1.includeTags, r1.excludeTags, 'c');
  assert.deepStrictEqual(r2, { includeTags: ['a'], excludeTags: ['b', 'c'] });
  const r3 = cycleTag(r2.includeTags, r2.excludeTags, 'c');
  assert.deepStrictEqual(r3, { includeTags: ['a'], excludeTags: ['b'] });
  assert.deepStrictEqual(inc, ['a']);
  assert.deepStrictEqual(exc, ['b']);
});
