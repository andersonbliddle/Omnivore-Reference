const path = require('path');
const sessionLib = require('../shared/session');
const { resolveInLibrary } = require('./library');

function notFound(msg) {
  const err = new Error(msg);
  err.code = 'NOT_FOUND';
  return err;
}

function listImages(db, collectionId) {
  if (!db.prepare('SELECT 1 FROM collections WHERE id = ?').get(collectionId)) {
    throw notFound('collection not found');
  }
  return db
    .prepare('SELECT id, rel_path FROM images WHERE collection_id = ? ORDER BY rel_path')
    .all(collectionId)
    .map((r) => ({ id: r.id, relPath: r.rel_path }));
}

function firstImageId(db, collectionId) {
  const row = db
    .prepare('SELECT id FROM images WHERE collection_id = ? ORDER BY rel_path LIMIT 1')
    .get(collectionId);
  return row ? row.id : null;
}

function getImageFile(db, root, imageId) {
  const row = db
    .prepare(
      `SELECT c.path AS cpath, i.rel_path AS rel_path
       FROM images i JOIN collections c ON c.id = i.collection_id
       WHERE i.id = ?`
    )
    .get(imageId);
  if (!row) throw notFound('image not found');
  const keyPath = row.cpath + '/' + row.rel_path;
  return { abs: resolveInLibrary(root, keyPath), keyPath };
}

function pickSessionImages(db, count, random = Math.random) {
  const rows = db
    .prepare(
      `SELECT i.id AS id, i.rel_path AS rel_path
       FROM images i JOIN collections c ON c.id = i.collection_id
       WHERE c.enabled = 1`
    )
    .all()
    .map((r) => ({ id: r.id, name: path.posix.basename(r.rel_path) }));
  return sessionLib.pickSessionImages(rows, count, random);
}

module.exports = { listImages, firstImageId, getImageFile, pickSessionImages };
