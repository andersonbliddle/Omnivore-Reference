const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { buildApp } = require('../server/app');
const { hashPassword } = require('../server/auth');
const { openDb, replaceCollectionImages } = require('../server/db');

test('server: GET /api/health returns ok', async () => {
  const app = buildApp({ auth: false });
  try {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { ok: true });
  } finally {
    await app.close();
  }
});

test('server: GET / serves web/index.html', async () => {
  const app = buildApp({ auth: false });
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
  const app = buildApp({ auth: false });
  try {
    const res = await app.inject({ method: 'GET', url: '/shared/filters.js' });
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.body.includes('OmnivoreFilters'));
  } finally {
    await app.close();
  }
});

test('server: unknown API route returns 404', async () => {
  const app = buildApp({ auth: false });
  try {
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    assert.strictEqual(res.statusCode, 404);
  } finally {
    await app.close();
  }
});

test('server: path traversal outside web root is refused', async () => {
  const app = buildApp({ auth: false });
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
  const app = buildApp({ auth: false });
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
    const app = buildApp({ auth: false, libraryRoot: root });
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
  const app = buildApp({ auth: false });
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
  const app = buildApp({ auth: false });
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

async function setupImages(app, root, names = ['a.png']) {
  const fs = require('fs');
  const sharp = require('sharp');
  fs.mkdirSync(path.join(root, 'col'), { recursive: true });
  for (const n of names) {
    await sharp({ create: { width: 400, height: 300, channels: 3, background: '#f00' } })
      .png()
      .toFile(path.join(root, 'col', n));
  }
  const id = addCollection(app, 'col');
  await app.inject({ method: 'POST', url: `/api/collections/${id}/rescan` });
  const list = JSON.parse(
    (await app.inject({ method: 'GET', url: `/api/collections/${id}/images` })).body
  ).images;
  return { collectionId: id, images: list };
}

test(
  'server: GET /api/images/:id streams original with type and etag',
  withLibrary(async (app, root) => {
    const fs = require('fs');
    const { images } = await setupImages(app, root);
    const res = await app.inject({ method: 'GET', url: `/api/images/${images[0].id}` });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.headers['content-type'], 'image/png');
    assert.ok(res.headers.etag.startsWith('"'));
    assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
    assert.ok(res.headers['content-security-policy'].includes('sandbox'));
    assert.deepStrictEqual(res.rawPayload, fs.readFileSync(path.join(root, 'col', 'a.png')));
  })
);

test(
  'server: GET /api/images/:id with matching If-None-Match returns 304',
  withLibrary(async (app, root) => {
    const { images } = await setupImages(app, root);
    const url = `/api/images/${images[0].id}`;
    const first = await app.inject({ method: 'GET', url });
    const res = await app.inject({
      method: 'GET',
      url,
      headers: { 'if-none-match': first.headers.etag },
    });
    assert.strictEqual(res.statusCode, 304);
  })
);

test(
  'server: GET /api/images/:id/thumb returns webp',
  withLibrary(async (app, root) => {
    const sharp = require('sharp');
    const { images } = await setupImages(app, root);
    const url = `/api/images/${images[0].id}/thumb`;
    const res = await app.inject({ method: 'GET', url });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.headers['content-type'], 'image/webp');
    const meta = await sharp(res.rawPayload).metadata();
    assert.strictEqual(meta.width, 200);
    assert.strictEqual(meta.height, 150);
    const again = await app.inject({
      method: 'GET',
      url,
      headers: { 'if-none-match': res.headers.etag },
    });
    assert.strictEqual(again.statusCode, 304);
  })
);

test(
  'server: GET /api/collections/:id/thumb uses first image, 404 when empty',
  withLibrary(async (app, root) => {
    const { collectionId } = await setupImages(app, root, ['b.png', 'a.png']);
    const res = await app.inject({ method: 'GET', url: `/api/collections/${collectionId}/thumb` });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.headers['content-type'], 'image/webp');
    const emptyId = addCollection(app, 'empty');
    const empty = await app.inject({ method: 'GET', url: `/api/collections/${emptyId}/thumb` });
    assert.strictEqual(empty.statusCode, 404);
  })
);

