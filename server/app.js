const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const Fastify = require('fastify');
const { openDb, getPrefs, setPref } = require('./db');
const { validatePrefsPatch } = require('./prefs');
const { rescanCollection, rescanAll, listFolder } = require('./library');
const {
  listCollections,
  createCollections,
  setEnabled,
  updateTags,
  reorderCollections,
  deleteCollections,
} = require('./collections');
const { listImages, firstImageId, getImageFile, pickSessionImages } = require('./images');
const { createThumbnailer } = require('./thumbnails');
const auth = require('./auth');
const {
  listPracticeSets,
  savePracticeSet,
  updatePracticeSet,
  deletePracticeSet,
  loadPracticeSet,
} = require('./practiceSets');
const { validateTagName, validatePracticeSetName } = require('../shared/filters');

const PUBLIC = new Set(['/api/health', '/api/login', '/api/session', '/api/logout']);
const COOKIE = 'omnivore_session';
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

const MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

function buildApp(opts = {}) {
  if (opts.auth === undefined) throw new Error('auth option required');
  const app = Fastify({ logger: opts.logger ?? false });

  const db = opts.db || openDb(':memory:');
  app.decorate('db', db);
  app.decorate('libraryRoot', opts.libraryRoot ?? null);
  app.decorate('thumbs', createThumbnailer({ cacheDir: opts.thumbCacheDir ?? null }));
  app.addHook('onClose', async () => db.close());

  app.register(require('@fastify/static'), {
    root: path.join(__dirname, '..', 'web'),
    prefix: '/',
  });
  app.register(require('@fastify/static'), {
    root: path.join(__dirname, '..', 'shared'),
    prefix: '/shared/',
    decorateReply: false,
  });

  const authOn = opts.auth !== false;
  let fp = null;
  let secret = null;
  let passwordHash = null;
  let failDelayMs = 1000;
  let now = Date.now;
  if (authOn) {
    ({ passwordHash } = opts.auth);
    if (opts.auth.failDelayMs !== undefined) failDelayMs = opts.auth.failDelayMs;
    if (opts.auth.now) now = opts.auth.now;
    auth.parseHash(passwordHash);
    fp = auth.fingerprint(passwordHash);
    secret = auth.getOrCreateSecret(db);
  }

  function isAuthenticated(req) {
    if (!authOn) return true;
    const token = auth.parseCookies(req.headers.cookie)[COOKIE];
    return auth.verifyToken(secret, fp, token, now());
  }

  app.addHook('onRequest', async (req, reply) => {
    if (!authOn) return;
    const route = req.routeOptions.url;
    // GET /api/session is the public auth check; POST /api/session (start a session) is gated.
    const isPublic = PUBLIC.has(route) && !(route === '/api/session' && req.method !== 'GET');
    if (typeof route === 'string' && route.startsWith('/api/') && !isPublic) {
      if (!isAuthenticated(req)) return reply.code(401).send({ error: 'unauthorized' });
    }
  });

  app.get('/api/health', async () => ({ ok: true }));

  app.post('/api/login', async (req, reply) => {
    const password = req.body && req.body.password;
    if (typeof password !== 'string') return reply.code(400).send({ error: 'password required' });
    if (!authOn || !(await auth.verifyPassword(password, passwordHash))) {
      await new Promise((resolve) => setTimeout(resolve, failDelayMs));
      return reply.code(401).send({ error: 'wrong password' });
    }
    const token = auth.signToken(secret, fp, now() + YEAR_MS);
    reply.header(
      'Set-Cookie',
      `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000`
    );
    return { ok: true };
  });

  app.get('/api/session', async (req) => ({ authenticated: isAuthenticated(req) }));

  app.post('/api/logout', async (req, reply) => {
    reply.header('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
    return { ok: true };
  });

  app.post('/api/collections/:id/rescan', async (req, reply) => {
    if (!app.libraryRoot) return reply.code(503).send({ error: 'library not configured' });
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return reply.code(400).send({ error: 'bad id' });
    try {
      return await rescanCollection(app.db, app.libraryRoot, id);
    } catch (err) {
      if (err.code === 'NOT_FOUND') return reply.code(404).send({ error: 'collection not found' });
      if (err.code === 'OUTSIDE_LIBRARY') {
        return reply.code(400).send({ error: 'path outside library' });
      }
      if (err.code === 'ENOENT') return reply.code(404).send({ error: 'folder not found' });
      throw err;
    }
  });

  app.post('/api/rescan', async (req, reply) => {
    if (!app.libraryRoot) return reply.code(503).send({ error: 'library not configured' });
    return { results: await rescanAll(app.db, app.libraryRoot) };
  });

  app.get('/api/library', async (req, reply) => {
    if (!app.libraryRoot) return reply.code(503).send({ error: 'library not configured' });
    try {
      const listing = await listFolder(app.libraryRoot, req.query.path);
      const added = new Set(
        app.db
          .prepare('SELECT path FROM collections')
          .all()
          .map((r) => r.path)
      );
      return {
        ...listing,
        folders: listing.folders.map((f) => ({ ...f, added: added.has(f.path) })),
      };
    } catch (err) {
      if (err.code === 'OUTSIDE_LIBRARY') {
        return reply.code(400).send({ error: 'path outside library' });
      }
      if (err.code === 'ENOENT' || err.code === 'NOT_DIRECTORY') {
        return reply.code(404).send({ error: 'folder not found' });
      }
      throw err;
    }
  });

  app.get('/api/collections', async () => ({ collections: listCollections(app.db) }));

  app.post('/api/collections', async (req, reply) => {
    if (!app.libraryRoot) return reply.code(503).send({ error: 'library not configured' });
    const paths = req.body && req.body.paths;
    if (!Array.isArray(paths) || paths.length === 0 || !paths.every((p) => typeof p === 'string')) {
      return reply.code(400).send({ error: 'paths must be a non-empty array of strings' });
    }
    return { results: await createCollections(app.db, app.libraryRoot, paths) };
  });

  function parseId(value) {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 ? n : null;
  }

  app.patch('/api/collections/:id', async (req, reply) => {
    const id = parseId(req.params.id);
    if (!id) return reply.code(400).send({ error: 'bad id' });
    const enabled = req.body && req.body.enabled;
    if (typeof enabled !== 'boolean') return reply.code(400).send({ error: 'enabled must be boolean' });
    if (setEnabled(app.db, [id], enabled) === 0) {
      return reply.code(404).send({ error: 'collection not found' });
    }
    return { ok: true };
  });

  app.post('/api/collections/enabled', async (req, reply) => {
    const body = req.body || {};
    const { ids, enabled } = body;
    if (!Array.isArray(ids) || !ids.every((n) => Number.isInteger(n) && n > 0)) {
      return reply.code(400).send({ error: 'ids must be an array of positive integers' });
    }
    if (typeof enabled !== 'boolean') return reply.code(400).send({ error: 'enabled must be boolean' });
    return { changed: setEnabled(app.db, ids, enabled) };
  });

  app.post('/api/collections/tags', async (req, reply) => {
    const { ids, tag, action } = req.body || {};
    if (!Array.isArray(ids) || !ids.every((n) => Number.isInteger(n) && n > 0)) {
      return reply.code(400).send({ error: 'ids must be an array of positive integers' });
    }
    if (action !== 'add' && action !== 'remove') {
      return reply.code(400).send({ error: 'action must be add or remove' });
    }
    const v = validateTagName(tag);
    if (!v.ok) return reply.code(400).send({ error: v.error });
    return updateTags(app.db, ids, v.name, action);
  });

  function validIds(ids) {
    return (
      Array.isArray(ids) && ids.length > 0 && ids.every((n) => Number.isInteger(n) && n > 0)
    );
  }
  const BAD_IDS = { error: 'ids must be a non-empty array of positive integers' };

  app.put('/api/collections/order', async (req, reply) => {
    const ids = req.body && req.body.ids;
    if (!validIds(ids)) return reply.code(400).send(BAD_IDS);
    if (!reorderCollections(app.db, ids)) {
      return reply.code(409).send({ error: 'ids must list every collection exactly once' });
    }
    return { ok: true };
  });

  app.post('/api/collections/delete', async (req, reply) => {
    const ids = req.body && req.body.ids;
    if (!validIds(ids)) return reply.code(400).send(BAD_IDS);
    return deleteCollections(app.db, ids);
  });

  app.get('/api/practice-sets', async () => ({ practiceSets: listPracticeSets(app.db) }));

  app.post('/api/practice-sets', async (req, reply) => {
    const { name, ids, overwrite } = req.body || {};
    const v = validatePracticeSetName(name);
    if (!v.ok) return reply.code(400).send({ error: v.error });
    if (!validIds(ids)) return reply.code(400).send(BAD_IDS);
    const result = savePracticeSet(app.db, v.name, ids, overwrite);
    if (result.error === 'EXISTS') return reply.code(409).send({ error: 'EXISTS' });
    return reply.code(201).send(result);
  });

  app.put('/api/practice-sets/:id', async (req, reply) => {
    const id = parseId(req.params.id);
    if (!id) return reply.code(400).send({ error: 'bad id' });
    const ids = req.body && req.body.ids;
    if (!validIds(ids)) return reply.code(400).send(BAD_IDS);
    const result = updatePracticeSet(app.db, id, ids);
    if (!result) return reply.code(404).send({ error: 'practice set not found' });
    return result;
  });

  app.delete('/api/practice-sets/:id', async (req, reply) => {
    const id = parseId(req.params.id);
    if (!id) return reply.code(400).send({ error: 'bad id' });
    if (!deletePracticeSet(app.db, id)) {
      return reply.code(404).send({ error: 'practice set not found' });
    }
    return { ok: true };
  });

  app.post('/api/practice-sets/:id/load', async (req, reply) => {
    const id = parseId(req.params.id);
    if (!id) return reply.code(400).send({ error: 'bad id' });
    const result = loadPracticeSet(app.db, id);
    if (!result) return reply.code(404).send({ error: 'practice set not found' });
    return result;
  });

  app.get('/api/prefs', async () => ({ prefs: getPrefs(app.db) }));

  app.patch('/api/prefs', async (req, reply) => {
    const result = validatePrefsPatch(req.body);
    if (!result.ok) return reply.code(400).send({ error: result.error });
    for (const [key, value] of Object.entries(result.patch)) setPref(app.db, key, value);
    return { prefs: getPrefs(app.db) };
  });

  app.post('/api/session', async (req, reply) => {
    const count = req.body && req.body.count;
    if (!Number.isInteger(count) || count < 1 || count > 1000) {
      return reply.code(400).send({ error: 'count must be an integer 1-1000' });
    }
    return { images: pickSessionImages(app.db, count) };
  });

  function sendImageError(err, reply) {
    if (err.code === 'NOT_FOUND' || err.code === 'ENOENT') {
      return reply.code(404).send({ error: 'not found' });
    }
    if (err.code === 'OUTSIDE_LIBRARY') {
      return reply.code(400).send({ error: 'path outside library' });
    }
    throw err;
  }

  async function sendThumb(req, reply, imageId) {
    try {
      const { abs, keyPath } = getImageFile(app.db, app.libraryRoot, imageId);
      const thumb = await app.thumbs.get(abs, keyPath);
      if (!thumb) return reply.code(422).send({ error: 'thumbnail failed' });
      reply.header('ETag', thumb.etag).header('Cache-Control', 'private, no-cache');
      if (req.headers['if-none-match'] === thumb.etag) return reply.code(304).send();
      return reply.type('image/webp').send(thumb.buffer);
    } catch (err) {
      return sendImageError(err, reply);
    }
  }

  app.get('/api/collections/:id/images', async (req, reply) => {
    const id = parseId(req.params.id);
    if (!id) return reply.code(400).send({ error: 'bad id' });
    try {
      return { images: listImages(app.db, id) };
    } catch (err) {
      return sendImageError(err, reply);
    }
  });

  app.get('/api/images/:id', async (req, reply) => {
    const id = parseId(req.params.id);
    if (!id) return reply.code(400).send({ error: 'bad id' });
    if (!app.libraryRoot) return reply.code(503).send({ error: 'library not configured' });
    try {
      const { abs } = getImageFile(app.db, app.libraryRoot, id);
      const st = await fsp.stat(abs);
      const etag = '"' + Math.floor(st.mtimeMs) + '-' + st.size + '"';
      if (req.headers['if-none-match'] === etag) return reply.code(304).send();
      reply
        .header('Content-Type', MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream')
        .header('Content-Length', st.size)
        .header('ETag', etag)
        .header('Cache-Control', 'private, no-cache')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      return reply.send(fs.createReadStream(abs));
    } catch (err) {
      return sendImageError(err, reply);
    }
  });

  app.get('/api/images/:id/thumb', async (req, reply) => {
    const id = parseId(req.params.id);
    if (!id) return reply.code(400).send({ error: 'bad id' });
    if (!app.libraryRoot) return reply.code(503).send({ error: 'library not configured' });
    return sendThumb(req, reply, id);
  });

  app.get('/api/collections/:id/thumb', async (req, reply) => {
    const id = parseId(req.params.id);
    if (!id) return reply.code(400).send({ error: 'bad id' });
    if (!app.libraryRoot) return reply.code(503).send({ error: 'library not configured' });
    const imageId = firstImageId(app.db, id);
    if (imageId === null) return reply.code(404).send({ error: 'not found' });
    return sendThumb(req, reply, imageId);
  });

  return app;
}

module.exports = { buildApp };
