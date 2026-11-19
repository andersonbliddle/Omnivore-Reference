const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { buildApp } = require('../server/app');

test('server: GET /api/health returns ok', async () => {
  const app = buildApp();
  try {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { ok: true });
  } finally {
    await app.close();
  }
});

test('server: GET / serves web/index.html', async () => {
  const app = buildApp();
  try {
    const res = await app.inject({ method: 'GET', url: '/' });
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.headers['content-type'].startsWith('text/html'));
    assert.ok(res.body.includes('Omnivore Reference'));
  } finally {
    await app.close();
  }
});

test('server: GET /shared/filters.js serves shared module', async () => {
  const app = buildApp();
  try {
    const res = await app.inject({ method: 'GET', url: '/shared/filters.js' });
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.body.includes('OmnivoreFilters'));
  } finally {
    await app.close();
  }
});

test('server: unknown API route returns 404', async () => {
  const app = buildApp();
  try {
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    assert.strictEqual(res.statusCode, 404);
  } finally {
    await app.close();
  }
});

test('server: path traversal outside web root is refused', async () => {
  const app = buildApp();
  try {
    for (const url of ['/../package.json', '/shared/../package.json']) {
      const res = await app.inject({ method: 'GET', url });
      assert.notStrictEqual(res.statusCode, 200, url);
    }
  } finally {
    await app.close();
  }
});

test('server: buildApp exposes app.db and closes it on close', async () => {
  const app = buildApp();
  assert.ok(app.db);
  assert.strictEqual(app.db.open, true);
  await app.close();
  assert.strictEqual(app.db.open, false);
});

function withLibrary(fn) {
  return async () => {
    const fs = require('fs');
    const os = require('os');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omnivore-srv-'));
    const app = buildApp({ libraryRoot: root });
    try {
      await fn(app, root);
    } finally {
      await app.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}

function addCollection(app, p) {
  return Number(
    app.db
      .prepare('INSERT INTO collections (name, path, created_at) VALUES (?, ?, ?)')
      .run('c', p, Date.now()).lastInsertRowid
  );
}

test(
  'server: POST /api/collections/:id/rescan returns imageCount',
  withLibrary(async (app, root) => {
    const fs = require('fs');
    fs.mkdirSync(path.join(root, 'col'));
    fs.writeFileSync(path.join(root, 'col', 'a.jpg'), 'x');
    const id = addCollection(app, 'col');
    const res = await app.inject({ method: 'POST', url: `/api/collections/${id}/rescan` });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { id, imageCount: 1 });
  })
);

test(
  'server: rescan of collection with path outside library returns 400',
  withLibrary(async (app) => {
    const id = addCollection(app, '../escape');
    const res = await app.inject({ method: 'POST', url: `/api/collections/${id}/rescan` });
    assert.strictEqual(res.statusCode, 400);
    assert.deepStrictEqual(JSON.parse(res.body), { error: 'path outside library' });
  })
);

test(
  'server: rescan unknown collection returns 404',
  withLibrary(async (app) => {
    const res = await app.inject({ method: 'POST', url: '/api/collections/999/rescan' });
    assert.strictEqual(res.statusCode, 404);
    assert.deepStrictEqual(JSON.parse(res.body), { error: 'collection not found' });
  })
);

test(
  'server: POST /api/rescan returns results array',
  withLibrary(async (app, root) => {
    const fs = require('fs');
    fs.mkdirSync(path.join(root, 'col'));
    const id = addCollection(app, 'col');
    const res = await app.inject({ method: 'POST', url: '/api/rescan' });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { results: [{ id, imageCount: 0 }] });
  })
);

test('server: rescan without libraryRoot returns 503', async () => {
  const app = buildApp();
  try {
    const a = await app.inject({ method: 'POST', url: '/api/rescan' });
    assert.strictEqual(a.statusCode, 503);
    const b = await app.inject({ method: 'POST', url: '/api/collections/1/rescan' });
    assert.strictEqual(b.statusCode, 503);
  } finally {
    await app.close();
  }
});

test(
  'server: GET /api/library lists root folders with added flag',
  withLibrary(async (app, root) => {
    const fs = require('fs');
    fs.mkdirSync(path.join(root, 'a'));
    fs.mkdirSync(path.join(root, 'b'));
    addCollection(app, 'a');
    const res = await app.inject({ method: 'GET', url: '/api/library' });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body), {
      path: '',
      parent: null,
      folders: [
        { name: 'a', path: 'a', added: true },
        { name: 'b', path: 'b', added: false },
      ],
    });
  })
);

test(
  'server: GET /api/library with .. returns 400',
  withLibrary(async (app) => {
    const res = await app.inject({ method: 'GET', url: '/api/library?path=..' });
    assert.strictEqual(res.statusCode, 400);
    assert.deepStrictEqual(JSON.parse(res.body), { error: 'path outside library' });
  })
);

test(
  'server: GET /api/library missing folder returns 404',
  withLibrary(async (app) => {
    const res = await app.inject({ method: 'GET', url: '/api/library?path=nope' });
    assert.strictEqual(res.statusCode, 404);
    assert.deepStrictEqual(JSON.parse(res.body), { error: 'folder not found' });
  })
);

test(
  'server: POST /api/collections creates and GET /api/collections lists them',
  withLibrary(async (app, root) => {
    const fs = require('fs');
    fs.mkdirSync(path.join(root, 'col'));
    fs.writeFileSync(path.join(root, 'col', 'a.jpg'), 'x');
    const res = await app.inject({
      method: 'POST',
      url: '/api/collections',
      payload: { paths: ['col', 'missing'] },
    });
    assert.strictEqual(res.statusCode, 200);
    const { results } = JSON.parse(res.body);
    assert.strictEqual(results[0].name, 'col');
    assert.strictEqual(results[0].imageCount, 1);
    assert.strictEqual(results[1].error, 'ENOENT');
    const list = await app.inject({ method: 'GET', url: '/api/collections' });
    assert.strictEqual(list.statusCode, 200);
    const { collections } = JSON.parse(list.body);
    assert.strictEqual(collections.length, 1);
    assert.strictEqual(collections[0].path, 'col');
    assert.strictEqual(collections[0].imageCount, 1);
  })
);

test(
  'server: POST /api/collections with bad body returns 400',
  withLibrary(async (app) => {
    for (const payload of [{}, { paths: [] }, { paths: [1] }, { paths: 'a' }]) {
      const res = await app.inject({ method: 'POST', url: '/api/collections', payload });
      assert.strictEqual(res.statusCode, 400);
      assert.deepStrictEqual(JSON.parse(res.body), {
        error: 'paths must be a non-empty array of strings',
      });
    }
  })
);

test('server: library routes without libraryRoot return 503', async () => {
  const app = buildApp();
  try {
    const a = await app.inject({ method: 'GET', url: '/api/library' });
    assert.strictEqual(a.statusCode, 503);
    const b = await app.inject({
      method: 'POST',
      url: '/api/collections',
      payload: { paths: ['a'] },
    });
    assert.strictEqual(b.statusCode, 503);
    const c = await app.inject({ method: 'GET', url: '/api/collections' });
    assert.strictEqual(c.statusCode, 200);
  } finally {
    await app.close();
  }
});