test(
  'server: GET /api/collections/:id/images lists ids',
  withLibrary(async (app, root) => {
    const { images } = await setupImages(app, root, ['b.png', 'a.png']);
    assert.deepStrictEqual(
      images.map((i) => i.relPath),
      ['a.png', 'b.png']
    );
    assert.ok(images.every((i) => Number.isInteger(i.id)));
  })
);

test(
  'server: image routes return 400 bad id, 404 missing',
  withLibrary(async (app) => {
    for (const url of ['/api/images/abc', '/api/images/0', '/api/images/1.5/thumb']) {
      const res = await app.inject({ method: 'GET', url });
      assert.strictEqual(res.statusCode, 400, url);
      assert.deepStrictEqual(JSON.parse(res.body), { error: 'bad id' });
    }
    for (const url of [
      '/api/images/999',
      '/api/images/999/thumb',
      '/api/collections/999/thumb',
      '/api/collections/999/images',
    ]) {
      const res = await app.inject({ method: 'GET', url });
      assert.strictEqual(res.statusCode, 404, url);
      assert.deepStrictEqual(JSON.parse(res.body), { error: 'not found' });
    }
  })
);

test(
  'server: broken image thumb returns 422',
  withLibrary(async (app, root) => {
    const fs = require('fs');
    fs.mkdirSync(path.join(root, 'col'));
    fs.writeFileSync(path.join(root, 'col', 'bad.jpg'), 'x');
    const id = addCollection(app, 'col');
    await app.inject({ method: 'POST', url: `/api/collections/${id}/rescan` });
    const { images } = JSON.parse(
      (await app.inject({ method: 'GET', url: `/api/collections/${id}/images` })).body
    );
    const orig = console.error;
    console.error = () => {};
    try {
      const res = await app.inject({ method: 'GET', url: `/api/images/${images[0].id}/thumb` });
      assert.strictEqual(res.statusCode, 422);
      assert.deepStrictEqual(JSON.parse(res.body), { error: 'thumbnail failed' });
    } finally {
      console.error = orig;
    }
  })
);

test('server: image routes without libraryRoot return 503', async () => {
  const app = buildApp({ auth: false });
  try {
    for (const url of ['/api/images/1', '/api/images/1/thumb', '/api/collections/1/thumb']) {
      const res = await app.inject({ method: 'GET', url });
      assert.strictEqual(res.statusCode, 503, url);
    }
  } finally {
    await app.close();
  }
});

async function authApp(extra = {}) {
  const passwordHash = await hashPassword('pw');
  return buildApp({ auth: { passwordHash, failDelayMs: 0 }, ...extra });
}

function login(app, password) {
  return app.inject({ method: 'POST', url: '/api/login', payload: { password } });
}

function cookieOf(res) {
  return res.headers['set-cookie'].split(';')[0];
}

test('server: buildApp throws without auth option', () => {
  assert.throws(() => buildApp(), /auth option required/);
});

test('server: protected route 401 without cookie', async () => {
  const app = await authApp();
  try {
    const res = await app.inject({ method: 'GET', url: '/api/collections' });
    assert.strictEqual(res.statusCode, 401);
    assert.deepStrictEqual(JSON.parse(res.body), { error: 'unauthorized' });
  } finally {
    await app.close();
  }
});

test('server: health stays public with auth on', async () => {
  const app = await authApp();
  try {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    assert.strictEqual(res.statusCode, 200);
  } finally {
    await app.close();
  }
});

test('server: login wrong password 401', async () => {
  const app = await authApp();
  try {
    const res = await login(app, 'bad');
    assert.strictEqual(res.statusCode, 401);
    assert.deepStrictEqual(JSON.parse(res.body), { error: 'wrong password' });
    assert.strictEqual(res.headers['set-cookie'], undefined);
  } finally {
    await app.close();
  }
});

