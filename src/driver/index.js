// Chooses the database: Postgres when DATABASE_URL is set (Vercel / cloud), otherwise a local SQLite file.
// DB_DRIVER=pglite runs the same Postgres code path against an in-process Postgres (used for testing).
const fs = require('fs');
const path = require('path');
const { schemaToPg } = require('./translate');

function pickDriver() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
  const forced = process.env.DB_DRIVER || '';
  if (forced === 'pglite') return { kind: 'pglite' };
  if (forced === 'sqlite') return { kind: 'sqlite' };
  if (url) return { kind: 'pg', url };
  return { kind: 'sqlite' };
}

function createDriver() {
  const pick = pickDriver();
  const schema = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

  if (pick.kind === 'sqlite') {
    const { DatabaseSync } = require('node:sqlite');
    const dataDir = path.join(__dirname, '..', '..', 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const db = new DatabaseSync(path.join(dataDir, 'hrms.db'));
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    db.exec(schema);
    let depth = 0;
    const drv = {
      dialect: 'sqlite', db,
      exec: (sql) => db.exec(sql),
      get: (sql, ...p) => db.prepare(sql).get(...p),
      all: (sql, ...p) => db.prepare(sql).all(...p),
      run: (sql, ...p) => db.prepare(sql).run(...p),
      tx(fn) {
        if (depth > 0) return fn(); // nested: join the outer transaction
        db.exec('BEGIN IMMEDIATE'); depth = 1;
        try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } finally { depth = 0; }
      },
      lockTx() {},
    };
    return drv;
  }

  const drv = require('./pgsync').create(pick.kind === 'pg'
    ? { url: pick.url }
    : { dir: process.env.PGLITE_DIR || undefined });
  drv.exec(schemaToPg(schema));
  return drv;
}

module.exports = { createDriver };
