const fsp = require('fs/promises');
const path = require('path');
const { replaceCollectionImages } = require('./db');
const { normalizeRel, resolveInLibrary, scanFolder } = require('./library');

function listCollections(db) {
  return db
    .prepare(
      'SELECT id, name, path, enabled, position, image_count FROM collections ORDER BY position, id'
    )
    .all()
    .map((row) => ({
      id: row.id,
      name: row.name,
      path: row.path,
      enabled: row.enabled === 1,
      position: row.position,
      imageCount: row.image_count,
    }));
}

async function createCollections(db, root, paths) {
  const results = [];
  const seen = new Set();
  for (const p of paths) {
    try {
      let rel;
      try {
        rel = normalizeRel(p);
      } catch {
        results.push({ path: p, error: 'OUTSIDE_LIBRARY' });
        continue;
      }
      if (rel === '') {
        results.push({ path: p, error: 'ROOT' });
        continue;
      }
      const exists = db.prepare('SELECT id FROM collections WHERE path = ?').get(rel);
      if (exists || seen.has(rel)) {
        results.push({ path: p, error: 'EXISTS' });
        continue;
      }
      seen.add(rel);
      let abs;
      try {
        abs = resolveInLibrary(root, rel);
      } catch {
        results.push({ path: p, error: 'OUTSIDE_LIBRARY' });
        continue;
      }
      let st;
      try {
        st = await fsp.stat(abs);
      } catch (err) {
        if (err.code === 'ENOENT') {
          results.push({ path: p, error: 'ENOENT' });
          continue;
        }
        throw err;
      }
      if (!st.isDirectory()) {
        results.push({ path: p, error: 'NOT_DIRECTORY' });
        continue;
      }
      const images = await scanFolder(abs);
      if (images.length === 0) {
        results.push({ path: p, error: 'NO_IMAGES' });
        continue;
      }
      const name = path.posix.basename(rel);
      const id = db.transaction(() => {
        const { next } = db
          .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM collections')
          .get();
        const newId = Number(
          db
            .prepare(
              'INSERT INTO collections (name, path, enabled, position, created_at) VALUES (?, ?, 1, ?, ?)'
            )
            .run(name, rel, next, Date.now()).lastInsertRowid
        );
        replaceCollectionImages(db, newId, images);
        return newId;
      })();
      results.push({ path: p, id, name, imageCount: images.length });
    } catch (err) {
      results.push({ path: p, error: err.code || err.message });
    }
  }
  return results;
}

function setEnabled(db, ids, enabled) {
  const stmt = db.prepare('UPDATE collections SET enabled = ? WHERE id = ?');
  const value = enabled ? 1 : 0;
  return db.transaction(() => {
    let changed = 0;
    for (const id of ids) changed += stmt.run(value, id).changes;
    return changed;
  })();
}

module.exports = { listCollections, createCollections, setEnabled };
