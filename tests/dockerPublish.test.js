const test = require('node:test');
const assert = require('node:assert');
const { parseTag, publishCommands, IMAGE } = require('../scripts/docker-publish.js');

test('dockerPublish: parseTag accepts v1 and v12', () => {
  assert.strictEqual(parseTag('v1'), 'v1');
  assert.strictEqual(parseTag('v12'), 'v12');
});

test('dockerPublish: parseTag rejects latest, 1, v1.2, empty and undefined', () => {
  for (const bad of ['latest', '1', 'v1.2', '', undefined]) {
    assert.throws(() => parseTag(bad), /use a version tag like v1 \(never latest\)/);
  }
});

test('dockerPublish: publishCommands builds with --provenance=false then pushes the same tag', () => {
  assert.deepStrictEqual(publishCommands('v3'), [
    ['docker', ['build', '--provenance=false', '-t', IMAGE + ':v3', '.']],
    ['docker', ['push', IMAGE + ':v3']],
  ]);
});
