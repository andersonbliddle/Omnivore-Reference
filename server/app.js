const path = require('path');
const Fastify = require('fastify');
const { openDb } = require('./db');
const { rescanCollection, rescanAll } = require('./library');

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

  return app;
}

module.exports = { buildApp };
