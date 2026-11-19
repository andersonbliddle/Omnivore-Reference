const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDb, replaceCollectionImages } = require('../server/db');
const {
  resolveInLibrary,
  normalizeRel,
  listFolder,
  scanFolder,
  rescanCollection,
  rescanAll,
} = require('../server/library');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'omnivore-lib-'));
}
function touch(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
}
function addCollection(db, name, p) {
  return Number(
    db
      .prepare('INSERT INTO collections (name, path, created_at) VALUES (?, ?, ?)')
      .run(name, p, Date.now()).lastInsertRowid
  );
}
function codeOf(code) {
  return (err) => err.code === code;
}

test('library: resolveInLibrary accepts nested relative path', () => {
  const root = tmp();
  try {
    fs.mkdirSync(path.join(root, 'a', 'b'), { recursive: true });
    const real = fs.realpathSync(root);
    assert.strictEqual(resolveInLibrary(root, 'a/b'), path.join(real, 'a', 'b'));
    assert.strictEqual(resolveInLibrary(root, 'nope/x'), path.join(real, 'nope', 'x'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library: resolveInLibrary rejects .. escape', () => {
  const root = tmp();
  try {
    assert.throws(() => resolveInLibrary(root, '../x'), codeOf('OUTSIDE_LIBRARY'));
    assert.throws(() => resolveInLibrary(root, 'a/../../x'), codeOf('OUTSIDE_LIBRARY'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library: resolveInLibrary rejects absolute path', () => {
  const root = tmp();
  try {
    assert.throws(() => resolveInLibrary(root, '/etc'), codeOf('OUTSIDE_LIBRARY'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library: resolveInLibrary rejects symlink pointing outside root', () => {
  const root = tmp();
  const outsideDir = tmp();
  try {
    fs.symlinkSync(outsideDir, path.join(root, 'link'));
    assert.throws(() => resolveInLibrary(root, 'link'), codeOf('OUTSIDE_LIBRARY'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('library: scanFolder finds images recursively with posix relPaths, sorted', async () => {
  const root = tmp();
  try {
    touch(path.join(root, 'b.png'));
    touch(path.join(root, 'sub', 'deep', 'c.jpg'));
    touch(path.join(root, 'a.webp'));
    const res = await scanFolder(root);
    assert.deepStrictEqual(
      res.map((r) => r.relPath),
      ['a.webp', 'b.png', 'sub/deep/c.jpg']
    );
    assert.strictEqual(res[0].size, 1);
    assert.ok(Number.isInteger(res[0].mtimeMs));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library: scanFolder ignores non-images, dotfiles, and symlinks', async () => {
  const root = tmp();
  const outsideDir = tmp();
  try {
    touch(path.join(root, 'keep.JPG'));
    touch(path.join(root, 'notes.txt'));
    touch(path.join(root, '.hidden.jpg'));
    touch(path.join(root, '.hiddendir', 'x.jpg'));
    touch(path.join(outsideDir, 'out.jpg'));
    fs.symlinkSync(outsideDir, path.join(root, 'linkdir'));
    fs.symlinkSync(path.join(outsideDir, 'out.jpg'), path.join(root, 'linkfile.jpg'));
    const res = await scanFolder(root);
    assert.deepStrictEqual(
      res.map((r) => r.relPath),
      ['keep.JPG']
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('library: rescanCollection writes images and image_count', async () => {
  const root = tmp();
  const db = openDb(':memory:');
  try {
    touch(path.join(root, 'col', 'a.jpg'));
    touch(path.join(root, 'col', 'sub', 'b.png'));
    const id = addCollection(db, 'c', 'col');
    const res = await rescanCollection(db, root, id);
    assert.deepStrictEqual(res, { id, imageCount: 2 });
    const rows = db
      .prepare('SELECT rel_path FROM images WHERE collection_id = ? ORDER BY rel_path')
      .all(id);
    assert.deepStrictEqual(
      rows.map((r) => r.rel_path),
      ['a.jpg', 'sub/b.png']
    );
    assert.strictEqual(db.prepare('SELECT image_count FROM collections WHERE id = ?').get(id).image_count, 2);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library: rescanCollection on missing folder keeps old rows', async () => {
  const root = tmp();
  const db = openDb(':memory:');
  try {
    touch(path.join(root, 'col', 'a.jpg'));
    const id = addCollection(db, 'c', 'col');
    replaceCollectionImages(db, id, [{ relPath: 'a.jpg', mtimeMs: 1, size: 1 }]);
    fs.rmSync(path.join(root, 'col'), { recursive: true, force: true });
    await assert.rejects(() => rescanCollection(db, root, id), codeOf('ENOENT'));
    const rows = db.prepare('SELECT rel_path FROM images WHERE collection_id = ?').all(id);
    assert.deepStrictEqual(
      rows.map((r) => r.rel_path),
      ['a.jpg']
    );
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library: rescanCollection unknown id throws NOT_FOUND', async () => {
  const root = tmp();
  const db = openDb(':memory:');
  try {
    await assert.rejects(() => rescanCollection(db, root, 999), codeOf('NOT_FOUND'));
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library: rescanAll reports per-collection errors and continues', async () => {
  const root = tmp();
  const db = openDb(':memory:');
  try {
    touch(path.join(root, 'good', 'a.jpg'));
    const bad = addCollection(db, 'bad', 'missing');
    const good = addCollection(db, 'good', 'good');
    const res = await rescanAll(db, root);
    assert.deepStrictEqual(res, [
      { id: bad, error: 'ENOENT' },
      { id: good, imageCount: 1 },
    ]);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library: normalizeRel cleans ./, //, trailing slash', () => {
  assert.strictEqual(normalizeRel('./a//b/'), 'a/b');
  assert.strictEqual(normalizeRel(''), '');
  assert.strictEqual(normalizeRel('.'), '');
});

test('library: normalizeRel rejects .., absolute, non-string', () => {
  for (const bad of ['a/../../x', '/etc', 5]) {
    assert.throws(() => normalizeRel(bad), codeOf('OUTSIDE_LIBRARY'));
  }
});

test('library: listFolder lists subfolders only, sorted naturally, skipping dotfiles, files and symlinks', async () => {
  const root = tmp();
  try {
    for (const d of ['b', 'a10', 'a2', '.hidden']) fs.mkdirSync(path.join(root, d));
    touch(path.join(root, 'x.jpg'));
    fs.symlinkSync(path.join(root, 'b'), path.join(root, 'link'), 'dir');
    const res = await listFolder(root, '');
    assert.deepStrictEqual(
      res.folders.map((f) => f.name),
      ['a2', 'a10', 'b']
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library: listFolder root has parent null and nested has parent path', async () => {
  const root = tmp();
  try {
    fs.mkdirSync(path.join(root, 'a', 'b', 'c'), { recursive: true });
    const r = await listFolder(root, '');
    assert.strictEqual(r.parent, null);
    assert.deepStrictEqual(r.folders, [{ name: 'a', path: 'a' }]);
    const a = await listFolder(root, 'a');
    assert.strictEqual(a.parent, '');
    assert.strictEqual(a.path, 'a');
    const b = await listFolder(root, 'a/b');
    assert.strictEqual(b.parent, 'a');
    assert.deepStrictEqual(b.folders, [{ name: 'c', path: 'a/b/c' }]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library: listFolder on a file throws NOT_DIRECTORY', async () => {
  const root = tmp();
  try {
    touch(path.join(root, 'f.jpg'));
    await assert.rejects(() => listFolder(root, 'f.jpg'), codeOf('NOT_DIRECTORY'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library: listFolder missing throws ENOENT', async () => {
  const root = tmp();
  try {
    await assert.rejects(() => listFolder(root, 'nope'), codeOf('ENOENT'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
