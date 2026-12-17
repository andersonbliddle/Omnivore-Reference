const test = require('node:test');
const assert = require('node:assert');
const { parseTag, publishCommands, IMAGE } = require('../scripts/docker-publish.js');

test('dockerPublish: parseTag accepts vMAJOR.MINOR and vMAJOR.MINOR.PATCH', () => {
  for (const ok of ['v2.1', 'v3.0', 'v12.34', 'v2.1.1']) assert.strictEqual(parseTag(ok), ok);
});

test('dockerPublish: parseTag rejects latest, bare v1, 2.1, v2., v2.1.1.1, empty and undefined', () => {
  for (const bad of ['latest', 'v1', '2.1', 'v2.', 'v2.1.1.1', '', undefined]) {
    assert.throws(() => parseTag(bad), /use a version tag like v2\.1 or v2\.1\.1 \(never latest\)/);
  }
});

test('dockerPublish: publishCommands builds with --provenance=false then pushes the same tag', () => {
  assert.deepStrictEqual(publishCommands('v2.1'), [
    ['docker', ['build', '--provenance=false', '-t', IMAGE + ':v2.1', '.']],
    ['docker', ['push', IMAGE + ':v2.1']],
  ]);
});