test('server: login non-string 400', async () => {
  const app = await authApp();
  try {
    assert.strictEqual((await login(app, 42)).statusCode, 400);
    const res = await app.inject({ method: 'POST', url: '/api/login', payload: {} });
    assert.strictEqual(res.statusCode, 400);
  } finally {
    await app.close();
  }
});

test('server: login sets cookie and unlocks /api/collections', async () => {
  const app = await authApp();
  try {
    const res = await login(app, 'pw');
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { ok: true });
    const header = res.headers['set-cookie'];
    assert.ok(header.includes('HttpOnly'));
    assert.ok(header.includes('SameSite=Lax'));
    assert.ok(header.includes('Max-Age=31536000'));
    const ok = await app.inject({
      method: 'GET',
      url: '/api/collections',
      headers: { cookie: cookieOf(res) },
    });
    assert.strictEqual(ok.statusCode, 200);
  } finally {
    await app.close();
  }
});

test('server: session reports authenticated before/after login', async () => {
  const app = await authApp();
  try {
    const before = await app.inject({ method: 'GET', url: '/api/session' });
    assert.deepStrictEqual(JSON.parse(before.body), { authenticated: false });
    const res = await login(app, 'pw');
    const after = await app.inject({
      method: 'GET',
      url: '/api/session',
      headers: { cookie: cookieOf(res) },
    });
    assert.deepStrictEqual(JSON.parse(after.body), { authenticated: true });
  } finally {
    await app.close();
  }
});

test('server: logout clears cookie', async () => {
  const app = await authApp();
  try {
    const res = await app.inject({ method: 'POST', url: '/api/logout' });
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.headers['set-cookie'].startsWith('omnivore_session=;'));
    assert.ok(res.headers['set-cookie'].includes('Max-Age=0'));
  } finally {
    await app.close();
  }
});

test('server: expired cookie rejected', async () => {
  const passwordHash = await hashPassword('pw');
  const db = openDb(':memory:');
  const app1 = buildApp({ db, auth: { passwordHash, failDelayMs: 0 } });
  const cookie = cookieOf(await login(app1, 'pw'));
  const later = Date.now() + 366 * 24 * 60 * 60 * 1000;
  // app1.close() would close the shared db, so build app2 first and close only app2
  const app2 = buildApp({ db, auth: { passwordHash, failDelayMs: 0, now: () => later } });
  try {
    const same = await app1.inject({
      method: 'GET',
      url: '/api/collections',
      headers: { cookie },
    });
    assert.strictEqual(same.statusCode, 200);
    const res = await app2.inject({
      method: 'GET',
      url: '/api/collections',
      headers: { cookie },
    });
    assert.strictEqual(res.statusCode, 401);
  } finally {
    await app2.close();
  }
});

test('server: static / served without cookie', async () => {
  const app = await authApp();
  try {
    const res = await app.inject({ method: 'GET', url: '/' });
    assert.strictEqual(res.statusCode, 200);
  } finally {
    await app.close();
  }
});

function seedDb() {
  const db = openDb(':memory:');
  const ins = db.prepare('INSERT INTO collections (name, path, created_at) VALUES (?, ?, ?)');
  const a = Number(ins.run('a', 'a', 1).lastInsertRowid);
  const b = Number(ins.run('b', 'b', 1).lastInsertRowid);
  replaceCollectionImages(db, a, [{ relPath: 'one.jpg', mtimeMs: 1, size: 1 }]);
  replaceCollectionImages(db, b, [{ relPath: 'two.jpg', mtimeMs: 1, size: 1 }]);
  return { db, a, b };
}
const json = (payload) => ({ payload, headers: { 'content-type': 'application/json' } });

