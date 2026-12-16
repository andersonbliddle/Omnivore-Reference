const { getPrefs, setPref } = require('./db');

function existingIds(db, ids) {
  const check = db.prepare('SELECT 1 FROM collections WHERE id = ?');
  return [...new Set(ids)].filter((id) => check.get(id));
}

function replaceLinks(db, setId, ids) {
  db.prepare('DELETE FROM practice_set_collections WHERE practice_set_id = ?').run(setId);
  const ins = db.prepare(
    'INSERT INTO practice_set_collections (practice_set_id, collection_id) VALUES (?, ?)'
  );
  const valid = existingIds(db, ids);
  for (const id of valid) ins.run(setId, id);
  return valid.length;
}

function listPracticeSets(db) {
  const links = new Map();
  for (const r of db
    .prepare(
      'SELECT practice_set_id, collection_id FROM practice_set_collections ORDER BY collection_id'
    )
    .all()) {
    if (!links.has(r.practice_set_id)) links.set(r.practice_set_id, []);
    links.get(r.practice_set_id).push(r.collection_id);
  }
  return db
    .prepare('SELECT id, name, created_at, updated_at FROM practice_sets ORDER BY name')
    .all()
    .map((r) => ({
      id: r.id,
      name: r.name,
      collectionIds: links.get(r.id) || [],
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
}

function savePracticeSet(db, name, ids, overwrite) {
  const run = db.transaction(() => {
    const now = Date.now();
    const row = db.prepare('SELECT id FROM practice_sets WHERE name = ?').get(name);
    if (row) {
      if (overwrite !== true) return { error: 'EXISTS' };
      const count = replaceLinks(db, row.id, ids);
      db.prepare('UPDATE practice_sets SET updated_at = ? WHERE id = ?').run(now, row.id);
      return { id: row.id, name, collectionCount: count };
    }
    const id = Number(
      db
        .prepare('INSERT INTO practice_sets (name, created_at, updated_at) VALUES (?, ?, ?)')
        .run(name, now, now).lastInsertRowid
    );
    return { id, name, collectionCount: replaceLinks(db, id, ids) };
  });
  return run();
}

function updatePracticeSet(db, id, ids) {
  const run = db.transaction(() => {
    const row = db.prepare('SELECT id, name FROM practice_sets WHERE id = ?').get(id);
    if (!row) return null;
    const count = replaceLinks(db, id, ids);
    db.prepare('UPDATE practice_sets SET updated_at = ? WHERE id = ?').run(Date.now(), id);
    return { id, name: row.name, collectionCount: count };
  });
  return run();
}

function deletePracticeSet(db, id) {
  const run = db.transaction(() => {
    const changes = db.prepare('DELETE FROM practice_sets WHERE id = ?').run(id).changes;
    if (changes === 0) return false;
    if (getPrefs(db).currentPracticeSet === id) setPref(db, 'currentPracticeSet', null);
    return true;
  });
  return run();
}

function loadPracticeSet(db, id) {
  const run = db.transaction(() => {
    const row = db.prepare('SELECT id, name FROM practice_sets WHERE id = ?').get(id);
    if (!row) return null;
    db.prepare(
      'UPDATE collections SET enabled = CASE WHEN id IN (SELECT collection_id FROM practice_set_collections WHERE practice_set_id = ?) THEN 1 ELSE 0 END'
    ).run(id);
    setPref(db, 'currentPracticeSet', id);
    const enabledCount = db
      .prepare('SELECT COUNT(*) AS n FROM collections WHERE enabled = 1')
      .get().n;
    return { id, name: row.name, enabledCount };
  });
  return run();
}

module.exports = {
  listPracticeSets,
  savePracticeSet,
  updatePracticeSet,
  deletePracticeSet,
  loadPracticeSet,
};
