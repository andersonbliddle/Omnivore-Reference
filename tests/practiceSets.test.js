const test = require('node:test');
const assert = require('node:assert');
const { openDb, getPrefs } = require('../server/db');
const {
  listPracticeSets,
  savePracticeSet,
  updatePracticeSet,
  deletePracticeSet,
  loadPracticeSet,
} = require('../server/practiceSets');

function setup(n = 3) {
  const db = openDb(':memory:');
  const ids = [];
  for (let i = 0; i < n; i++) {
    ids.push(
      Number(
        db
          .prepare('INSERT INTO collections (name, path, created_at) VALUES (?, ?, ?)')
          .run(`c${i}`, `p${i}`, Date.now()).lastInsertRowid
      )
    );
  }
  return { db, ids };
}

test('practiceSets: save creates set, skips unknown ids, list sorts by name', () => {
  const { db, ids } = setup();
  const b = savePracticeSet(db, 'bravo', [ids[1], ids[0], 9999]);
  assert.strictEqual(b.name, 'bravo');
  assert.strictEqual(b.collectionCount, 2);
  savePracticeSet(db, 'alpha', [ids[2]]);
  const list = listPracticeSets(db);
  assert.deepStrictEqual(list.map((s) => s.name), ['alpha', 'bravo']);
  assert.deepStrictEqual(list[1].collectionIds, [ids[0], ids[1]]);
  assert.strictEqual(typeof list[0].createdAt, 'number');
});

test('practiceSets: save existing name returns EXISTS unless overwrite, overwrite keeps createdAt', () => {
  const { db, ids } = setup();
  const first = savePracticeSet(db, 's', [ids[0]]);
  db.prepare('UPDATE practice_sets SET created_at = 1, updated_at = 1 WHERE id = ?').run(first.id);
  assert.deepStrictEqual(savePracticeSet(db, 's', [ids[1]]), { error: 'EXISTS' });
  assert.deepStrictEqual(savePracticeSet(db, 's', [ids[1]], false), { error: 'EXISTS' });
  assert.deepStrictEqual(listPracticeSets(db)[0].collectionIds, [ids[0]]);
  const r = savePracticeSet(db, 's', [ids[1], ids[2]], true);
  assert.deepStrictEqual(r, { id: first.id, name: 's', collectionCount: 2 });
  const s = listPracticeSets(db)[0];
  assert.deepStrictEqual(s.collectionIds, [ids[1], ids[2]]);
  assert.strictEqual(s.createdAt, 1);
  assert.ok(s.updatedAt > 1);
});

test('practiceSets: update replaces collections and returns null for unknown id', () => {
  const { db, ids } = setup();
  const s = savePracticeSet(db, 's', [ids[0]]);
  assert.deepStrictEqual(updatePracticeSet(db, s.id, [ids[1], ids[2], 9999]), {
    id: s.id,
    name: 's',
    collectionCount: 2,
  });
  assert.deepStrictEqual(listPracticeSets(db)[0].collectionIds, [ids[1], ids[2]]);
  assert.strictEqual(updatePracticeSet(db, 12345, [ids[0]]), null);
});

test('practiceSets: load enables exactly the set\'s collections and sets currentPracticeSet', () => {
  const { db, ids } = setup();
  const s = savePracticeSet(db, 's', [ids[0], ids[2]]);
  db.prepare('UPDATE collections SET enabled = 0 WHERE id = ?').run(ids[0]);
  db.prepare('UPDATE collections SET enabled = 1 WHERE id = ?').run(ids[1]);
  assert.deepStrictEqual(loadPracticeSet(db, s.id), { id: s.id, name: 's', enabledCount: 2 });
  const en = db.prepare('SELECT id FROM collections WHERE enabled = 1 ORDER BY id').all().map((r) => r.id);
  assert.deepStrictEqual(en, [ids[0], ids[2]]);
  assert.strictEqual(getPrefs(db).currentPracticeSet, s.id);
  assert.strictEqual(loadPracticeSet(db, 999), null);
});

test('practiceSets: delete removes set and clears currentPracticeSet only if it was current', () => {
  const { db, ids } = setup();
  const a = savePracticeSet(db, 'a', [ids[0]]);
  const b = savePracticeSet(db, 'b', [ids[1]]);
  loadPracticeSet(db, a.id);
  assert.strictEqual(deletePracticeSet(db, b.id), true);
  assert.strictEqual(getPrefs(db).currentPracticeSet, a.id);
  assert.strictEqual(deletePracticeSet(db, a.id), true);
  assert.strictEqual(getPrefs(db).currentPracticeSet, null);
  assert.strictEqual(deletePracticeSet(db, a.id), false);
  assert.deepStrictEqual(listPracticeSets(db), []);
});

test('practiceSets: deleting a collection drops it from sets', () => {
  const { db, ids } = setup();
  savePracticeSet(db, 's', [ids[0], ids[1]]);
  db.prepare('DELETE FROM collections WHERE id = ?').run(ids[0]);
  assert.deepStrictEqual(listPracticeSets(db)[0].collectionIds, [ids[1]]);
});
