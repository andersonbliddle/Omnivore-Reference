const fsp = require('fs/promises');
const path = require('path');
const { replaceCollectionImages } = require('./db');
const { normalizeRel, resolveInLibrary, scanFolder } = require('./library');

function listCollections(db) {
  const tagsById = new Map();
  const tagRows = db
    .prepare(
      'SELECT ct.collection_id, t.name FROM collection_tags ct JOIN tags t ON t.id = ct.tag_id ORDER BY t.name'
    )
    .all();
  for (const r of tagRows) {
    if (!tagsById.has(r.collection_id)) tagsById.set(r.collection_id, []);
    tagsById.get(r.collection_id).push(r.name);
  }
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
      tags: tagsById.get(row.id) || [],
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

function updateTags(db, ids, tag, action) {
  return db.transaction(() => {
    let changed = 0;
    if (action === 'add') {
      db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').run(tag);
      const { id: tagId } = db.prepare('SELECT id FROM tags WHERE name = ?').get(tag);
      const exists = db.prepare('SELECT 1 FROM collections WHERE id = ?');
      const link = db.prepare(
        'INSERT OR IGNORE INTO collection_tags (collection_id, tag_id) VALUES (?, ?)'
      );
      for (const id of ids) {
        if (exists.get(id)) changed += link.run(id, tagId).changes;
      }
    } else {
      const row = db.prepare('SELECT id FROM tags WHERE name = ?').get(tag);
      if (row) {
        const del = db.prepare('DELETE FROM collection_tags WHERE collection_id = ? AND tag_id = ?');
        for (const id of ids) changed += del.run(id, row.id).changes;
        db.prepare('DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM collection_tags)').run();
      }
    }
    return { changed };
  })();
}

function reorderCollections(db, ids) {
  const existing = db.prepare('SELECT id FROM collections').all().map((r) => r.id);
  const set = new Set(ids);
  if (ids.length !== existing.length || set.size !== ids.length || !existing.every((id) => set.has(id))) {
    return false;
  }
  db.transaction(() => {
    const stmt = db.prepare('UPDATE collections SET position = ? WHERE id = ?');
    ids.forEach((id, index) => stmt.run(index, id));
  })();
  return true;
}

function deleteCollections(db, ids) {
  return db.transaction(() => {
    const del = db.prepare('DELETE FROM collections WHERE id = ?');
    let deleted = 0;
    for (const id of ids) deleted += del.run(id).changes;
    db.prepare('DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM collection_tags)').run();
    return { deleted };
  })();
}

module.exports = {
  listCollections,
  createCollections,
  setEnabled,
  updateTags,
  reorderCollections,
  deleteCollections,
};
