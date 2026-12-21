// Dynamic attendance QR tokens: random, server-side, short-lived, tied to a date + session.
const crypto = require('crypto');
const os = require('os');
const { get, all, run, setting } = require('./db');
const T = require('./time');

const refreshMs = () => Math.min(60, Math.max(30, Number(setting('qr_refresh_seconds')) || 45)) * 1000;
const graceMs = () => (Number(setting('qr_ttl_grace_seconds')) || 20) * 1000;

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(i.address);
  }
  // Prefer typical private LAN ranges
  return out.sort((a, b) => (/^(192\.168|10\.)/.test(b) ? 1 : 0) - (/^(192\.168|10\.)/.test(a) ? 1 : 0));
}
function baseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/+$/, '');
  const port = process.env.PORT || 3000;
  const host = (req.headers.host || '').split(':')[0];
  // If admin opened the page via localhost, phones cannot reach that: use the LAN address instead.
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    const ip = lanAddresses()[0];
    if (ip) return `http://${ip}:${port}`;
  }
  return `${req.protocol}://${req.headers.host}`;
}

function activeSession() {
  const s = get('SELECT * FROM attendance_sessions WHERE active=1 ORDER BY id DESC LIMIT 1');
  if (!s) return null;
  if (s.date !== T.today()) { endSession(s.id); return null; } // sessions never outlive their day
  return s;
}
function startSession(kind, userId) {
  all('SELECT id FROM attendance_sessions WHERE active=1').forEach((s) => endSession(s.id));
  const r = run('INSERT INTO attendance_sessions(date,kind,active,started_by,started_at) VALUES(?,?,1,?,?)', T.today(), kind, userId, T.stamp());
  return Number(r.lastInsertRowid);
}
function endSession(id) {
  run('UPDATE attendance_sessions SET active=0,ended_at=? WHERE id=?', T.stamp(), id);
  run('DELETE FROM attendance_qr_tokens WHERE session_id=?', id);
}

// Returns the token currently being displayed, rotating it when due.
function currentToken(session) {
  const now = Date.now();
  const latest = get('SELECT * FROM attendance_qr_tokens WHERE session_id=? ORDER BY issued_at DESC LIMIT 1', session.id);
  if (latest && now - latest.issued_at < refreshMs()) return { ...latest, nextIn: Math.ceil((latest.issued_at + refreshMs() - now) / 1000) };
  const token = crypto.randomBytes(24).toString('base64url');
  run('INSERT INTO attendance_qr_tokens(token,session_id,issued_at,expires_at) VALUES(?,?,?,?)', token, session.id, now, now + refreshMs() + graceMs());
  run('DELETE FROM attendance_qr_tokens WHERE expires_at < ?', now - 60000);
  return { token, issued_at: now, expires_at: now + refreshMs() + graceMs(), nextIn: Math.ceil(refreshMs() / 1000) };
}

// Server-side validation of a scanned token. Never trusts anything encoded in the QR except the random value.
function validate(token) {
  const t = get('SELECT * FROM attendance_qr_tokens WHERE token=?', String(token || ''));
  if (!t) return { error: 'This QR code is not valid or has already expired. Please scan the code currently on the screen.' };
  if (t.expires_at < Date.now()) return { error: 'This QR code has expired. Please scan the code currently on the screen.' };
  const s = get('SELECT * FROM attendance_sessions WHERE id=?', t.session_id);
  if (!s || !s.active || s.date !== T.today()) return { error: 'This attendance session is closed.' };
  return { session: s };
}

function ipAllowed(ip) {
  const prefixes = String(setting('allowed_ip_prefixes') || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!prefixes.length) return true;
  const clean = String(ip || '').replace(/^::ffff:/, '');
  if (clean === '::1' || clean === '127.0.0.1') return true;
  return prefixes.some((p) => clean.startsWith(p));
}

module.exports = { baseUrl, lanAddresses, activeSession, startSession, endSession, currentToken, validate, ipAllowed };
