const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDb, replaceCollectionImages } = require('../server/db');
const { listImages, firstImageId, getImageFile, pickSessionImages } = require('../server/images');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'omnivore-img-'));
}
function addCollection(db, p) {
  return Number(
    db
      .prepare('INSERT INTO collections (name, path, created_at) VALUES (?, ?, ?)')
      .run('c', p, Date.now()).lastInsertRowid
  );
}
function imgs(...rels) {
  return rels.map((relPath) => ({ relPath, mtimeMs: 1, size: 1 }));
}

test('images: listImages orders by relPath and 404s missing collection', () => {
  const db = openDb(':memory:');
  const id = addCollection(db, 'col');
  replaceCollectionImages(db, id, imgs('b.jpg', 'a.jpg', 'sub/c.jpg'));
  assert.deepStrictEqual(
    listImages(db, id).map((i) => i.relPath),
    ['a.jpg', 'b.jpg', 'sub/c.jpg']
  );
  assert.throws(
    () => listImages(db, 999),
    (err) => err.code === 'NOT_FOUND'
  );
  db.close();
});

test('images: firstImageId null for empty collection', () => {
  const db = openDb(':memory:');
  const id = addCollection(db, 'col');
  assert.strictEqual(firstImageId(db, id), null);
  replaceCollectionImages(db, id, imgs('b.jpg', 'a.jpg'));
  assert.strictEqual(listImages(db, id)[0].id, firstImageId(db, id));
  db.close();
});

test('images: getImageFile resolves inside library', () => {
  const root = tmp();
  const db = openDb(':memory:');
  try {
    fs.mkdirSync(path.join(root, 'col'));
    fs.writeFileSync(path.join(root, 'col', 'a.jpg'), 'x');
    const id = addCollection(db, 'col');
    replaceCollectionImages(db, id, imgs('a.jpg'));
    const { abs, keyPath } = getImageFile(db, root, firstImageId(db, id));
    assert.strictEqual(abs, path.join(fs.realpathSync(root), 'col', 'a.jpg'));
    assert.strictEqual(keyPath, 'col/a.jpg');
    assert.throws(
      () => getImageFile(db, root, 9999),
      (err) => err.code === 'NOT_FOUND'
    );
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('images: getImageFile rejects symlink escaping library', () => {
  const root = tmp();
  const outside = tmp();
  const db = openDb(':memory:');
  try {
    fs.mkdirSync(path.join(root, 'col'));
    fs.writeFileSync(path.join(outside, 'secret.jpg'), 'x');
    fs.symlinkSync(path.join(outside, 'secret.jpg'), path.join(root, 'col', 'link.jpg'));
    const id = addCollection(db, 'col');
    replaceCollectionImages(db, id, imgs('link.jpg'));
    assert.throws(
      () => getImageFile(db, root, firstImageId(db, id)),
      (err) => err.code === 'OUTSIDE_LIBRARY'
    );
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('images: pickSessionImages draws only from enabled collections', () => {
  const db = openDb(':memory:');
  const on = addCollection(db, 'on');
  const off = addCollection(db, 'off');
  replaceCollectionImages(db, on, imgs('a.jpg', 'sub/b.jpg'));
  replaceCollectionImages(db, off, imgs('x.jpg'));
  db.prepare('UPDATE collections SET enabled = 0 WHERE id = ?').run(off);
  const picked = pickSessionImages(db, 10);
  assert.deepStrictEqual(picked.map((p) => p.name).sort(), ['a.jpg', 'b.jpg']);
  assert.ok(picked.every((p) => Number.isInteger(p.id)));
  db.close();
});

test('images: pickSessionImages caps at available count and returns [] when none enabled', () => {
  const db = openDb(':memory:');
  const id = addCollection(db, 'col');
  replaceCollectionImages(db, id, imgs('a.jpg', 'b.jpg', 'c.jpg'));
  assert.strictEqual(pickSessionImages(db, 2).length, 2);
  assert.strictEqual(pickSessionImages(db, 50).length, 3);
  db.prepare('UPDATE collections SET enabled = 0').run();
  assert.deepStrictEqual(pickSessionImages(db, 5), []);
  db.close();
});
