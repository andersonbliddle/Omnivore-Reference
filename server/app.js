const path = require('path');
const Fastify = require('fastify');
const { openDb } = require('./db');
const { rescanCollection, rescanAll, listFolder } = require('./library');
const { listCollections, createCollections } = require('./collections');

function buildApp(opts = {}) {
  const app = Fastify({ logger: opts.logger ?? false });

  const db = opts.db || openDb(':memory:');
  app.decorate('db', db);
  app.decorate('libraryRoot', opts.libraryRoot ?? null);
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

  app.get('/api/health', async () => ({ ok: true }));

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

  return app;
}

module.exports = { buildApp };
