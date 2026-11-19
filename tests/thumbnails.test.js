const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const { createThumbnailer, thumbKey } = require('../server/thumbnails');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'omnivore-thumb-'));
}
async function makePng(file) {
  await sharp({ create: { width: 400, height: 300, channels: 3, background: '#f00' } })
    .png()
    .toFile(file);
}
function cacheFiles(dir) {
  const out = [];
  for (const sub of fs.readdirSync(dir)) {
    for (const f of fs.readdirSync(path.join(dir, sub))) out.push(path.join(dir, sub, f));
  }
  return out;
}

test('thumbnails: get returns 200x150 webp', async () => {
  const dir = tmp();
  try {
    await makePng(path.join(dir, 'a.png'));
    const t = createThumbnailer({ cacheDir: path.join(dir, 'cache') });
    const res = await t.get(path.join(dir, 'a.png'), 'col/a.png');
    const meta = await sharp(res.buffer).metadata();
    assert.strictEqual(meta.format, 'webp');
    assert.strictEqual(meta.width, 200);
    assert.strictEqual(meta.height, 150);
    assert.ok(res.etag.startsWith('"'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('thumbnails: second get hits memory without touching disk', async () => {
  const dir = tmp();
  try {
    await makePng(path.join(dir, 'a.png'));
    const cacheDir = path.join(dir, 'cache');
    const t = createThumbnailer({ cacheDir });
    const first = await t.get(path.join(dir, 'a.png'), 'col/a.png');
    for (const f of cacheFiles(cacheDir)) fs.unlinkSync(f);
    const second = await t.get(path.join(dir, 'a.png'), 'col/a.png');
    assert.strictEqual(second.buffer, first.buffer);
    assert.strictEqual(cacheFiles(cacheDir).length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('thumbnails: disk cache reused by a new thumbnailer', async () => {
  const dir = tmp();
  try {
    await makePng(path.join(dir, 'a.png'));
    const cacheDir = path.join(dir, 'cache');
    await createThumbnailer({ cacheDir }).get(path.join(dir, 'a.png'), 'col/a.png');
    const files = cacheFiles(cacheDir);
    assert.strictEqual(files.length, 1);
    fs.writeFileSync(files[0], Buffer.from('cached'));
    const res = await createThumbnailer({ cacheDir }).get(path.join(dir, 'a.png'), 'col/a.png');
    assert.deepStrictEqual(res.buffer, Buffer.from('cached'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('thumbnails: changed mtime gives new key', async () => {
  const dir = tmp();
  try {
    const file = path.join(dir, 'a.png');
    await makePng(file);
    const t = createThumbnailer();
    const before = await t.get(file, 'col/a.png');
    fs.utimesSync(file, new Date(), new Date(Date.now() + 60000));
    const after = await t.get(file, 'col/a.png');
    assert.notStrictEqual(before.etag, after.etag);
    assert.notStrictEqual(thumbKey('p', 1000, 5), thumbKey('p', 2000, 5));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('thumbnails: unreadable image returns null', async () => {
  const dir = tmp();
  const orig = console.error;
  console.error = () => {};
  try {
    fs.writeFileSync(path.join(dir, 'bad.jpg'), 'x');
    const t = createThumbnailer({ cacheDir: path.join(dir, 'cache') });
    assert.strictEqual(await t.get(path.join(dir, 'bad.jpg'), 'col/bad.jpg'), null);
  } finally {
    console.error = orig;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('thumbnails: LRU evicts oldest beyond maxMemory', async () => {
  const dir = tmp();
  try {
    await makePng(path.join(dir, 'a.png'));
    await makePng(path.join(dir, 'b.png'));
    const cacheDir = path.join(dir, 'cache');
    const t = createThumbnailer({ cacheDir, maxMemory: 1 });
    await t.get(path.join(dir, 'a.png'), 'col/a.png');
    await t.get(path.join(dir, 'b.png'), 'col/b.png');
    fs.rmSync(cacheDir, { recursive: true, force: true });
    await t.get(path.join(dir, 'a.png'), 'col/a.png');
    assert.strictEqual(cacheFiles(cacheDir).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('thumbnails: concurrent gets share one generation', async () => {
  const dir = tmp();
  try {
    await makePng(path.join(dir, 'a.png'));
    const t = createThumbnailer();
    const [x, y] = await Promise.all([
      t.get(path.join(dir, 'a.png'), 'col/a.png'),
      t.get(path.join(dir, 'a.png'), 'col/a.png'),
    ]);
    assert.strictEqual(x.buffer, y.buffer);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('thumbnails: works without cacheDir', async () => {
  const dir = tmp();
  try {
    await makePng(path.join(dir, 'a.png'));
    const res = await createThumbnailer().get(path.join(dir, 'a.png'), 'col/a.png');
    assert.ok(res.buffer.length > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
