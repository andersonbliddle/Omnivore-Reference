const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { replaceCollectionImages } = require('./db');

const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg'];

function outside() {
  const err = new Error('path outside library');
  err.code = 'OUTSIDE_LIBRARY';
  return err;
}

function isInside(rootAbs, abs) {
  return abs === rootAbs || abs.startsWith(rootAbs + path.sep);
}

function resolveInLibrary(root, relPath) {
  if (typeof relPath !== 'string' || relPath.includes('\0') || path.isAbsolute(relPath)) {
    throw outside();
  }
  const rootAbs = fs.realpathSync(root);
  const abs = path.resolve(rootAbs, relPath);
  if (!isInside(rootAbs, abs)) throw outside();
  if (fs.existsSync(abs)) {
    const real = fs.realpathSync(abs);
    if (!isInside(rootAbs, real)) throw outside();
    return real;
  }
  return abs;
}

function normalizeRel(relPath) {
  if (relPath === undefined || relPath === null) relPath = '';
  if (typeof relPath !== 'string' || relPath.includes('\0') || relPath.startsWith('/')) {
    throw outside();
  }
  let p = path.posix.normalize(relPath === '' ? '.' : relPath);
  p = p.replace(/\/+$/, '');
  if (p === '.' || p === '') return '';
  if (p === '..' || p.startsWith('../')) throw outside();
  return p;
}

async function listFolder(root, relPath) {
  const rel = normalizeRel(relPath);
  const abs = resolveInLibrary(root, rel);
  const st = await fsp.stat(abs);
  if (!st.isDirectory()) {
    const err = new Error('not a directory');
    err.code = 'NOT_DIRECTORY';
    throw err;
  }
  const entries = await fsp.readdir(abs, { withFileTypes: true });
  const names = entries
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
  let parent = null;
  if (rel !== '') {
    const d = path.posix.dirname(rel);
    parent = d === '.' ? '' : d;
  }
  return {
    path: rel,
    parent,
    folders: names.map((name) => ({ name, path: rel === '' ? name : rel + '/' + name })),
  };
}

async function scanFolder(absDir) {
  const results = [];
  async function walk(dir, segments) {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const dirent of entries) {
      if (dirent.name.startsWith('.') || dirent.isSymbolicLink()) continue;
      const full = path.join(dir, dirent.name);
      const segs = [...segments, dirent.name];
      if (dirent.isDirectory()) {
        await walk(full, segs);
      } else if (
        dirent.isFile() &&
        IMAGE_EXTENSIONS.includes(path.extname(dirent.name).toLowerCase())
      ) {
        const st = await fsp.stat(full);
        results.push({
          relPath: path.posix.join(...segs),
          mtimeMs: Math.floor(st.mtimeMs),
          size: st.size,
        });
      }
    }
  }
  await walk(absDir, []);
  results.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  return results;
}

async function rescanCollection(db, root, collectionId) {
  const row = db.prepare('SELECT id, path FROM collections WHERE id = ?').get(collectionId);
  if (!row) {
    const err = new Error('collection not found');
    err.code = 'NOT_FOUND';
    throw err;
  }
  const abs = resolveInLibrary(root, row.path);
  const images = await scanFolder(abs);
  replaceCollectionImages(db, row.id, images);
  return { id: row.id, imageCount: images.length };
}

async function rescanAll(db, root) {
  const ids = db
    .prepare('SELECT id FROM collections ORDER BY position, id')
    .all()
    .map((r) => r.id);
  const results = [];
  for (const id of ids) {
    try {
      results.push(await rescanCollection(db, root, id));
    } catch (err) {
      results.push({ id, error: err.code || err.message });
    }
  }
  return results;
}

module.exports = {
  IMAGE_EXTENSIONS,
  resolveInLibrary,
  normalizeRel,
  listFolder,
  scanFolder,
  rescanCollection,
  rescanAll,
};
