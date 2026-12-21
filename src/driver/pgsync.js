// Synchronous facade over the async Postgres worker (see pgworker.js).
const path = require('path');
const { Worker, MessageChannel, receiveMessageOnPort } = require('worker_threads');
const { toPg, addReturning } = require('./translate');

// Static references so Vercel's file tracing bundles the driver packages with the worker.
if (process.env.DATABASE_URL || process.env.POSTGRES_URL) { try { require.resolve('pg'); } catch { /* optional */ } }

function create({ url, dir }) {
  const worker = new Worker(path.join(__dirname, 'pgworker.js'), { workerData: { url, dir } });
  worker.unref();
  worker.on('error', (e) => console.error('[db worker]', e));
  const { port1, port2 } = new MessageChannel();
  const sab = new SharedArrayBuffer(4);
  const flag = new Int32Array(sab);
  worker.postMessage({ port: port2, sab }, [port2]);
  port1.unref();

  function call(msg) {
    Atomics.store(flag, 0, 0);
    port1.postMessage(msg);
    if (Atomics.wait(flag, 0, 0, 60000) === 'timed-out') throw new Error('The database did not answer in time.');
    const got = receiveMessageOnPort(port1);
    if (!got) throw new Error('No reply from the database worker.');
    const m = got.message;
    if (!m.ok) { const e = new Error(m.error.message); e.code = m.error.code; e.detail = m.error.detail; throw e; }
    return m;
  }

  let depth = 0;
  const drv = {
    dialect: 'pg',
    exec: (sql) => { call({ op: 'exec', sql }); },
    get: (sql, ...p) => call({ op: 'query', sql: toPg(sql), params: p }).rows[0],
    all: (sql, ...p) => call({ op: 'query', sql: toPg(sql), params: p }).rows,
    run: (sql, ...p) => {
      const r = call({ op: 'query', sql: addReturning(toPg(sql)), params: p });
      return { changes: r.rowCount, lastInsertRowid: r.rows[0] ? r.rows[0].id : undefined };
    },
    tx(fn) {
      if (depth > 0) return fn(); // nested: join the outer transaction
      drv.exec('BEGIN'); depth = 1;
      try { const r = fn(); drv.exec('COMMIT'); return r; }
      catch (e) { try { drv.exec('ROLLBACK'); } catch { /* connection already gone */ } throw e; }
      finally { depth = 0; }
    },
    // Transaction-level advisory lock: safe behind Neon's pooler, released automatically at COMMIT / ROLLBACK.
    lockTx: () => drv.exec('SELECT pg_advisory_xact_lock(7731)'),
  };
  return drv;
}

module.exports = { create };
