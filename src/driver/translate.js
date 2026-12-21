// The app's SQL is written for SQLite. These helpers turn it into Postgres SQL.
const NO_ID = new Set(['settings', 'role_permissions', 'sessions', 'stored_files', 'attendance_qr_tokens']); // tables without an "id" column

function toPg(sql) {
  let s = sql;
  const ignore = /^\s*INSERT\s+OR\s+IGNORE\s+INTO/i.test(s);
  if (ignore) s = s.replace(/INSERT\s+OR\s+IGNORE\s+INTO/i, 'INSERT INTO');
  s = s
    .replace(/\bIS NOT \?/g, 'IS DISTINCT FROM ?')
    .replace(/\bMAX\(0,/g, 'GREATEST(0,')
    .replace(/ LIKE /g, ' ILIKE ');
  // ? -> $1, $2 ... (ignoring question marks inside string literals)
  let n = 0, out = '', inStr = false;
  for (const ch of s) {
    if (ch === "'") inStr = !inStr;
    out += ch === '?' && !inStr ? '$' + (++n) : ch;
  }
  if (ignore) out += ' ON CONFLICT DO NOTHING';
  return out;
}

// node:sqlite gives run() a lastInsertRowid; in Postgres we ask for the new id back.
function addReturning(sql) {
  const m = /^\s*INSERT\s+INTO\s+(\w+)/i.exec(sql);
  if (m && !NO_ID.has(m[1].toLowerCase()) && !/\bRETURNING\b/i.test(sql) && !/ON CONFLICT DO NOTHING/i.test(sql)) return sql + ' RETURNING id';
  return sql;
}

function schemaToPg(sql) {
  return sql
    .replace(/INTEGER PRIMARY KEY AUTOINCREMENT/g, 'SERIAL PRIMARY KEY')
    .replace(/\s+COLLATE NOCASE/g, '')
    .replace(/\bREAL\b/g, 'DOUBLE PRECISION')
    .replace(/\bBLOB\b/g, 'BYTEA');
}

module.exports = { toPg, addReturning, schemaToPg };
