const path = require('path');
const { buildApp } = require('./app');
const { openDb } = require('./db');
const { parseHash } = require('./auth');

async function main() {
  const passwordHash = process.env.PASSWORD_HASH;
  try {
    parseHash(passwordHash);
  } catch {
    console.error('PASSWORD_HASH missing or invalid — run: npm run hash-password');
    process.exit(1);
  }
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'omnivore.db');
  const libraryRoot = process.env.LIBRARY_ROOT || path.join(__dirname, '..', 'data', 'library');
  const thumbCacheDir =
    process.env.THUMB_CACHE_DIR || path.join(__dirname, '..', 'data', 'cache');
  const db = openDb(dbPath);
  const app = buildApp({ logger: true, db, libraryRoot, thumbCacheDir, auth: { passwordHash } });
  try {
    await app.listen({ port, host });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

main();
