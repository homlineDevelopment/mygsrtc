// Worker thread that owns the Postgres connection. The main thread calls it synchronously
// (it blocks on a shared flag), so the rest of the app can keep using plain get()/all()/run().
const { workerData, parentPort } = require('worker_threads');

let clientPromise = null;
let inTx = false; // a dropped connection inside a transaction cannot be retried safely

function client() {
  if (clientPromise) return clientPromise;
  clientPromise = (async () => {
    if (workerData.url) {
      const { Client, types } = require('pg');
      types.setTypeParser(20, (v) => parseInt(v, 10)); // int8 (COUNT etc.) -> number
      types.setTypeParser(1700, (v) => parseFloat(v)); // numeric -> number
      // Neon adds channel_binding=require to some URLs; the driver does not need it (TLS is already enforced).
      const url = workerData.url.replace(/([?&])channel_binding=[^&]*&?/, '$1').replace(/[?&]$/, '');
      const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
      const c = new Client({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, keepAlive: true, connectionTimeoutMillis: 12000 });
      c.on('error', (e) => { console.error('[pg] connection error:', e.message); if (clientPromise && cached === c) { clientPromise = null; inTx = false; } });
      await c.connect();
      cached = c;
      return { kind: 'pg', c };
    }
    const pglitePkg = '@electric-sql/pglite'; // kept out of Vercel's bundle on purpose: used only by the local test driver
    const { PGlite } = await import(pglitePkg);
    const db = new PGlite(workerData.dir || undefined, { parsers: { 20: (v) => parseInt(v, 10), 1700: (v) => parseFloat(v) } });
    await db.waitReady;
    return { kind: 'pglite', c: db };
  })();
  clientPromise.catch(() => { clientPromise = null; }); // a failed connect is retried on the next call
  return clientPromise;
}
let cached = null;

const fixParams = (p) => (p || []).map((v) => (v instanceof Uint8Array && !Buffer.isBuffer(v) ? Buffer.from(v) : v));

const DROPPED = /terminat|ECONNRESET|EPIPE|ETIMEDOUT|timeout expired|not queryable|Connection ended|closed the connection|server closed/i; // 'timeout expired' = Neon compute still waking up

async function once(msg) {
  const { kind, c } = await client();
  if (msg.op === 'exec') {
    if (kind === 'pg') await c.query(msg.sql); else await c.exec(msg.sql);
    if (/^\s*BEGIN/i.test(msg.sql)) inTx = true; else if (/^\s*(COMMIT|ROLLBACK)/i.test(msg.sql)) inTx = false;
    return { rows: [], rowCount: 0 };
  }
  const params = fixParams(msg.params);
  const r = await c.query(msg.sql, params);
  if (kind === 'pg') return { rows: r.rows, rowCount: r.rowCount };
  return { rows: r.rows, rowCount: r.affectedRows !== undefined ? r.affectedRows : r.rows.length };
}

// Neon closes idle connections; reconnect once and retry, unless the drop happened in the middle of a transaction.
async function handle(msg) {
  try { return await once(msg); }
  catch (e) {
    if (!DROPPED.test(String(e.message))) throw e;
    const wasInTx = inTx;
    try { if (cached) cached.end().catch(() => {}); } catch { /* already closed */ }
    cached = null; clientPromise = null; inTx = false;
    if (wasInTx) throw e;
    return once(msg);
  }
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
