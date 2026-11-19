const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');
const sharp = require('sharp');

const THUMBNAIL_VERSION = 'v2_200x150_q50';

function thumbKey(keyPath, mtimeMs, size) {
  return crypto
    .createHash('sha1')
    .update([keyPath, Math.floor(mtimeMs), size, THUMBNAIL_VERSION].join('\0'))
    .digest('hex');
}

function createThumbnailer({ cacheDir = null, maxMemory = 500 } = {}) {
  const memory = new Map();
  const inflight = new Map();

  function remember(key, value) {
    memory.set(key, value);
    if (memory.size > maxMemory) memory.delete(memory.keys().next().value);
  }

  async function generate(absPath, key) {
    const file = cacheDir ? path.join(cacheDir, key.slice(0, 2), key + '.webp') : null;
    if (file) {
      try {
        return await fsp.readFile(file);
      } catch {
        // not cached yet
      }
    }
    let buffer;
    try {
      buffer = await sharp(absPath)
        .rotate()
        .resize(200, 150, { fit: 'cover', position: 'center', withoutEnlargement: false })
        .webp({ quality: 50 })
        .toBuffer();
    } catch (err) {
      console.error('Thumbnail generation failed:', absPath, err.message);
      return null;
    }
    if (file) {
      try {
        await fsp.mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        await fsp.writeFile(tmp, buffer);
        await fsp.rename(tmp, file);
      } catch (err) {
        console.error('Thumbnail cache write failed:', err.message);
      }
    }
    return buffer;
  }

  async function get(absPath, keyPath) {
    const st = await fsp.stat(absPath);
    const key = thumbKey(keyPath, st.mtimeMs, st.size);
    const etag = '"' + key + '"';
    if (memory.has(key)) {
      const value = memory.get(key);
      memory.delete(key);
      memory.set(key, value);
      return value;
    }
    if (inflight.has(key)) return inflight.get(key);
    const p = generate(absPath, key)
      .then((buffer) => {
        const value = buffer ? { buffer, etag } : null;
        remember(key, value);
        return value;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  return { get };
}

module.exports = { THUMBNAIL_VERSION, thumbKey, createThumbnailer };