test('server: PATCH /api/collections/:id toggles enabled and 404s unknown', async () => {
  const { db, a } = seedDb();
  const app = buildApp({ auth: false, db });
  try {
    let res = await app.inject({ method: 'PATCH', url: `/api/collections/${a}`, ...json({ enabled: false }) });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { ok: true });
    res = await app.inject({ method: 'GET', url: '/api/collections' });
    assert.strictEqual(JSON.parse(res.body).collections.find((c) => c.id === a).enabled, false);
    res = await app.inject({ method: 'PATCH', url: '/api/collections/999', ...json({ enabled: true }) });
    assert.strictEqual(res.statusCode, 404);
    res = await app.inject({ method: 'PATCH', url: '/api/collections/abc', ...json({ enabled: true }) });
    assert.strictEqual(res.statusCode, 400);
    res = await app.inject({ method: 'PATCH', url: `/api/collections/${a}`, ...json({ enabled: 'yes' }) });
    assert.strictEqual(res.statusCode, 400);
  } finally {
    await app.close();
  }
});

test('server: POST /api/collections/enabled sets many', async () => {
  const { db, a, b } = seedDb();
  const app = buildApp({ auth: false, db });
  try {
    let res = await app.inject({ method: 'POST', url: '/api/collections/enabled', ...json({ ids: [a, b], enabled: false }) });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { changed: 2 });
    res = await app.inject({ method: 'GET', url: '/api/collections' });
    assert.ok(JSON.parse(res.body).collections.every((c) => c.enabled === false));
    res = await app.inject({ method: 'POST', url: '/api/collections/enabled', ...json({ ids: [], enabled: true }) });
    assert.deepStrictEqual(JSON.parse(res.body), { changed: 0 });
    for (const bad of [{ ids: 'x', enabled: true }, { ids: [0], enabled: true }, { ids: [1.5], enabled: true }, { ids: [a], enabled: 1 }]) {
      res = await app.inject({ method: 'POST', url: '/api/collections/enabled', ...json(bad) });
      assert.strictEqual(res.statusCode, 400);
    }
  } finally {
    await app.close();
  }
});

test('server: PUT /api/collections/order reorders and 409s on mismatched ids', async () => {
  const { db, a, b } = seedDb();
  const app = buildApp({ auth: false, db });
  try {
    let res = await app.inject({ method: 'PUT', url: '/api/collections/order', ...json({ ids: [b, a] }) });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { ok: true });
    res = await app.inject({ method: 'GET', url: '/api/collections' });
    assert.deepStrictEqual(JSON.parse(res.body).collections.map((c) => c.id), [b, a]);
    res = await app.inject({ method: 'PUT', url: '/api/collections/order', ...json({ ids: [a] }) });
    assert.strictEqual(res.statusCode, 409);
    res = await app.inject({ method: 'PUT', url: '/api/collections/order', ...json({ ids: [] }) });
    assert.strictEqual(res.statusCode, 400);
  } finally {
    await app.close();
  }
});

test('server: POST /api/collections/delete deletes and 400s on bad ids', async () => {
  const { db, a, b } = seedDb();
  const app = buildApp({ auth: false, db });
  try {
    let res = await app.inject({ method: 'POST', url: '/api/collections/delete', ...json({ ids: [a, 999] }) });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { deleted: 1 });
    res = await app.inject({ method: 'GET', url: '/api/collections' });
    assert.deepStrictEqual(JSON.parse(res.body).collections.map((c) => c.id), [b]);
    for (const bad of [{ ids: [] }, { ids: 'x' }, { ids: [0] }, {}]) {
      res = await app.inject({ method: 'POST', url: '/api/collections/delete', ...json(bad) });
      assert.strictEqual(res.statusCode, 400);
    }
  } finally {
    await app.close();
  }
});

test('server: PATCH /api/prefs validates and persists', async () => {
  const app = buildApp({ auth: false });
  try {
    let res = await app.inject({ method: 'PATCH', url: '/api/prefs', ...json({ timerDuration: 120, iconSize: 'large' }) });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(JSON.parse(res.body).prefs.timerDuration, 120);
    res = await app.inject({ method: 'GET', url: '/api/prefs' });
    const { prefs } = JSON.parse(res.body);
    assert.strictEqual(prefs.timerDuration, 120);
    assert.strictEqual(prefs.iconSize, 'large');
    res = await app.inject({ method: 'PATCH', url: '/api/prefs', ...json({ timerDuration: 1 }) });
    assert.strictEqual(res.statusCode, 400);
    assert.ok(JSON.parse(res.body).error.includes('timerDuration'));
    res = await app.inject({ method: 'PATCH', url: '/api/prefs', ...json({ bogus: 1 }) });
    assert.strictEqual(res.statusCode, 400);
    res = await app.inject({ method: 'GET', url: '/api/prefs' });
    assert.strictEqual(JSON.parse(res.body).prefs.timerDuration, 120);
  } finally {
    await app.close();
  }
});

