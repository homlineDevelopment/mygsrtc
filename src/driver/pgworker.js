// Worker thread that owns the Postgres connection. The main thread calls it synchronously
// (it blocks on a shared flag), so the rest of the app can keep using plain get()/all()/run().
const { workerData, parentPort } = require('worker_threads');

let clientPromise = null;
function client() {
  if (clientPromise) return clientPromise;
  clientPromise = (async () => {
    if (workerData.url) {
      const { Client, types } = require('pg');
      types.setTypeParser(20, (v) => parseInt(v, 10)); // int8 (COUNT etc.) -> number
      types.setTypeParser(1700, (v) => parseFloat(v)); // numeric -> number
      const local = /@(localhost|127\.0\.0\.1)[:/]/.test(workerData.url);
      const c = new Client({ connectionString: workerData.url, ssl: local ? false : { rejectUnauthorized: false }, keepAlive: true });
      c.on('error', (e) => { console.error('[pg] connection error:', e.message); clientPromise = null; });
      await c.connect();
      return { kind: 'pg', c };
    }
    const pglitePkg = '@electric-sql/pglite'; // kept out of Vercel's bundle on purpose: used only by the local test driver
    const { PGlite } = await import(pglitePkg);
    const db = new PGlite(workerData.dir || undefined, { parsers: { 20: (v) => parseInt(v, 10), 1700: (v) => parseFloat(v) } });
    await db.waitReady;
    return { kind: 'pglite', c: db };
  })();
  return clientPromise;
}

const fixParams = (p) => (p || []).map((v) => (v instanceof Uint8Array && !Buffer.isBuffer(v) ? Buffer.from(v) : v));

async function handle(msg) {
  const { kind, c } = await client();
  if (msg.op === 'exec') {
    if (kind === 'pg') await c.query(msg.sql); else await c.exec(msg.sql);
    return { rows: [], rowCount: 0 };
  }
  const params = fixParams(msg.params);
  if (kind === 'pg') {
    const r = await c.query(msg.sql, params);
    return { rows: r.rows, rowCount: r.rowCount };
  }
  const r = await c.query(msg.sql, params);
  return { rows: r.rows, rowCount: r.affectedRows !== undefined ? r.affectedRows : r.rows.length };
}

parentPort.on('message', ({ port, sab }) => {
  const flag = new Int32Array(sab);
  port.on('message', async (msg) => {
    let out;
    try { out = { ok: true, ...(await handle(msg)) }; }
    catch (e) { out = { ok: false, error: { message: e.message, code: e.code, detail: e.detail } }; }
    port.postMessage(out);
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
  });
});
parentPort.postMessage('ready');
