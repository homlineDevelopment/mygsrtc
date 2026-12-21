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
  const securePort = req.app && req.app.locals ? req.app.locals.httpsPort : 0;
  const host = (req.headers.host || '').split(':')[0];
  // If admin opened the page via localhost, phones cannot reach that: use the LAN address instead.
  // With the location check on, phones need HTTPS (browsers only share location on secure pages).
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    const ip = lanAddresses()[0];
    if (ip) return locationRequired() && securePort ? `https://${ip}:${securePort}` : `http://${ip}:${port}`;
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


// ---------------------------------------------------------------- same-location check
const locationRequired = () => setting('location_check') === '1';
const validCoords = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

function metres(lat1, lng1, lat2, lng2) { // haversine distance
  const R = 6371000, rad = (d) => (d * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// The admin's QR screen reports where it is; staff must be near that point.
function setOfficeLocation(sessionId, lat, lng, acc) {
  run('UPDATE attendance_sessions SET office_lat=?,office_lng=?,office_acc=?,office_at=? WHERE id=?', lat, lng, Number.isFinite(acc) ? acc : null, T.stamp(), sessionId);
}

// Fixed office position from Settings (null when not configured).
function fixedOffice() {
  const s = (k) => String(setting(k) || '').trim();
  if (s('office_lat') === '' || s('office_lng') === '') return null;
  const lat = Number(s('office_lat')), lng = Number(s('office_lng'));
  return validCoords(lat, lng) ? { lat, lng } : null;
}


// The point staff are measured against: the fixed position from Settings if set, otherwise the QR screen's own position.
function effectiveOffice() {
  const fixed = fixedOffice();
  if (fixed) return { lat: fixed.lat, lng: fixed.lng, acc: 0, at: null, source: 'fixed' };
  const s = activeSession();
  if (s && s.office_lat !== null && s.office_lat !== undefined) return { lat: s.office_lat, lng: s.office_lng, acc: s.office_acc, at: s.office_at, source: 'screen' };
  return null;
}

function checkLocation(session, pos) {
  if (!locationRequired()) return { ok: true, dist: null };
  const fixed = fixedOffice();
  if (fixed) session = { ...session, office_lat: fixed.lat, office_lng: fixed.lng, office_acc: 0 };
  if (session.office_lat === null || session.office_lat === undefined) {
    return { ok: false, code: 'office', error: 'The office location is not set yet. Ask Administration to keep the QR screen open and allow its location.' };
  }
  if (!pos || !validCoords(pos.lat, pos.lng)) {
    return { ok: false, code: 'nopos', error: 'Your location is needed to mark attendance. Allow location access for this site, then try again.' };
  }
  const acc = Number.isFinite(pos.acc) && pos.acc >= 0 ? pos.acc : 0;
  if (acc > 200) return { ok: false, code: 'acc', error: `Your phone's location is too imprecise (about ${Math.round(acc)} m). Turn on GPS / precise location and try again.` };
  const dist = metres(session.office_lat, session.office_lng, pos.lat, pos.lng);
  const radius = Number(setting('location_radius_m')) || 150;
  const slack = Math.min(acc, 50) + Math.min(Number(session.office_acc) || 0, 50); // allow for normal GPS error on both devices
  if (dist > radius + slack) {
    return { ok: false, code: 'far', dist: Math.round(dist), error: `You are about ${Math.round(dist)} m from the office screen. Attendance can only be marked within ${radius} m of it.` };
  }
  return { ok: true, dist: Math.round(dist) };
}

// A short-lived signed "claim" lets the location step take a minute (permission prompts) after the QR token has rotated.
const claimKey = () => process.env.SESSION_SECRET || 'dev-only-secret-change-me';
const sign = (body) => crypto.createHmac('sha256', claimKey()).update('claim|' + body).digest('hex').slice(0, 32);
function makeClaim(sessionId, employeeId) {
  const body = `${sessionId}.${employeeId}.${Date.now() + 3 * 60000}`;
  return `${body}.${sign(body)}`;
}
function verifyClaim(claim, employeeId) {
  const parts = String(claim || '').split('.');
  if (parts.length !== 4) return null;
  const body = parts.slice(0, 3).join('.');
  const a = Buffer.from(parts[3]), b = Buffer.from(sign(body));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  if (Number(parts[1]) !== Number(employeeId) || Number(parts[2]) < Date.now()) return null;
  const s = get('SELECT * FROM attendance_sessions WHERE id=?', Number(parts[0]));
  return s && s.active && s.date === T.today() ? s : null;
}

module.exports = { effectiveOffice, distance: metres, fixedOffice, locationRequired, validCoords, setOfficeLocation, checkLocation, makeClaim, verifyClaim, baseUrl, lanAddresses, activeSession, startSession, endSession, currentToken, validate, ipAllowed };