test('server: POST /api/session returns images from enabled collections only', async () => {
  const { db, b } = seedDb();
  db.prepare('UPDATE collections SET enabled = 0 WHERE id = ?').run(b);
  const app = buildApp({ auth: false, db });
  try {
    let res = await app.inject({ method: 'POST', url: '/api/session', ...json({ count: 10 }) });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body).images.map((i) => i.name), ['one.jpg']);
    db.prepare('UPDATE collections SET enabled = 0').run();
    res = await app.inject({ method: 'POST', url: '/api/session', ...json({ count: 10 }) });
    assert.deepStrictEqual(JSON.parse(res.body), { images: [] });
  } finally {
    await app.close();
  }
});

test('server: POST /api/session rejects bad count', async () => {
  const app = buildApp({ auth: false });
  try {
    for (const bad of [{}, { count: 0 }, { count: 1001 }, { count: 1.5 }, { count: '5' }]) {
      const res = await app.inject({ method: 'POST', url: '/api/session', ...json(bad) });
      assert.strictEqual(res.statusCode, 400, JSON.stringify(bad));
    }
  } finally {
    await app.close();
  }
});

test('server: POST /api/session is 401 without cookie', async () => {
  const app = await authApp();
  try {
    const res = await app.inject({ method: 'POST', url: '/api/session', ...json({ count: 5 }) });
    assert.strictEqual(res.statusCode, 401);
  } finally {
    await app.close();
  }
});

test('server: POST /api/collections/tags adds and removes, GET shows tags', async () => {
  const { db, a, b } = seedDb();
  const app = buildApp({ auth: false, db });
  try {
    let res = await app.inject({ method: 'POST', url: '/api/collections/tags', ...json({ ids: [a, b], tag: ' pose ', action: 'add' }) });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { changed: 2 });
    res = await app.inject({ method: 'GET', url: '/api/collections' });
    assert.ok(JSON.parse(res.body).collections.every((c) => c.tags.length === 1 && c.tags[0] === 'pose'));
    res = await app.inject({ method: 'POST', url: '/api/collections/tags', ...json({ ids: [a], tag: 'pose', action: 'remove' }) });
    assert.deepStrictEqual(JSON.parse(res.body), { changed: 1 });
    res = await app.inject({ method: 'GET', url: '/api/collections' });
    const list = JSON.parse(res.body).collections;
    assert.deepStrictEqual(list.find((c) => c.id === a).tags, []);
    assert.deepStrictEqual(list.find((c) => c.id === b).tags, ['pose']);
    res = await app.inject({ method: 'POST', url: '/api/collections/tags', ...json({ ids: [], tag: 'pose', action: 'add' }) });
    assert.deepStrictEqual(JSON.parse(res.body), { changed: 0 });
  } finally {
    await app.close();
  }
});

test('server: POST /api/collections/tags rejects bad ids, action and tag name', async () => {
  const { db, a } = seedDb();
  const app = buildApp({ auth: false, db });
  try {
    const bads = [
      { ids: 'x', tag: 't', action: 'add' },
      { ids: [0], tag: 't', action: 'add' },
      { ids: [1.5], tag: 't', action: 'add' },
      { ids: [a], tag: 't', action: 'nope' },
      { ids: [a], tag: '', action: 'add' },
      { ids: [a], tag: 'a!', action: 'add' },
      { ids: [a], tag: 'a'.repeat(21), action: 'add' },
      { ids: [a], action: 'add' },
    ];
    for (const bad of bads) {
      const res = await app.inject({ method: 'POST', url: '/api/collections/tags', ...json(bad) });
      assert.strictEqual(res.statusCode, 400, JSON.stringify(bad));
      assert.ok(JSON.parse(res.body).error);
    }
  } finally {
    await app.close();
  }
});

