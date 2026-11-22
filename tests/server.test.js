const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { buildApp } = require('../server/app');
const { hashPassword } = require('../server/auth');
const { openDb } = require('../server/db');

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
