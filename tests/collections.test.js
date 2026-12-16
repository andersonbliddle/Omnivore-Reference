const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDb, replaceCollectionImages } = require('../server/db');
const { savePracticeSet } = require('../server/practiceSets');
const {
  listCollections,
  createCollections,
  setEnabled,
  updateTags,
  reorderCollections,
  deleteCollections,
} = require('../server/collections');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'omnivore-col-'));
}
function touch(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
}
async function withEnv(fn) {
  const root = tmp();
  const db = openDb(':memory:');
  try {
    await fn(db, root);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('collections: createCollections adds folders with name, appended positions and images', () =>
  withEnv(async (db, root) => {
    touch(path.join(root, 'one', 'a.jpg'));
    touch(path.join(root, 'two', 'sub', 'b.png'));
    touch(path.join(root, 'two', 'c.jpg'));
    const res = await createCollections(db, root, ['one', 'two']);
    assert.strictEqual(res[0].name, 'one');
    assert.strictEqual(res[0].imageCount, 1);
    assert.strictEqual(res[1].imageCount, 2);
    const list = listCollections(db);
    assert.deepStrictEqual(
      list.map((c) => [c.name, c.path, c.position, c.imageCount, c.enabled]),
      [
        ['one', 'one', 0, 1, true],
        ['two', 'two', 1, 2, true],
      ]
    );
    const n = db.prepare('SELECT COUNT(*) AS n FROM images').get().n;
    assert.strictEqual(n, 3);
  }));

test('collections: createCollections skips empty folder with NO_IMAGES and creates no row', () =>
  withEnv(async (db, root) => {
    fs.mkdirSync(path.join(root, 'empty'));
    const res = await createCollections(db, root, ['empty']);
    assert.deepStrictEqual(res, [{ path: 'empty', error: 'NO_IMAGES' }]);
    assert.strictEqual(listCollections(db).length, 0);
  }));

test('collections: createCollections reports EXISTS for existing and repeated paths', () =>
  withEnv(async (db, root) => {
    touch(path.join(root, 'a', 'a.jpg'));
    touch(path.join(root, 'b', 'b.jpg'));
    await createCollections(db, root, ['a']);
    const res = await createCollections(db, root, ['a', 'b', './b/']);
    assert.strictEqual(res[0].error, 'EXISTS');
    assert.strictEqual(res[1].name, 'b');
    assert.strictEqual(res[2].error, 'EXISTS');
    assert.strictEqual(listCollections(db).length, 2);
  }));

test('collections: createCollections reports ROOT, OUTSIDE_LIBRARY, ENOENT, NOT_DIRECTORY and continues', () =>
  withEnv(async (db, root) => {
    touch(path.join(root, 'file.jpg'));
    touch(path.join(root, 'ok', 'a.jpg'));
    const res = await createCollections(db, root, ['', '../x', 'missing', 'file.jpg', 'ok']);
    assert.deepStrictEqual(
      res.map((r) => r.error),
      ['ROOT', 'OUTSIDE_LIBRARY', 'ENOENT', 'NOT_DIRECTORY', undefined]
    );
    assert.strictEqual(res[4].name, 'ok');
  }));

test('collections: createCollections allows nested folder of an existing collection', () =>
  withEnv(async (db, root) => {
    touch(path.join(root, 'p', 'a.jpg'));
    touch(path.join(root, 'p', 'q', 'b.jpg'));
    await createCollections(db, root, ['p']);
    const res = await createCollections(db, root, ['p/q']);
    assert.strictEqual(res[0].name, 'q');
    assert.strictEqual(listCollections(db).length, 2);
  }));

test('collections: listCollections orders by position and maps fields', () =>
  withEnv(async (db) => {
    const ins = db.prepare(
      'INSERT INTO collections (name, path, enabled, position, image_count, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    ins.run('late', 'late', 1, 5, 7, 1);
    ins.run('early', 'early', 0, 1, 3, 2);
    assert.deepStrictEqual(listCollections(db), [
      { id: 2, name: 'early', path: 'early', enabled: false, position: 1, imageCount: 3, tags: [] },
      { id: 1, name: 'late', path: 'late', enabled: true, position: 5, imageCount: 7, tags: [] },
    ]);
  }));

test('collections: setEnabled updates listed ids and ignores unknown ones', () => {
  const db = openDb(':memory:');
  try {
    const ins = db.prepare('INSERT INTO collections (name, path, created_at) VALUES (?, ?, ?)');
    const a = Number(ins.run('a', 'a', 1).lastInsertRowid);
    const b = Number(ins.run('b', 'b', 1).lastInsertRowid);
    assert.strictEqual(setEnabled(db, [a, 999], false), 1);
    let list = listCollections(db);
    assert.strictEqual(list.find((c) => c.id === a).enabled, false);
    assert.strictEqual(list.find((c) => c.id === b).enabled, true);
    assert.strictEqual(setEnabled(db, [a], true), 1);
    list = listCollections(db);
    assert.strictEqual(list.find((c) => c.id === a).enabled, true);
    assert.strictEqual(setEnabled(db, [], true), 0);
  } finally {
    db.close();
  }
});

function seedTwo(db) {
  const ins = db.prepare('INSERT INTO collections (name, path, created_at) VALUES (?, ?, ?)');
  return [Number(ins.run('a', 'a', 1).lastInsertRowid), Number(ins.run('b', 'b', 2).lastInsertRowid)];
}

test('collections: listCollections includes sorted tags', () => {
  const db = openDb(':memory:');
  try {
    const [a, b] = seedTwo(db);
    updateTags(db, [a], 'zebra', 'add');
    updateTags(db, [a, b], 'apple', 'add');
    const list = listCollections(db);
    assert.deepStrictEqual(list.find((c) => c.id === a).tags, ['apple', 'zebra']);
    assert.deepStrictEqual(list.find((c) => c.id === b).tags, ['apple']);
  } finally {
    db.close();
  }
});

test('collections: updateTags add creates tag once and links ids, ignoring unknown and duplicates', () => {
  const db = openDb(':memory:');
  try {
    const [a, b] = seedTwo(db);
    assert.deepStrictEqual(updateTags(db, [a, b, 999], 'x', 'add'), { changed: 2 });
    assert.deepStrictEqual(updateTags(db, [a, 999], 'x', 'add'), { changed: 0 });
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM tags').get().n, 1);
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM collection_tags').get().n, 2);
  } finally {
    db.close();
  }
});

test('collections: updateTags remove unlinks and prunes unused tags', () => {
  const db = openDb(':memory:');
  try {
    const [a, b] = seedTwo(db);
    updateTags(db, [a, b], 'x', 'add');
    assert.deepStrictEqual(updateTags(db, [a, 999], 'x', 'remove'), { changed: 1 });
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM tags').get().n, 1);
    assert.deepStrictEqual(updateTags(db, [b], 'x', 'remove'), { changed: 1 });
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM tags').get().n, 0);
    assert.deepStrictEqual(updateTags(db, [a], 'nope', 'remove'), { changed: 0 });
  } finally {
    db.close();
  }
});

function seedThree(db) {
  const ins = db.prepare('INSERT INTO collections (name, path, position, created_at) VALUES (?, ?, ?, 1)');
  return ['a', 'b', 'c'].map((n, i) => Number(ins.run(n, n, i).lastInsertRowid));
}

test('collections: reorderCollections sets positions in given order', async () =>
  withEnv(async (db) => {
    const [a, b, c] = seedThree(db);
    assert.strictEqual(reorderCollections(db, [c, a, b]), true);
    assert.deepStrictEqual(
      listCollections(db).map((x) => [x.id, x.position]),
      [[c, 0], [a, 1], [b, 2]]
    );
  }));

test('collections: reorderCollections rejects missing, extra and duplicate ids', async () =>
  withEnv(async (db) => {
    const [a, b, c] = seedThree(db);
    assert.strictEqual(reorderCollections(db, [a, b]), false);
    assert.strictEqual(reorderCollections(db, [a, b, c, 999]), false);
    assert.strictEqual(reorderCollections(db, [a, a, b]), false);
    assert.strictEqual(reorderCollections(db, [a, b, 999]), false);
    assert.deepStrictEqual(listCollections(db).map((x) => x.id), [a, b, c]);
  }));

test('collections: deleteCollections removes rows, images, set links and unused tags, skips unknown ids', async () =>
  withEnv(async (db) => {
    const [a, b, c] = seedThree(db);
    replaceCollectionImages(db, a, [{ relPath: 'x.jpg', mtimeMs: 1, size: 1 }]);
    updateTags(db, [a], 'gone', 'add');
    updateTags(db, [a, b], 'kept', 'add');
    const set = savePracticeSet(db, 'set', [a, b, c], false);
    const res = deleteCollections(db, [a, 999]);
    assert.deepStrictEqual(res, { deleted: 1 });
    assert.deepStrictEqual(listCollections(db).map((x) => x.id), [b, c]);
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM images WHERE collection_id = ?').get(a).n, 0);
    assert.strictEqual(
      db.prepare('SELECT COUNT(*) AS n FROM practice_set_collections WHERE practice_set_id = ?').get(set.id).n,
      2
    );
    assert.deepStrictEqual(
      db.prepare('SELECT name FROM tags ORDER BY name').all().map((r) => r.name),
      ['kept']
    );
  }));