test('server: practice set routes save, list, update, load and delete', async () => {
  const app = buildApp({ auth: false });
  try {
    const a = addCollection(app, 'a');
    const b = addCollection(app, 'b');
    const call = async (method, url, payload) => {
      const res = await app.inject({ method, url, payload });
      return { status: res.statusCode, body: JSON.parse(res.body) };
    };
    let r = await call('POST', '/api/practice-sets', { name: ' Set 1 ', ids: [a] });
    assert.strictEqual(r.status, 201);
    assert.deepStrictEqual(r.body, { id: r.body.id, name: 'Set 1', collectionCount: 1 });
    const id = r.body.id;
    r = await call('GET', '/api/practice-sets');
    assert.deepStrictEqual(r.body.practiceSets.map((s) => [s.name, s.collectionIds]), [['Set 1', [a]]]);
    r = await call('PUT', `/api/practice-sets/${id}`, { ids: [b] });
    assert.deepStrictEqual(r.body, { id, name: 'Set 1', collectionCount: 1 });
    r = await call('POST', `/api/practice-sets/${id}/load`);
    assert.deepStrictEqual(r.body, { id, name: 'Set 1', enabledCount: 1 });
    r = await call('GET', '/api/collections');
    assert.deepStrictEqual(r.body.collections.map((c) => c.enabled), [false, true]);
    r = await call('GET', '/api/prefs');
    assert.strictEqual(r.body.prefs.currentPracticeSet, id);
    r = await call('DELETE', `/api/practice-sets/${id}`);
    assert.deepStrictEqual(r.body, { ok: true });
    r = await call('GET', '/api/prefs');
    assert.strictEqual(r.body.prefs.currentPracticeSet, null);
  } finally {
    await app.close();
  }
});

test('server: practice set routes reject bad name, ids and unknown id, 409 on duplicate', async () => {
  const app = buildApp({ auth: false });
  try {
    const a = addCollection(app, 'a');
    const call = async (method, url, payload) => {
      const res = await app.inject({ method, url, payload });
      return { status: res.statusCode, body: JSON.parse(res.body) };
    };
    assert.strictEqual((await call('POST', '/api/practice-sets', { name: 'a!', ids: [a] })).status, 400);
    assert.strictEqual((await call('POST', '/api/practice-sets', { name: '', ids: [a] })).status, 400);
    for (const ids of [[], 'x', [0], [1.5], undefined]) {
      assert.strictEqual((await call('POST', '/api/practice-sets', { name: 'ok', ids })).status, 400);
    }
    assert.strictEqual((await call('PUT', '/api/practice-sets/abc', { ids: [a] })).status, 400);
    assert.deepStrictEqual((await call('PUT', '/api/practice-sets/abc', { ids: [a] })).body, { error: 'bad id' });
    assert.strictEqual((await call('PUT', '/api/practice-sets/5', { ids: [] })).status, 400);
    assert.strictEqual((await call('PUT', '/api/practice-sets/5', { ids: [a] })).status, 404);
    assert.strictEqual((await call('DELETE', '/api/practice-sets/5')).status, 404);
    assert.strictEqual((await call('DELETE', '/api/practice-sets/0')).status, 400);
    assert.strictEqual((await call('POST', '/api/practice-sets/5/load')).status, 404);
    assert.strictEqual((await call('POST', '/api/practice-sets/x/load')).status, 400);
    assert.strictEqual((await call('POST', '/api/practice-sets', { name: 'dup', ids: [a] })).status, 201);
    const dup = await call('POST', '/api/practice-sets', { name: 'dup', ids: [a] });
    assert.strictEqual(dup.status, 409);
    assert.deepStrictEqual(dup.body, { error: 'EXISTS' });
    assert.strictEqual((await call('POST', '/api/practice-sets', { name: 'dup', ids: [a], overwrite: true })).status, 201);
  } finally {
    await app.close();
  }
});
